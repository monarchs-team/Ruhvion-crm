import { prisma } from "./prisma";
import { endSessions, logAudit, type TenantContext } from "./auth";
import { canManageWorkspaceUsers, canModifyMember } from "./permissions";

/** Makes a person active or inactive. Inactive signs them out everywhere; role, panels and password stay as they are. */
export async function setMemberActive(ctx: TenantContext, membershipId: string, active: boolean): Promise<{ error: string; status: number } | null> {
  if (!canManageWorkspaceUsers(ctx.role, ctx.isSystemAdmin)) return { error: "Insufficient permissions to change a user's status", status: 403 };
  const m = await prisma.membership.findFirst({
    where: { id: membershipId, companyId: ctx.companyId },
    include: { branchAssignments: { select: { branchId: true } }, user: { select: { fullName: true, isActive: true, isSystemAdmin: true } } },
  });
  if (!m) return { error: "User not found", status: 404 };
  if (m.userId === ctx.userId) return { error: "You cannot change the status of your own account", status: 400 };
  if (!canModifyMember(ctx.role, ctx.isSystemAdmin, m.role, m.user.isSystemAdmin)) {
    return { error: `Your role (${ctx.role}) cannot change a member with role ${m.role}`, status: 403 };
  }
  if (!ctx.allBranchesAccess && (m.allBranchesAccess || m.branchAssignments.some((b) => !ctx.allowedBranchIds.includes(b.branchId)))) {
    return { error: "Branch Admin cannot change users outside their permitted branches", status: 403 };
  }
  if (active && !m.user.isActive) return { error: "This account is switched off for every company. Only the system admin can turn it on again.", status: 409 };

  await prisma.membership.update({ where: { id: m.id }, data: { isActive: active } });
  if (!active) await endSessions({ userId: m.userId, companyId: ctx.companyId });
  await logAudit(ctx.companyId, ctx.userId, active ? "ACTIVATE" : "DEACTIVATE", "Membership", m.id, `Made ${m.user.fullName} ${active ? "active" : "inactive"}`);
  return null;
}
