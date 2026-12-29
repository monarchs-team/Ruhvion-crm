import { NextResponse } from "next/server";
import { requireTenant } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { roleHome } from "@/lib/roleHome";

export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "dashboard", action: "view" });
  if ("error" in auth) return auth.error;
  try {
    const home = await roleHome(auth.ctx);
    return home ? NextResponse.json(home) : NextResponse.json({ error: "This role starts with the company overview" }, { status: 404 });
  } catch (err) {
    return handleApiError(err);
  }
}
