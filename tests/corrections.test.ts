import assert from "node:assert/strict";
import test from "node:test";
import { borStep } from "../src/lib/borState";
import { isPoReceived, jobKey, sameJobWhere } from "../src/lib/clientPo";
import { applyDraft, withoutSecrets } from "../src/lib/drafts";

test("a BOR asks for its details first, then to be verified, then only to be revised", () => {
  assert.equal(borStep({ status: "DRAFT", lines: [{ description: null, notes: null }] }), "FILL");
  assert.equal(borStep({ status: "DRAFT", lines: [{ description: "PURCHASE" }] }), "VERIFY");
  assert.equal(borStep({ status: "READY", lines: [{ description: null }] }), "VERIFY");
  assert.equal(borStep({ status: "REVISED", lines: [{ description: "PURCHASE" }] }), "FILL");
  assert.equal(borStep({ status: "FINALIZED" }), "REVISE");
});

test("quotations of one enquiry or estimation are one job", () => {
  const a = { id: "a", enquiryId: "e", estimationId: "x" };
  assert.equal(jobKey(a), jobKey({ id: "b", enquiryId: "e", estimationId: "y" }));
  assert.equal(jobKey({ id: "c", enquiryId: null, estimationId: null }), "c");
  assert.deepEqual(sameJobWhere(a), { enquiryId: "e", id: { not: "a" } });
  assert.deepEqual(sameJobWhere({ id: "c", enquiryId: null, estimationId: null }), { id: "" });
  assert.equal(isPoReceived({ poStatus: "NOT_SELECTED", clientStage: "CONFIRMED", clientPoNumber: "1" }), false);
});

test("a draft keeps what was typed, takes the rest from the record and never holds secrets", () => {
  const base = { a: 1, b: 2, c: 3 };
  assert.deepEqual(applyDraft({ a: 1, b: 9, c: 3 }, { base, value: { a: 5, b: 2, c: 3 } } as any), { a: 5, b: 9, c: 3 });
  assert.ok(!JSON.stringify(withoutSecrets({ name: "x", password: "p", iban: "i" })).match(/"p"|"i"/));
});
