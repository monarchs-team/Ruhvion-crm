/** The four parts of an estimation. Costs are kept apart by the same parts, so plan and result can be compared. */
export const COST_CATEGORIES = ["PURCHASE", "LABOUR", "OVERHEAD", "MISC"] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];
export const CATEGORY_LABELS: Record<CostCategory, string> = { PURCHASE: "Materials", LABOUR: "Labour", OVERHEAD: "Overhead", MISC: "Other" };

export type ByCategory = Record<CostCategory, number>;

export const isCategory = (value: unknown): value is CostCategory => COST_CATEGORIES.includes(value as CostCategory);

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const sumCategories = (costs: ByCategory) => cents(COST_CATEGORIES.reduce((sum, c) => sum + costs[c], 0));

/** What a project may cost and what it has cost, both without VAT. `planned` is null when it has no estimation. */
export interface ProjectCosts {
  planned: ByCategory | null;
  /** Approved on top of the estimation. */
  extra: ByCategory;
  /** The whole budget, used when there is no estimation to split it by. */
  total: number;
  actual: ByCategory;
}

/** What is left in one category, or in the whole budget without an estimation. Null when there is no budget at all. */
export function budgetLeft(costs: ProjectCosts, category: CostCategory): number | null {
  if (costs.planned) return cents(costs.planned[category] + costs.extra[category] - costs.actual[category]);
  return costs.total > 0 ? cents(costs.total + sumCategories(costs.extra) - sumCategories(costs.actual)) : null;
}

/** How far a new cost goes over the budget. Zero when it fits, or when the project has no budget. */
export function overBudget(costs: ProjectCosts, category: CostCategory, amount: number): number {
  const left = budgetLeft(costs, category);
  return left === null ? 0 : Math.max(0, cents(amount - Math.max(0, left)));
}

export type StageTrigger = "BEFORE_START" | "ACTIVITY" | "COMPLETION";
export type StageState = "WAITING" | "DUE" | "INVOICED" | "PAID";

export const TRIGGER_LABELS: Record<StageTrigger, string> = { BEFORE_START: "Before work starts", ACTIVITY: "When an activity is finished", COMPLETION: "When the project is completed" };
export const STAGE_LABELS: Record<StageState, string> = { WAITING: "Not due yet", DUE: "Invoice now", INVOICED: "Waiting for payment", PAID: "Paid" };

export interface StageInput {
  label: string;
  percent: number;
  trigger: StageTrigger;
  activityCode?: string | null;
}

interface StageInvoice { status: string; grandTotal: number; paidAmount: number }

export function stageState(stage: { trigger: string; activityCode: string | null; invoice: StageInvoice | null }, project: { status: string; finishedCodes: string[] }): StageState {
  if (stage.invoice && stage.invoice.status !== "VOID") return stage.invoice.paidAmount >= stage.invoice.grandTotal ? "PAID" : "INVOICED";
  if (stage.trigger === "BEFORE_START") return "DUE";
  if (project.status === "COMPLETED") return "DUE";
  return stage.trigger === "ACTIVITY" && project.finishedCodes.includes(stage.activityCode ?? "") ? "DUE" : "WAITING";
}

/** The first problem that stops billing stages from being saved. */
export function stagesProblem(stages: StageInput[]): string | null {
  if (stages.length === 0) return "Add at least one stage";
  for (const [i, s] of stages.entries()) {
    if (s.label.trim().length < 2) return `Write a name for stage ${i + 1}`;
    if (!(s.percent > 0)) return `Fill in the percentage of "${s.label}"`;
    if (s.trigger === "ACTIVITY" && !s.activityCode) return `Choose the activity for "${s.label}"`;
  }
  const total = cents(stages.reduce((sum, s) => sum + s.percent, 0));
  return total === 100 ? null : `The stages add up to ${total}%, not 100%`;
}

/** Amounts without VAT. The last stage takes the rounding difference, so the stages always add up to the contract. */
export function stageAmounts(contract: number, percents: number[]): number[] {
  const amounts = percents.map((p) => cents((contract * p) / 100));
  if (amounts.length) amounts[amounts.length - 1] = cents(contract - amounts.slice(0, -1).reduce((sum, a) => sum + a, 0));
  return amounts;
}

/** Stages read from payment terms such as "50% advance, 30% progress, 20% closure", or none when they don't add up. */
export function stagesFromTerms(terms: string | null | undefined): StageInput[] {
  const parts = [...(terms ?? "").matchAll(/(\d+(?:\.\d+)?)\s*%\s*([^%\d\n]*)/g)].map((m) => ({ percent: Number(m[1]), label: m[2].replace(/^[\s:,.\-–]+|[\s:,;.\-–&+]+$|\s+and\s*$/gi, "").trim() }));
  if (parts.length === 0 || cents(parts.reduce((sum, p) => sum + p.percent, 0)) !== 100) return [];
  return parts.map((p, i) => ({
    percent: p.percent,
    label: (p.label ? p.label[0].toUpperCase() + p.label.slice(1) : i === 0 ? "Advance" : i === parts.length - 1 ? "Closure" : `Stage ${i + 1}`).slice(0, 80),
    trigger: /advance|down ?payment|mobili[sz]ation|order|confirmation/i.test(p.label) || (!p.label && i === 0) ? "BEFORE_START" : i === parts.length - 1 ? "COMPLETION" : "ACTIVITY",
    activityCode: null,
  }));
}

/** Why the money side does not allow work to start yet. Written without amounts, because engineers read it. */
export function advanceProblem(project: { hasContract: boolean; stages: { trigger: string; state: StageState }[] }): string | null {
  if (project.stages.length === 0) return project.hasContract ? "Work starts after the Accountant has set the billing stages. See Finance, Billing." : null;
  return project.stages.some((s) => s.trigger === "BEFORE_START" && s.state !== "PAID") ? "Work starts after the advance is received and recorded by the Accountant." : null;
}
