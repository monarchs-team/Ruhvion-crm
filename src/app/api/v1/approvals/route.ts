import { NextResponse } from "next/server";
import { requireTenant } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { listApprovals } from "@/lib/approvals";

export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "dashboard", action: "view" });
  if ("error" in auth) return auth.error;
  try {
    return NextResponse.json({ currency: auth.ctx.currency, items: await listApprovals(auth.ctx) });
  } catch (err) {
    return handleApiError(err);
  }
}
