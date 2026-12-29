import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import type { TenantContext } from "./auth";
import { canApproveSchedule, canPrepareSchedule, isFullAccessApprover } from "./permissions";

/** What this person may do with one project's schedule and site work. The lead is its project engineer. */
export function projectRights(ctx: TenantContext, project: { projectEngineerId: string | null }) {
  const lead = Boolean(ctx.extraAccess.linkedEmployeeId) && ctx.extraAccess.linkedEmployeeId === project.projectEngineerId;
  return {
    lead,
    prepare: canPrepareSchedule(ctx.role, ctx.isSystemAdmin),
    approve: canApproveSchedule(ctx.role, ctx.isSystemAdmin),
    accept: lead || isFullAccessApprover(ctx.role, ctx.isSystemAdmin),
  };
}

export interface OwnProjectScope {
  names: string[];
  project: Prisma.ProjectWhereInput;
  workOrder: Prisma.WorkOrderWhereInput;
  task: Prisma.TaskWhereInput;
}

/**
 * A Project Engineer works only on their own jobs: projects that name them as an engineer, and work orders
 * that name them before the project exists. Everyone else gets null, meaning no extra limit.
 */
export async function getOwnProjectScope(ctx: TenantContext): Promise<OwnProjectScope | null> {
  if (ctx.role !== "PROJECT_ENGINEER" || ctx.isSystemAdmin) return null;
  const employee = ctx.extraAccess.linkedEmployeeId
    ? await prisma.employee.findFirst({
        where: { id: ctx.extraAccess.linkedEmployeeId, companyId: ctx.companyId, isActive: true },
        select: { id: true, fullName: true },
      })
    : null;
  const engineer = employee && [{ projectEngineerId: employee.id }, { siteEngineerId: employee.id }, { technicalEngineerId: employee.id }];
  const project: Prisma.ProjectWhereInput = engineer ? { OR: engineer } : { id: { in: [] } };
  const names = [...new Set([ctx.userName, ...(employee ? [employee.fullName] : [])])];
  return {
    names,
    project,
    workOrder: { OR: [{ project }, ...(engineer ? [{ projectId: null, OR: [{ engineerName: employee.fullName }, ...engineer] }] : [])] },
    task: { OR: [{ project }, { projectId: null, assignedTo: { in: names } }] },
  };
}
