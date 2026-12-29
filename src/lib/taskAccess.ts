import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/auth";
import { byProject } from "@/lib/branchScope";
import { canPerform } from "@/lib/permissions";
import { getOwnProjectScope } from "@/lib/projectScope";

/** Managers and admins follow everyone's tasks. */
export const followsAllTasks = (ctx: TenantContext) => ctx.isSystemAdmin || canPerform(ctx.role, "projects", "approve");

/** Tasks this person may see: their own, the ones they gave to others, and for managers all tasks of their branches. */
export async function visibleTasks(ctx: TenantContext): Promise<Prisma.TaskWhereInput> {
  const everyone = followsAllTasks(ctx) || ctx.role === "VIEWER";
  if (everyone && ctx.allBranchesAccess) return {};
  const employee = ctx.extraAccess.linkedEmployeeId
    ? await prisma.employee.findFirst({ where: { id: ctx.extraAccess.linkedEmployeeId, companyId: ctx.companyId }, select: { fullName: true } })
    : null;
  const own = await getOwnProjectScope(ctx);
  const names = [...new Set([ctx.userName, ...(employee ? [employee.fullName] : [])])];
  return {
    OR: [
      { assignedUserId: ctx.userId },
      { createdById: ctx.userId },
      // Older tasks were given to a name, not to a login.
      ...names.map((name) => ({ assignedUserId: null, assignedTo: { equals: name, mode: "insensitive" as const } })),
      ...(own ? [{ project: own.project }] : []),
      ...(everyone ? [byProject(ctx)] : []),
    ],
  };
}
