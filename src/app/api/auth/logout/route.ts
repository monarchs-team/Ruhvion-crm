import { NextResponse } from "next/server";
import { clearSessionCookie, endSessions, getTenantContext, logAudit } from "@/lib/auth";
import { verifySameOrigin } from "@/lib/security";

export async function POST(req: Request) {
  const csrf = verifySameOrigin(req);
  if (csrf) return csrf;
  const ctx = await getTenantContext();
  if (ctx) {
    await endSessions({ id: ctx.sessionId }).catch(() => {});
    await logAudit(ctx.companyId, ctx.userId, "LOGOUT", "User", ctx.userId, `${ctx.userName} signed out`, ctx.sessionId);
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}
