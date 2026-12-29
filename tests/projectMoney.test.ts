import test from "node:test";
import assert from "node:assert/strict";
import { advanceProblem, budgetLeft, overBudget, stageAmounts, stagesFromTerms, stagesProblem, stageState, type ProjectCosts } from "../src/lib/projectMoney";

const zero = { PURCHASE: 0, LABOUR: 0, OVERHEAD: 0, MISC: 0 };
const costs: ProjectCosts = { planned: { ...zero, PURCHASE: 700, LABOUR: 300 }, extra: { ...zero, PURCHASE: 50 }, total: 1000, actual: { ...zero, PURCHASE: 600, LABOUR: 320 } };

test("each category has its own budget, and approved extra budget counts", () => {
  assert.equal(budgetLeft(costs, "PURCHASE"), 150);
  assert.equal(overBudget(costs, "PURCHASE", 150), 0);
  assert.equal(overBudget(costs, "PURCHASE", 150.01), 0.01);
  // Already over by 20: the new cost is short of its own amount only.
  assert.equal(overBudget(costs, "LABOUR", 10), 10);
  assert.equal(overBudget(costs, "MISC", 5), 5);
});

test("without an estimation the whole budget counts, and without a budget nothing is blocked", () => {
  assert.equal(overBudget({ ...costs, planned: null }, "MISC", 131), 1);
  assert.equal(budgetLeft({ ...costs, planned: null, total: 0 }, "MISC"), null);
  assert.equal(overBudget({ ...costs, planned: null, total: 0 }, "MISC", 9999), 0);
});

test("stages must add up to the whole contract", () => {
  const s = (percent: number) => ({ label: "Stage", percent, trigger: "COMPLETION" as const });
  assert.equal(stagesProblem([s(33.33), s(33.33), s(33.34)]), null);
  assert.match(stagesProblem([s(50), s(30)])!, /80%/);
  assert.match(stagesProblem([{ ...s(100), trigger: "ACTIVITY" }])!, /activity/);
  assert.deepEqual(stageAmounts(100, [33.33, 33.33, 33.34]), [33.33, 33.33, 33.34]);
  assert.equal(stageAmounts(1000.01, [50, 30, 20]).reduce((a, b) => a + b, 0).toFixed(2), "1000.01");
});

test("payment terms are read only when they add up", () => {
  assert.deepEqual(stagesFromTerms("50% advance, 30% progress and 20% closure").map((s) => [s.percent, s.label, s.trigger]), [[50, "Advance", "BEFORE_START"], [30, "Progress", "ACTIVITY"], [20, "Closure", "COMPLETION"]]);
  assert.deepEqual(stagesFromTerms("50% advance"), []);
  assert.deepEqual(stagesFromTerms(null), []);
});

test("a stage is due when its moment has come, and again after its invoice is voided", () => {
  const stage = { trigger: "ACTIVITY", activityCode: "A-01", invoice: null };
  assert.equal(stageState(stage, { status: "IN_PROGRESS", finishedCodes: [] }), "WAITING");
  assert.equal(stageState(stage, { status: "IN_PROGRESS", finishedCodes: ["A-01"] }), "DUE");
  assert.equal(stageState({ ...stage, trigger: "COMPLETION" }, { status: "COMPLETED", finishedCodes: [] }), "DUE");
  const invoice = { status: "PARTIAL", grandTotal: 100, paidAmount: 40 };
  assert.equal(stageState({ ...stage, invoice }, { status: "OPEN", finishedCodes: [] }), "INVOICED");
  assert.equal(stageState({ ...stage, invoice: { ...invoice, paidAmount: 100 } }, { status: "OPEN", finishedCodes: [] }), "PAID");
  assert.equal(stageState({ ...stage, trigger: "BEFORE_START", invoice: { ...invoice, status: "VOID" } }, { status: "OPEN", finishedCodes: [] }), "DUE");
});

test("work waits for the advance", () => {
  assert.match(advanceProblem({ hasContract: true, stages: [] })!, /billing stages/);
  assert.equal(advanceProblem({ hasContract: false, stages: [] }), null);
  assert.match(advanceProblem({ hasContract: true, stages: [{ trigger: "BEFORE_START", state: "INVOICED" }] })!, /advance/);
  assert.equal(advanceProblem({ hasContract: true, stages: [{ trigger: "BEFORE_START", state: "PAID" }, { trigger: "COMPLETION", state: "WAITING" }] }), null);
});
