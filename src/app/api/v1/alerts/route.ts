import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenant, type TenantContext } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { listAlerts } from "@/lib/alerts";
import { listApprovals } from "@/lib/approvals";
import { getHybridCache } from "@/lib/hybrid/cache";

const readKeys = async (ctx: TenantContext) =>
  new Set((await prisma.alertRead.findMany({ where: { companyId: ctx.companyId, userId: ctx.userId }, select: { key: true } })).map((r) => r.key));

export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "dashboard", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  try {
    const cacheKey = `alerts:${ctx.companyId}:${ctx.userId}:${ctx.role}`;
    const cached = await getHybridCache().get<{ alerts: unknown[]; approvals: number }>(cacheKey).catch(() => null);
    if (cached) return NextResponse.json(cached);

    const [alerts, read, approvals] = await Promise.all([listAlerts(ctx), readKeys(ctx), listApprovals(ctx)]);
    const payload = { alerts: alerts.map((a) => ({ ...a, isRead: read.has(a.key) })), approvals: approvals.length };
    await getHybridCache().set(cacheKey, payload, 25).catch(() => {});
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}

/** Marks alerts as read for this person only. */
export async function POST(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "dashboard", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  try {
    const { keys } = z.object({ keys: z.array(z.string().max(200)).max(5000) }).parse(await req.json());
    const current = new Set((await listAlerts(ctx)).map((a) => a.key));
    const mine = { companyId: ctx.companyId, userId: ctx.userId };
    await prisma.$transaction([
      // Marks for alerts that are gone are dropped, so the same problem alerts again if it comes back.
      prisma.alertRead.deleteMany({ where: { ...mine, key: { notIn: [...current] } } }),
      prisma.alertRead.createMany({ data: keys.filter((key) => current.has(key)).map((key) => ({ ...mine, key })), skipDuplicates: true }),
    ]);
    await getHybridCache().delete(`alerts:${ctx.companyId}:${ctx.userId}:${ctx.role}`).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
