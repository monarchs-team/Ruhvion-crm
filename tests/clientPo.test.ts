import test from "node:test";
import assert from "node:assert/strict";
import { hasClientPo, isPoReceived, isSupplierCopy, keepOverallName, poDetailsChanged } from "../src/lib/clientPo";

const quote = (poStatus: string, clientStage = "SENT", clientPoNumber: string | null = "PO-7") => ({ poStatus, clientStage, clientPoNumber });

test("only a verified client PO opens the work order", () => {
  assert.equal(isPoReceived(quote("TO_VERIFY")), false);
  assert.equal(isPoReceived(quote("RECEIVED", "CONFIRMED")), true);
  assert.equal(isPoReceived(quote("AWAITING_PO")), false);
  assert.equal(hasClientPo(quote("TO_VERIFY")), true);
});

test("an older confirmed quotation with a PO number still counts as received", () => {
  assert.equal(isPoReceived(quote("NONE", "CONFIRMED")), true);
  assert.equal(isPoReceived(quote("NONE", "CONFIRMED", "")), false);
});

test("a changed number, date or file is noticed, and a field left out is not a change", () => {
  const saved = { clientPoNumber: "PO-7", clientPoDate: new Date("2027-01-05"), clientPoUrl: null };
  assert.equal(poDetailsChanged(saved, { clientPoNumber: " PO-7 ", clientPoDate: "2027-01-05", clientPoUrl: "" }), false);
  assert.equal(poDetailsChanged(saved, {}), false);
  assert.equal(poDetailsChanged(saved, { clientPoNumber: "PO-8" }), true);
  assert.equal(poDetailsChanged(saved, { clientPoDate: "2027-01-06" }), true);
  assert.equal(poDetailsChanged(saved, { clientPoUrl: "/api/v1/files?key=x" }), true);
});

const quotes = [
  { id: "a", estimationId: "e1", subject: "test — Overall Quotation" },
  { id: "b", estimationId: "e1", subject: "test — Gulf Steel" },
  { id: "c", estimationId: "e2", subject: "Overall fit-out — Gulf Steel" },
  { id: "d", estimationId: "e2", subject: "Overall fit-out — Emirates Glass" },
  { id: "e", estimationId: null, subject: "Gate" },
];

test("only a quotation next to an overall one is a supplier's copy", () => {
  assert.deepEqual(quotes.filter((q) => isSupplierCopy(q, quotes)).map((q) => q.id), ["b"]);
});

test("an edited overall quotation stays the overall one", () => {
  assert.equal(keepOverallName("test — Overall Quotation", "Dream valley"), "Dream valley — Overall Quotation");
  assert.equal(keepOverallName("test — Overall Quotation", "Dream valley — Overall Quotation"), "Dream valley — Overall Quotation");
  assert.equal(keepOverallName("test — Overall Quotation", null), "Overall Quotation");
  assert.equal(keepOverallName("test — Gulf Steel", "Gate"), "Gate");
});
