import type { Prisma } from "@prisma/client";
import { num, round2 } from "@/lib/api";
import { advanceProblem, CATEGORY_LABELS, isCategory, overBudget, stageState, sumCategories, type ByCategory, type CostCategory, type ProjectCosts } from "@/lib/projectMoney";

type Tx = Prisma.TransactionClient;

/** Everything needed to work out a project's money. */
export const MONEY_INCLUDE = {
  quotation: { select: { subtotal: true, discountAmount: true, taxRate: true, paymentTerms: true, quoteNo: true, estimation: { select: { estNo: true, purchaseTotal: true, labourTotal: true, overheadTotal: true, miscTotal: true } } } },
  expenses: { select: { id: true, category: true, baseAmount: true, totalAmount: true, cheque: { select: { status: true } } } },
  purchaseBills: { where: { status: { not: "VOID" } }, select: { id: true, baseAmount: true, totalAmount: true, paidAmount: true } },
  attendances: { select: { labourCost: true } },
  stockMovements: { where: { movementType: { in: ["ISSUE_TO_PROJECT", "RETURN"] } }, select: { movementType: true, qty: true, unitCost: true } },
  budgetRequests: { orderBy: { requestedAt: "desc" } },
  finishedActivities: { select: { activityCode: true } },
  billingStages: { orderBy: { position: "asc" }, include: { invoice: { select: { id: true, invoiceNo: true, status: true, grandTotal: true, paidAmount: true, dueDate: true } } } },
} satisfies Prisma.ProjectInclude;

export type MoneyProject = Prisma.ProjectGetPayload<{ include: typeof MONEY_INCLUDE }>;

const empty = (): ByCategory => ({ PURCHASE: 0, LABOUR: 0, OVERHEAD: 0, MISC: 0 });

export function projectCosts(p: MoneyProject): ProjectCosts {
  const est = p.quotation?.estimation;
  const planned = est ? { PURCHASE: num(est.purchaseTotal), LABOUR: num(est.labourTotal), OVERHEAD: num(est.overheadTotal), MISC: num(est.miscTotal) } : null;
  const extra = empty();
  for (const r of p.budgetRequests) if (r.status === "APPROVED" && isCategory(r.category)) extra[r.category] += num(r.amount);

  const actual = empty();
  // An expense from before categories existed counts as other costs.
  for (const e of p.expenses) actual[isCategory(e.category) ? e.category : "MISC"] += num(e.baseAmount);
  for (const b of p.purchaseBills) actual.PURCHASE += num(b.baseAmount);
  for (const m of p.stockMovements) actual.PURCHASE += (m.movementType === "RETURN" ? -1 : 1) * num(m.qty) * num(m.unitCost);
  for (const a of p.attendances) actual.LABOUR += num(a.labourCost);
  for (const c of Object.keys(actual) as CostCategory[]) actual[c] = round2(actual[c]);
  const hasPlan = planned && Object.values(planned).some((n) => n > 0);
  return { planned: hasPlan ? planned : null, extra, total: num(p.boqBudget), actual };
}

/** The contract without VAT. A project that was typed in has no quotation, so its quoted value is used. */
export const contractValue = (p: MoneyProject) => (p.quotation ? round2(num(p.quotation.subtotal) - num(p.quotation.discountAmount)) : num(p.quotedValue));

export function billingStates(p: MoneyProject) {
  const finishedCodes = p.finishedActivities.map((f) => f.activityCode);
  return p.billingStages.map((s) => ({
    ...s,
    state: stageState({ ...s, invoice: s.invoice && { status: s.invoice.status, grandTotal: num(s.invoice.grandTotal), paidAmount: num(s.invoice.paidAmount) } }, { status: p.status, finishedCodes }),
  }));
}

/** Whether billing still holds back the start of work. */
export const projectAdvanceProblem = (p: MoneyProject) => advanceProblem({ hasContract: Boolean(p.quotation) && contractValue(p) > 0, stages: billingStates(p) });

export interface BudgetRefusal {
  error: string;
  overBudget: { projectId: string; category: CostCategory; amount: number };
}

/**
 * Refuses a cost that doesn't fit in its category. Runs inside the transaction that saves the cost and holds a lock
 * on the project, so two entries can't both use the last of the budget.
 */
export async function refuseOverBudget(tx: Tx, companyId: string, cost: { projectId: string | null; category: CostCategory; amount: number; replaces?: { expenseId?: string; billId?: string } }, currency: string): Promise<BudgetRefusal | null> {
  if (!cost.projectId) return null;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`money:${cost.projectId}`}))`;
  const project = await tx.project.findFirst({ where: { id: cost.projectId, companyId }, include: MONEY_INCLUDE });
  if (!project) return null;
  const costs = projectCosts({
    ...project,
    expenses: project.expenses.filter((e) => e.id !== cost.replaces?.expenseId),
    purchaseBills: project.purchaseBills.filter((b) => b.id !== cost.replaces?.billId),
  });
  const over = overBudget(costs, cost.category, cost.amount);
  if (over <= 0) return null;
  const money = (n: number) => `${currency} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return {
    error: `This goes ${money(over)} over the ${costs.planned ? `${CATEGORY_LABELS[cost.category].toLowerCase()} budget` : "budget"} of ${project.projectCode}. Ask the Manager for more budget first.`,
    overBudget: { projectId: project.id, category: cost.category, amount: over },
  };
}

/** Contract, budget and cost of a project without VAT, the same in every list and report. */
export function projectTotals(p: MoneyProject) {
  const costs = projectCosts(p);
  const contract = contractValue(p);
  const budget = round2((costs.planned ? sumCategories(costs.planned) : costs.total) + sumCategories(costs.extra));
  const actual = sumCategories(costs.actual);
  return { contract, budget, actual, variance: round2(budget - actual), marginPct: contract > 0 ? round2(((contract - actual) / contract) * 100) : 0, byCategory: costs.actual };
}
