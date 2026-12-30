import crypto from "crypto";
import { NextResponse } from "next/server";
import { logged } from "@/lib/auditLog";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit, requireTenant } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { AppAction, canViewPrices } from "@/lib/permissions";
import { refuseOtherPanel, refuseOtherRecords } from "@/lib/crmAccess";

export const dynamic = "force-dynamic";

/** RFQ links hold supplier prices and the passcode suppliers use. */
async function requireRfqAccess(req: Request, action: AppAction) {
  const auth = await requireTenant(req, undefined, { module: "crm", action });
  if ("error" in auth) return auth;
  if (!canViewPrices(auth.ctx.role, auth.ctx.isSystemAdmin, auth.ctx.extraAccess)) {
    return { error: NextResponse.json({ error: `Your role (${auth.ctx.role}) cannot see supplier prices` }, { status: 403 }) };
  }
  const elsewhere = refuseOtherPanel(auth.ctx, "estimation");
  if (elsewhere) return { error: elsewhere };
  return auth;
}

export async function GET(req: Request) {
  try {
    const auth = await requireRfqAccess(req, "view");
    if ("error" in auth) return auth.error;
    const { ctx } = auth;

    const { searchParams } = new URL(req.url);
    const estimationId = searchParams.get("estimationId");
    if (!estimationId) {
      return NextResponse.json({ error: "estimationId is required" }, { status: 400 });
    }

    const elsewhere = await refuseOtherRecords(ctx, "rfq_link", { estimationId });
    if (elsewhere) return elsewhere;

    const links = await prisma.supplierRfqLink.findMany({
      where: { companyId: ctx.companyId, estimationId },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(links);
  } catch (err) {
    return handleApiError(err);
  }
}

async function postHandler(req: Request) {
  try {
    const auth = await requireRfqAccess(req, "edit");
    if ("error" in auth) return auth.error;
    const { ctx } = auth;

    const body = await req.json();
    const data = z
      .object({
        estimationId: z.string().min(1),
        vendorId: z.string().optional(),
        supplierName: z.string().min(1),
        expiryHours: z.coerce.number().min(1).max(720).default(48),
      })
      .parse(body);

    const elsewhere = await refuseOtherRecords(ctx, "rfq_link", { estimationId: data.estimationId });
    if (elsewhere) return elsewhere;

    const est = await prisma.estimation.findFirst({
      where: { id: data.estimationId, companyId: ctx.companyId },
      select: { id: true, estNo: true },
    });
    if (!est) {
      return NextResponse.json({ error: "Estimation not found" }, { status: 404 });
    }

    const token = crypto.randomBytes(16).toString("base64url");
    const passcode = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + data.expiryHours * 3600 * 1000);

    const created = await prisma.supplierRfqLink.create({
      data: {
        companyId: ctx.companyId,
        estimationId: est.id,
        vendorId: data.vendorId?.trim() || null,
        supplierName: data.supplierName.trim(),
        token,
        passcode,
        expiresAt,
        createdBy: ctx.userName,
      },
    });

    await logAudit(
      ctx.companyId,
      ctx.userId,
      "CREATE",
      "SupplierRfqLink",
      created.id,
      `Created RFQ link for ${created.supplierName} (${est.estNo}) expiring ${expiresAt.toISOString()}`,
    );

    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export const POST = logged(postHandler);

async function deleteHandler(req: Request) {
  try {
    const auth = await requireRfqAccess(req, "edit");
    if ("error" in auth) return auth.error;
    const { ctx } = auth;

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }

    const existing = await prisma.supplierRfqLink.findFirst({
      where: { id, companyId: ctx.companyId },
    });
    if (!existing) {
      return NextResponse.json({ error: "RFQ link not found" }, { status: 404 });
    }

    const elsewhere = await refuseOtherRecords(ctx, "rfq_link", { estimationId: existing.estimationId });
    if (elsewhere) return elsewhere;

    await prisma.supplierRfqLink.delete({ where: { id: existing.id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export const DELETE = logged(deleteHandler);
