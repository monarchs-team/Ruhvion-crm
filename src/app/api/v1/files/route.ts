import { NextResponse } from "next/server";
import { requireTenant } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { checkRateLimitHybrid } from "@/lib/security";
import {
  assertSafeObjectKey,
  buildSafeObjectKey,
  getHybridStorage,
  validateUploadFile,
} from "@/lib/hybrid/storage";

export async function POST(req: Request) {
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

    const obj = await getHybridStorage().getObject(key);
    if (!obj) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    return new NextResponse(new Uint8Array(obj.body), {
      status: 200,
      headers: {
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
