import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenant } from "@/lib/auth";
import { logged, SIGN_IN_ACTIONS } from "@/lib/auditLog";
import { auditInBranch } from "@/lib/branchScope";
import { setMemberActive } from "@/lib/memberStatus";
import { canModifyMember, isFullAccessApprover } from "@/lib/permissions";
import { handleApiError } from "@/lib/api";

const PAGE_SIZE = 50;

async function requireUserPanel(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth;
  if (!isFullAccessApprover(auth.ctx.role, auth.ctx.isSystemAdmin)) {
    return { error: NextResponse.json({ error: "Only an Admin or Branch Admin can open the user logs" }, { status: 403 }) };
  }
  return auth;
}

/** The part of a log entry that the page shows. Session ids and the browser's full text stay on the server. */
function device(metadata: Prisma.JsonValue | undefined) {
  const m = (metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {}) as Record<string, unknown>;
  const text = (key: string) => (typeof m[key] === "string" ? (m[key] as string) : null);
  return { sessionId: text("sessionId"), shown: text("system") ? { type: text("type"), system: text("system"), browser: text("browser"), ip: text("ip") } : null };
}

const query = z.object({
  view: z.enum(["users", "signins", "activity"]).default("users"),
  userId: z.string().max(60).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export async function GET(req: Request) {
  const auth = await requireUserPanel(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const { companyId } = ctx;
  try {
    const q = query.parse(Object.fromEntries([...new URL(req.url).searchParams].filter(([, v]) => v)));
    const now = new Date();

    if (q.view === "users") {
      const members = await prisma.membership.findMany({
        where: { companyId, ...(ctx.allBranchesAccess ? {} : { allBranchesAccess: false, branchAssignments: { some: {}, every: { branchId: { in: ctx.allowedBranchIds } } } }) },
        include: { user: { select: { fullName: true, email: true, lastLoginAt: true, isActive: true, isSystemAdmin: true } } },
        orderBy: { createdAt: "asc" },
      });
      const userIds = members.map((m) => m.userId);
      const [sessions, lastSignIns] = await Promise.all([
        prisma.session.findMany({ where: { companyId, userId: { in: userIds }, expiresAt: { gt: now } }, select: { userId: true } }),
        prisma.auditLog.findMany({
          where: { companyId, userId: { in: userIds }, action: { in: ["LOGIN", "SWITCH_COMPANY"] } },
          orderBy: { createdAt: "desc" }, distinct: ["userId"], select: { userId: true, metadata: true },
        }),
      ]);
      return NextResponse.json({
        users: members.map((m) => ({
          id: m.id,
          userId: m.userId,
          fullName: m.user.fullName,
          email: m.user.email,
          role: m.role,
          isActive: m.isActive && m.user.isActive,
          canChange: m.userId !== ctx.userId && canModifyMember(ctx.role, ctx.isSystemAdmin, m.role, m.user.isSystemAdmin),
          lastLoginAt: m.user.lastLoginAt,
          signedIn: sessions.filter((s) => s.userId === m.userId).length,
          device: device(lastSignIns.find((l) => l.userId === m.userId)?.metadata).shown,
        })),
      });
    }

    const where: Prisma.AuditLogWhereInput = {
      companyId,
      ...auditInBranch(ctx),
      action: q.view === "signins" ? { in: SIGN_IN_ACTIONS } : { notIn: SIGN_IN_ACTIONS },
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } } : {}),
    };
    const [total, rows] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (q.page - 1) * PAGE_SIZE, take: PAGE_SIZE, include: { user: { select: { fullName: true } } } }),
    ]);
    const started = rows.filter((r) => ["LOGIN", "SWITCH_COMPANY"].includes(r.action)).flatMap((r) => device(r.metadata).sessionId ?? []);
    const open = started.length ? await prisma.session.findMany({ where: { id: { in: started }, companyId }, select: { id: true, expiresAt: true } }) : [];
    return NextResponse.json({
      total,
      pageSize: PAGE_SIZE,
      entries: rows.map((r) => {
        const { sessionId, shown } = device(r.metadata);
        const session = started.includes(sessionId ?? "") ? open.find((s) => s.id === sessionId) : undefined;
        return {
          id: r.id, at: r.createdAt, who: r.user?.fullName ?? "Removed user", action: r.action, entity: r.entity, summary: r.summary, device: shown,
          // Only a sign-in has a state. Closing the browser isn't a sign-out, so that sign-in stays open until it expires.
          state: !started.includes(sessionId ?? "") || r.action === "LOGOUT" ? null : !session ? "ENDED" : session.expiresAt > now ? "OPEN" : "EXPIRED",
        };
      }),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

async function patchHandler(req: Request) {
  const auth = await requireUserPanel(req);
  if ("error" in auth) return auth.error;
  try {
    const data = z.object({ id: z.string().min(1), isActive: z.boolean() }).parse(await req.json());
    const refusal = await setMemberActive(auth.ctx, data.id, data.isActive);
    if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export const PATCH = logged(patchHandler);
