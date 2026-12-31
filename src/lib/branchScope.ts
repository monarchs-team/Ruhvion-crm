import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canAccessBranchRecord, type TenantContext } from "@/lib/auth";

type Scope = Pick<TenantContext, "allBranchesAccess" | "allowedBranchIds">;

const branches = (ctx: Scope) => ({ branchId: { in: ctx.allowedBranchIds } });

/**
 * Limits money, stock and attendance to the person's branches through the project they belong to. A record without a
 * project, such as office rent, belongs to the whole company and stays visible.
 */
export function byProject(ctx: Scope): { OR?: ({ projectId: null } | { project: Prisma.ProjectWhereInput })[] } {
  return ctx.allBranchesAccess ? {} : { OR: [{ projectId: null }, { project: branches(ctx) }] };
}

/**
 * Jobs of the person's branches, and jobs without a branch. Those come from records made before branches were stored,
 * and a work order without one was visible while its site visit and project were not.
 */
export const jobsInBranch = (where: Record<string, unknown>): { OR?: Record<string, unknown>[] } => (Object.keys(where).length ? { OR: [{ branchId: null }, where] } : {});

export const canUseJob = (ctx: Scope, branchId: string | null | undefined) => !branchId || canAccessBranchRecord(ctx, branchId);

/** The branch of a new record of a job: the one it already has, else the person's own, else the company's default. */
export async function branchOfJob(ctx: Pick<TenantContext, "companyId" | "defaultBranchId">, ...known: (string | null | undefined)[]): Promise<string | null> {
  return known.find(Boolean) || ctx.defaultBranchId || (await prisma.branch.findFirst({ where: { companyId: ctx.companyId, isActive: true, isDefault: true }, select: { id: true } }))?.id || null;
}

/** A payment takes its branch from the invoice or vendor bill it settles. */
export function paymentsInBranch(ctx: Scope): Prisma.PaymentWhereInput {
  if (ctx.allBranchesAccess) return {};
  return { AND: [{ OR: [{ invoiceId: null }, { invoice: byProject(ctx) }] }, { OR: [{ purchaseBillId: null }, { purchaseBill: byProject(ctx) }] }] };
}

/** A cheque takes its branch from the expense it pays. */
export function chequesInBranch(ctx: Scope): Prisma.ChequeWhereInput {
  return ctx.allBranchesAccess ? {} : { OR: [{ expense: null }, { expense: byProject(ctx) }] };
}

/** A drawing belongs to a project or, before that, to an enquiry. */
export function drawingsInBranch(ctx: Scope): Prisma.DrawingWhereInput {
  return ctx.allBranchesAccess ? {} : { AND: [byProject(ctx), { OR: [{ enquiryId: null }, { enquiry: branches(ctx) }] }] };
}

/** A follow-up takes its branch from the lead, enquiry or quotation it is about. A lead has none until it becomes an enquiry. */
export function followUpsInBranch(ctx: Scope): Prisma.ActivityWhereInput {
  if (ctx.allBranchesAccess) return {};
  const inBranch = branches(ctx);
  return { AND: [{ OR: [{ quotationId: null }, { quotation: inBranch }] }, { OR: [{ enquiryId: null }, { enquiry: inBranch }] }, { OR: [{ leadId: null }, { lead: { OR: [{ branchId: null }, inBranch] } }] }] };
}

/** The activity log names records and amounts, so someone with set branches reads only what people of those branches did. */
export function auditInBranch(ctx: Scope & Pick<TenantContext, "companyId">): Prisma.AuditLogWhereInput {
  if (ctx.allBranchesAccess) return {};
  return { user: { memberships: { some: { companyId: ctx.companyId, allBranchesAccess: false, branchAssignments: { some: {}, every: branches(ctx) } } } } };
}

/** How to find a record inside the person's branches, by the name its route uses for it. */
const RECORDS: Record<string, (where: { id: string; companyId: string }, ctx: Scope) => Promise<number>> = {
  invoice: (where, ctx) => prisma.invoice.count({ where: { ...where, ...byProject(ctx) } }),
  payment: (where, ctx) => prisma.payment.count({ where: { ...where, ...paymentsInBranch(ctx) } }),
  cheque: (where, ctx) => prisma.cheque.count({ where: { ...where, ...chequesInBranch(ctx) } }),
  expense: (where, ctx) => prisma.expense.count({ where: { ...where, ...byProject(ctx) } }),
  purchase_order: (where, ctx) => prisma.purchaseOrder.count({ where: { ...where, ...byProject(ctx) } }),
  purchase_bill: (where, ctx) => prisma.purchaseBill.count({ where: { ...where, ...byProject(ctx) } }),
  stock_movement: (where, ctx) => prisma.stockMovement.count({ where: { ...where, ...byProject(ctx) } }),
  attendance: (where, ctx) => prisma.attendance.count({ where: { ...where, ...byProject(ctx) } }),
  task: (where, ctx) => prisma.task.count({ where: { ...where, ...byProject(ctx) } }),
  drawing: (where, ctx) => prisma.drawing.count({ where: { ...where, ...drawingsInBranch(ctx) } }),
  activity: (where, ctx) => prisma.activity.count({ where: { ...where, ...followUpsInBranch(ctx) } }),
};
const SAME_RECORD: Record<string, string> = {
  invoice_void: "invoice", payment_reverse: "payment", cheque_status: "cheque", po_status: "purchase_order", bill_void: "purchase_bill", task_status: "task", activity_toggle: "activity",
};

export const branchDenied = () => NextResponse.json({ error: "This belongs to another branch" }, { status: 403 });

/**
 * Refuses a change to a record of another branch, or one that links a record to another branch's project. Null when
 * the change may go on, also when the record does not exist: the route answers that itself.
 */
export async function refuseOtherBranch(ctx: TenantContext, change: { entity?: string; id?: string; projectId?: unknown; links?: Record<string, unknown> }): Promise<NextResponse | null> {
  if (ctx.allBranchesAccess) return null;
  const { companyId } = ctx;
  if (typeof change.projectId === "string" && change.projectId) {
    const project = await prisma.project.findFirst({ where: { id: change.projectId, companyId }, select: { branchId: true } });
    if (project && !canUseJob(ctx, project.branchId)) return branchDenied();
  }
  const named = [[change.entity, change.id], ...Object.entries(change.links ?? {})];
  for (const [entity, id] of named) {
    const find = RECORDS[SAME_RECORD[entity as string] ?? (entity as string)];
    if (!find || typeof id !== "string" || !id) continue;
    const everywhere: Scope = { allBranchesAccess: true, allowedBranchIds: [] };
    if (!(await find({ id, companyId }, ctx)) && (await find({ id, companyId }, everywhere))) return branchDenied();
  }
  return null;
}
