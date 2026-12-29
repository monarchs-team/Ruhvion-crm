import test from "node:test";
import assert from "node:assert/strict";
import { hasClientPo, isPoReceived, poDetailsChanged } from "../src/lib/clientPo";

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
