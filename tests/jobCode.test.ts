import test from "node:test";
import assert from "node:assert/strict";
import { jobNumber, matchJobNumber, type CodeStep } from "../src/lib/portfolio/jobCode";

let n = 0;
let batch = 0;
const step = (stage: string, entityId: string, entityRef: string | null, status: string, more: Partial<CodeStep> = {}): CodeStep => ({
  index: n++, stage, entityId, entityRef, status, version: null, subject: null, poDate: null, recordedAt: new Date(1_800_000_000_000 + batch * 60_000), ...more,
});
const later = () => batch++;
const start = () => [step("LEAD", "l", "LEAD-0010", "CONVERTED"), step("ENQUIRY", "e", "INQ-26-0045", "RECEIVED"), step("INSPECTION", "i", "SI-0005", "SCHEDULED")];

test("the number grows with every step", () => {
  n = 0;
  const steps = start();
  assert.equal(jobNumber(steps.slice(0, 1)).code, "L10");
  assert.equal(jobNumber(steps).code, "L10-E45-SI5");
  later();
  steps.push(step("BOR", "b", "BOR-0004", "DRAFT", { version: 1 }), step("ESTIMATION", "s", "EST-0034", "DRAFT", { version: 1 }));
  steps.push(step("QUOTATION", "q", "QTN-0034", "DRAFT", { version: 1, subject: "Gate — Overall Quotation" }), step("QUOTATION", "v", "QTN-0035", "DRAFT", { version: 1, subject: "Gate — Gulf Steel" }));
  assert.equal(jobNumber(steps).code, "L10-E45-SI5-B1-ES1-Q1");
  later();
  steps.push(step("PURCHASE_ORDER", "q", "PO-9", "TO_VERIFY", { poDate: "2026-12-31" }));
  assert.equal(jobNumber(steps).code, "L10-E45-SI5-B1-ES1-Q1-PO26/1");
});

test("a revision raises the number once, also when the document is replaced", () => {
  n = 0;
  const steps = [...start().slice(1), step("ESTIMATION", "s", "EST-1", "APPROVED", { version: 1 }), step("QUOTATION", "q", "QTN-1", "SENT", { version: 1 }), step("PURCHASE_ORDER", "q", "PO-9", "RECEIVED", { poDate: "2026-12-31" })];
  later();
  steps.push(step("ESTIMATION", "s", "EST-1", "REVISED", { version: 1 }), step("QUOTATION", "q", "QTN-1", "DRAFT", { version: 1 }), step("PURCHASE_ORDER", "q", "PO-9", "REVISED"));
  assert.equal(jobNumber(steps).code, "E45-SI5-ES2-Q2");
  later();
  steps.push(step("ESTIMATION", "s", "EST-1", "APPROVED", { version: 1 }), step("QUOTATION", "q2", "QTN-2", "DRAFT", { version: 1 }), step("QUOTATION", "q", "QTN-1", "REMOVED"), step("PURCHASE_ORDER", "q", "PO-9", "REMOVED"));
  assert.equal(jobNumber(steps).code, "E45-SI5-ES2-Q2");
  later();
  steps.push(step("PURCHASE_ORDER", "q2", "PO-10", "RECEIVED", { poDate: "2027-01-02" }));
  assert.equal(jobNumber(steps).code, "E45-SI5-ES2-Q2-PO27/2");
  assert.deepEqual(jobNumber(steps).revisions.map((r) => r.code), ["ES1", "Q1", "PO26/1", "ES2", "Q2", "PO27/2"]);
});

test("skipped steps are left out and old jobs keep the version they had", () => {
  n = 0;
  assert.equal(jobNumber([step("ENQUIRY", "e", "INQ-7", "RECEIVED"), step("INSPECTION", "i", "SI-0003", "CANCELLED"), step("BOR", "b", "BOR-1", "FINALIZED", { version: 3 })]).code, "E7-B3");
  assert.equal(jobNumber([step("QUOTATION", "q", "QTN-26-0012", "DRAFT", { version: 1 })]).code, "Q12");
});

test("a job is found by its number, also by one from before a revision", () => {
  const jobs = [{ code: "L1-E1-SI1-B2" }, { code: "L10-E45-SI5-B1-ES1-Q2" }, { code: "E12" }];
  assert.deepEqual(matchJobNumber("L10-E45-SI5-B1-ES1-Q1", jobs), [jobs[1]]);
  assert.deepEqual(matchJobNumber("#l1", jobs), [jobs[0]]);
  assert.deepEqual(matchJobNumber("SI5", jobs), [jobs[1]]);
  assert.equal(matchJobNumber("Palm Bakery", jobs), null);
});
