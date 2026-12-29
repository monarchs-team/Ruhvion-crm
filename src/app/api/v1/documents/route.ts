import { NextResponse } from "next/server";
import { requireTenant } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { isRefusal, loadDocument } from "@/lib/documents";
import { isPrintType } from "@/lib/printDoc";

/** One document as a printed page. Who may open it is decided per document. */
export async function GET(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const params = new URL(req.url).searchParams;
  const type = params.get("type") || "";
  if (!isPrintType(type)) return NextResponse.json({ error: "Document not found" }, { status: 404 });

  try {
    const doc = await loadDocument(auth.ctx, type, params.get("id") || "");
    return isRefusal(doc) ? NextResponse.json({ error: doc.error }, { status: doc.status }) : NextResponse.json(doc);
  } catch (err) {
    return handleApiError(err);
  }
}
