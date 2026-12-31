import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenant } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { canPerform, canViewDirectory } from "@/lib/permissions";
import { getOwnInspections } from "@/lib/crmAccess";
import { getOwnProjectScope } from "@/lib/projectScope";
import { jobCodes } from "@/lib/portfolio/jobCodes";

export const dynamic = "force-dynamic";

/** The job number of every record this person can meet in the CRM, so that each panel shows the same one. */
export async function GET(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const { companyId } = ctx;

  try {
    const canOpen = canViewDirectory(ctx.role, ctx.isSystemAdmin);
    let jobs = (await jobCodes(companyId)).filter((j) => ctx.allBranchesAccess || (j.branchId ? ctx.allowedBranchIds.includes(j.branchId) : !j.enquiryId && !j.quotationId));

    // People who work only on their own jobs get only the numbers of those.
    const [ownInspections, ownProjects] = await Promise.all([getOwnInspections(ctx), getOwnProjectScope(ctx)]);
    if (ownInspections || ownProjects) {
      const [inspections, projects, workOrders] = await Promise.all([
        ownInspections ? prisma.siteInspection.findMany({ where: { companyId, AND: [ownInspections] }, select: { id: true } }) : [],
        ownProjects ? prisma.project.findMany({ where: { companyId, AND: [ownProjects.project] }, select: { id: true } }) : [],
        ownProjects ? prisma.workOrder.findMany({ where: { companyId, AND: [ownProjects.workOrder] }, select: { id: true } }) : [],
      ]);
      const mine = new Set([...inspections, ...projects, ...workOrders].map((r) => r.id));
      jobs = jobs.filter((j) => j.records.some((id) => mine.has(id)));
    } else if (!canPerform(ctx.role, "crm", "view") && !canPerform(ctx.role, "projects", "view") && !ctx.isSystemAdmin) {
      jobs = [];
    }
    return NextResponse.json({ canOpen, codes: Object.fromEntries(jobs.flatMap((j) => (j.code ? j.records.map((id) => [id, j.code]) : []))) });
  } catch (err) {
    return handleApiError(err);
  }
}
