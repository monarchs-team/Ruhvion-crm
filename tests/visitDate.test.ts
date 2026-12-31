import test from "node:test";
import assert from "node:assert/strict";
import { answerDate, dateSteps, dateWaitsFor, proposeDate } from "../src/lib/visitDate";
import { handoverStage } from "../src/lib/handoverStage";

const day = (d: string) => new Date(`${d}T00:00:00Z`);

test("a visit date goes back and forth until one side accepts it", () => {
  let visit: any = proposeDate({}, "OFFICE", "Office", day("2027-01-10"));
  assert.equal(dateWaitsFor(visit), "VISITOR");
  const apply = (side: "VISITOR" | "OFFICE", answer: Parameters<typeof answerDate>[3]) => {
    const result = answerDate(visit, side, side, answer);
    if ("error" in result) return result.error;
    visit = { ...visit, ...result.data };
    return null;
  };
  assert.match(apply("VISITOR", { accept: false, date: "2027-01-12" })!, /why/);
  assert.match(apply("VISITOR", { accept: false, date: "2027-01-10", reason: "Busy" })!, /another date/);
  assert.equal(apply("VISITOR", { accept: false, date: "2027-01-12", reason: "Busy" }), null);
  assert.equal(dateWaitsFor(visit), "OFFICE");
  assert.match(apply("VISITOR", { accept: true })!, /office/);
  assert.equal(apply("OFFICE", { accept: false, date: "2027-01-13", reason: "Client is closed" }), null);
  assert.equal(dateWaitsFor(visit), "VISITOR");
  assert.equal(apply("VISITOR", { accept: true }), null);
  assert.equal(dateWaitsFor(visit), null);
  assert.equal(visit.scheduledAt.toISOString().slice(0, 10), "2027-01-13");
  assert.deepEqual(dateSteps(visit).map((s) => s.action), ["PLANNED", "ASKED", "ASKED", "ACCEPTED"]);
  assert.match(apply("OFFICE", { accept: true })!, /already agreed/);
});

test("visits from before this rule count as agreed", () => {
  assert.equal(dateWaitsFor({ dateStatus: null, dateWith: null }), null);
});

test("a job is never complete before its PO is submitted", () => {
  const visit = { status: "SCHEDULED", readyToStart: null, dateStatus: "PROPOSED", dateWith: "VISITOR" };
  const wo = (v?: { status?: string; readyToStart?: boolean }) => ({ workOrder: { status: "OPEN", siteVisits: v ? [{ ...visit, ...v }] : [] } });
  assert.equal(handoverStage({ poStatus: "AWAITING_PO" }), "Waiting for the client's PO");
  assert.equal(handoverStage({ poStatus: "NONE", approvalStatus: "APPROVED" }), "Waiting for the client's PO");
  assert.equal(handoverStage({ poStatus: "NONE", approvalStatus: "PENDING" }), "Quotation to be approved first");
  assert.equal(handoverStage({ poStatus: "RECEIVED", poNumber: null }), "PO not submitted yet");
  assert.equal(handoverStage({ poStatus: "TO_VERIFY", poNumber: "1" }), "PO submitted, waiting for the Manager");
  assert.equal(handoverStage({ poStatus: "RECEIVED", poNumber: "1" }), "PO received, work order next");
  assert.equal(handoverStage(wo()), "Site visit to be assigned");
  assert.equal(handoverStage(wo({})), "Engineer to accept the date");
  assert.equal(handoverStage(wo({ status: "SUBMITTED" })), "Visit report to be verified");
  assert.equal(handoverStage(wo({ status: "COMPLETED", readyToStart: true })), "Visit verified, project initiation next");
});
