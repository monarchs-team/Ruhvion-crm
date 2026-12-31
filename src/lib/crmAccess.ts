import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canAccessBranchRecord, type TenantContext } from "@/lib/auth";
import { branchDenied, followUpsInBranch } from "@/lib/branchScope";
import { canPerform, getAllowedCrmPanels, type CrmPanelId } from "@/lib/permissions";

export type CrmList = "leads" | "inspections" | "bors" | "boqs" | "estimations" | "quotations" | "activities";

/** Which panels need each list. A list is not sent to someone who has none of them. */
const LIST_PANELS: Record<CrmList, CrmPanelId[]> = {
  leads: ["leads"],
  inspections: ["enquiries", "inspections", "report_creation", "bor"],
  bors: ["bor", "estimations"],
  boqs: ["bor", "estimations", "quotations"],
  estimations: ["estimations", "quotations"],
  quotations: ["quotations", "purchase_orders"],
  activities: ["activities", "leads", "enquiries", "quotations"],
};

/** Which panels a change belongs to. Clients and vendors are not here: they have their own pages. */
const CHANGE_PANELS: Record<string, CrmPanelId[]> = {
  lead: ["leads"], lead_status: ["leads"], leads_sync: ["leads"], lead_confirm_to_enquiry: ["leads"],
  enquiry: ["enquiries"], enquiry_clarification: ["enquiries"], enquiry_clarification_resolve: ["enquiries"], enquiry_finalize: ["enquiries"],
  enquiry_link_client: ["enquiries"], enquiry_status: ["enquiries"], inspection_decision: ["enquiries", "inspections"],
  inspection: ["inspections", "report_creation", "enquiries"], inspection_update: ["inspections", "report_creation"], inspection_date: ["inspections"], inspector: ["inspections", "enquiries"],
  inspection_report_send: ["report_creation"], inspection_confirm_scope: ["report_creation"],
  bor: ["bor"],
  boq: ["bor", "estimations", "quotations"], boq_status: ["bor", "estimations", "quotations"],
  estimation: ["estimations"], estimation_revise: ["estimations"], estimation_renumber: ["estimations"], estimation_submit: ["estimations"],
  quotation: ["quotations"], quotation_revise: ["quotations"], quotation_send: ["quotations"], quote_template: ["quotations"],
  quotation_status: ["quotations", "purchase_orders"],
  po_receive: ["purchase_orders"], po_revise: ["purchase_orders"],
  activity: ["activities", "leads", "enquiries", "quotations"], activity_toggle: ["activities", "leads", "enquiries", "quotations"],
  followup_close: ["activities", "leads", "enquiries", "quotations"], followup_daily_log: ["activities", "leads", "enquiries", "quotations"],
};

export const panelsOf = (ctx: TenantContext) => new Set<CrmPanelId>(ctx.isSystemAdmin ? getAllowedCrmPanels("ADMIN") : getAllowedCrmPanels(ctx.role, ctx.extraAccess));

export const mayReadList = (panels: Set<CrmPanelId>, list: CrmList) => LIST_PANELS[list].some((p) => panels.has(p));

/** Checks the panel of a change. An approval is decided by role instead, so it is not asked for here. */
export function refuseOtherPanel(ctx: TenantContext, entity: string): NextResponse | null {
  if (entity.startsWith("mail_config") && !ctx.isSystemAdmin && !canPerform(ctx.role, "settings", "edit")) {
    return NextResponse.json({ error: "Only an Admin, Branch Admin or Manager can change the lead mailbox" }, { status: 403 });
  }
  const needed = CHANGE_PANELS[entity];
  const panels = panelsOf(ctx);
  if (!needed || needed.some((p) => panels.has(p))) return null;
  return NextResponse.json({ error: `Your role (${ctx.role}) does not have this part of CRM & Sales` }, { status: 403 });
}

/** A Site Inspector works only on the inspections assigned to them. Null for everyone else, meaning no extra limit. */
export async function getOwnInspections(ctx: TenantContext): Promise<Prisma.SiteInspectionWhereInput | null> {
  if (ctx.role !== "SITE_INSPECTOR" || ctx.isSystemAdmin) return null;
  const employee = ctx.extraAccess.linkedEmployeeId
    ? await prisma.employee.findFirst({ where: { id: ctx.extraAccess.linkedEmployeeId, companyId: ctx.companyId }, select: { fullName: true } })
    : null;
  const names = [...new Set([ctx.userName, ...(employee ? [employee.fullName] : [])])];
  return { OR: [{ inspectorUserId: ctx.userId }, ...names.map((name) => ({ inspectorName: { equals: name, mode: "insensitive" as const } }))] };
}

/** The person who goes to this inspection, whatever their role. */
export async function isMyInspection(ctx: TenantContext, inspection: { inspectorUserId: string | null; inspectorName: string }): Promise<boolean> {
  if (ctx.role === "SITE_INSPECTOR" || inspection.inspectorUserId === ctx.userId) return true;
  const employee = ctx.extraAccess.linkedEmployeeId
    ? await prisma.employee.findFirst({ where: { id: ctx.extraAccess.linkedEmployeeId, companyId: ctx.companyId }, select: { fullName: true } })
    : null;
  return [ctx.userName, employee?.fullName].some((name) => name?.trim().toLowerCase() === inspection.inspectorName.trim().toLowerCase());
}

/** Fields that name another CRM record in a request, and where to look it up. */
const LINKS = {
  leadId: (where: { id: string; companyId: string }) => prisma.lead.findFirst({ where, select: { branchId: true } }),
  enquiryId: (where: { id: string; companyId: string }) => prisma.enquiry.findFirst({ where, select: { branchId: true } }),
  inspectionId: (where: { id: string; companyId: string }) => prisma.siteInspection.findFirst({ where, select: { branchId: true } }),
  borId: (where: { id: string; companyId: string }) => prisma.bor.findFirst({ where, select: { branchId: true } }),
  estimationId: (where: { id: string; companyId: string }) => prisma.estimation.findFirst({ where, select: { branchId: true } }),
  quotationId: (where: { id: string; companyId: string }) => prisma.quotation.findFirst({ where, select: { branchId: true } }),
};

/** The kind of record that "id" stands for. */
function idField(entity: string): keyof typeof LINKS | null {
  if (entity.startsWith("lead")) return "leadId";
  if (entity.startsWith("inspection") && entity !== "inspection_decision") return "inspectionId";
  if (entity === "enquiry_clarification_resolve") return null;
  if (entity.startsWith("enquiry") || entity === "inspection_decision") return "enquiryId";
  if (entity === "bor") return "borId";
  if (entity.startsWith("estimation")) return "estimationId";
  if (entity.startsWith("quotation") || entity.startsWith("po_")) return "quotationId";
  return null;
}

/**
 * Checks every CRM record that a request names against the person's branches, and for a Site Inspector against their
 * own inspections. A lead without a branch is shared by the whole company until it becomes an enquiry.
 */
export async function refuseOtherRecords(ctx: TenantContext, entity: string, body: Record<string, unknown>): Promise<NextResponse | null> {
  const { companyId } = ctx;
  const own = await getOwnInspections(ctx);
  if (own) {
    const inspectionId = entity.startsWith("inspection") ? body.id ?? body.inspectionId : body.inspectionId;
    const enquiryId = body.enquiryId;
    const mine = typeof inspectionId === "string" && inspectionId
      ? await prisma.siteInspection.count({ where: { AND: [own], id: inspectionId, companyId } })
      : typeof enquiryId === "string" && enquiryId ? await prisma.siteInspection.count({ where: { AND: [own], enquiryId, companyId } }) : 1;
    if (!mine) return NextResponse.json({ error: "You can only work on inspections assigned to you" }, { status: 403 });
  }
  if (ctx.allBranchesAccess) return null;

  const named = new Map<keyof typeof LINKS, unknown>((Object.keys(LINKS) as (keyof typeof LINKS)[]).map((field) => [field, body[field]]));
  const field = idField(entity);
  if (field && body.id) named.set(field, body.id);
  for (const [key, id] of named) {
    if (typeof id !== "string" || !id) continue;
    const record = await LINKS[key]({ id, companyId });
    if (record && !(key === "leadId" && !record.branchId) && !canAccessBranchRecord(ctx, record.branchId)) return branchDenied();
  }
  if (entity === "enquiry_clarification_resolve" && typeof body.id === "string") {
    const asked = await prisma.enquiryClarification.findFirst({ where: { id: body.id, companyId }, select: { enquiry: { select: { branchId: true } } } });
    if (asked && !canAccessBranchRecord(ctx, asked.enquiry.branchId)) return branchDenied();
  }
  const activityId = entity === "followup_daily_log" ? body.activityId : entity.startsWith("activity") ? body.id : null;
  if (typeof activityId === "string" && activityId && !(await prisma.activity.count({ where: { id: activityId, companyId, ...followUpsInBranch(ctx) } }))) {
    if (await prisma.activity.count({ where: { id: activityId, companyId } })) return branchDenied();
  }
  return null;
}
