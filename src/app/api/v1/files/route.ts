import { NextResponse } from "next/server";
import { logged } from "@/lib/auditLog";
import { requireTenant } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { canViewPrices } from "@/lib/permissions";
import { handleApiError } from "@/lib/api";
import { checkRateLimitHybrid } from "@/lib/security";
import {
  assertSafeObjectKey,
  buildSafeObjectKey,
  getHybridStorage,
  validateUploadFile,
} from "@/lib/hybrid/storage";

async function postHandler(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;

  const limited = await checkRateLimitHybrid(req, "file_upload", 30, 60_000);
  if (limited) return limited;

  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Missing file field" }, { status: 400 });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const contentType = validateUploadFile(file.name, file.type, bytes);
    const key = buildSafeObjectKey(ctx.companyId, file.name);
    const stored = await getHybridStorage().putObject(key, bytes, contentType);

    return NextResponse.json({
      ok: true,
      key: stored.key,
      provider: stored.provider,
      contentType: stored.contentType,
      size: stored.size,
      url: `/api/v1/files?key=${encodeURIComponent(stored.key)}`,
    });
  } catch (err) {
    if (err instanceof Error && (err.message.includes("Unsupported") || err.message.includes("Invalid") || err.message.includes("exceeds") || err.message.includes("blocked") || err.message.includes("Empty"))) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return handleApiError(err);
  }
}

export const POST = logged(postHandler);

/** Client POs, work order terms and supplier quotations show prices, wherever the file link was copied from. */
async function isPricedFile(companyId: string, key: string): Promise<boolean> {
  const forms = [...new Set([key, encodeURIComponent(key)])];
  const quoteFile = { OR: forms.flatMap((contains) => [{ quotationDocUrl: { contains } }, { notes: { contains } }]) };
  const counts = await Promise.all([
    prisma.quotation.count({ where: { companyId, OR: forms.map((contains) => ({ clientPoUrl: { contains } })) } }),
    prisma.workOrder.count({ where: { companyId, OR: forms.flatMap((contains) => [{ clientPoUrl: { contains } }, { termsFileUrl: { contains } }]) } }),
    prisma.estimationVendorQuote.count({ where: { companyId, ...quoteFile } }),
    prisma.borSupplierOffer.count({ where: { companyId, ...quoteFile } }),
    prisma.supplierRfqLink.count({ where: { companyId, OR: forms.map((contains) => ({ quotationDocUrl: { contains } })) } }),
    prisma.expense.count({ where: { companyId, OR: forms.map((contains) => ({ billUrl: { contains } })) } }),
  ]);
  return counts.some((n) => n > 0);
}

export async function GET(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;

  try {
    const url = new URL(req.url);
    const rawKey = url.searchParams.get("key") || "";
    const key = assertSafeObjectKey(rawKey);

    // Tenant isolation: key prefix must belong to the authenticated company
    const safeCompanyPrefix = `${ctx.companyId.replace(/[^a-zA-Z0-9_-]/g, "")}/`;
    if (!key.startsWith(safeCompanyPrefix)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess) && (await isPricedFile(ctx.companyId, key))) {
      return NextResponse.json({ error: `Your role (${ctx.role}) cannot open documents that show prices` }, { status: 403 });
    }

    const obj = await getHybridStorage().getObject(key);
    if (!obj) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    // Phones play a video only when they can ask for one part of it at a time.
    const size = obj.body.byteLength;
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") || "");
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (range && (start >= size || start > end)) {
      return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }

    return new NextResponse(new Uint8Array(obj.body.subarray(start, end + 1)), {
      status: range ? 206 : 200,
      headers: {
        "Accept-Ranges": "bytes",
        ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
        "Content-Type": obj.contentType,
        "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "SAMEORIGIN",
        "Content-Security-Policy": "frame-ancestors 'self'",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "Invalid file request" }, { status: 400 });
  }
}
