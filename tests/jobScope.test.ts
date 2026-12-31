import test from "node:test";
import assert from "node:assert/strict";
import { estimationTitle, followTitle, inspectionScope, latestScope, quotationScope, readScope, shortTitle, withScope, withoutScope } from "../src/lib/jobScope";

test("a project title is the short first line of the scope", () => {
  assert.equal(shortTitle("1. Steel tank on the roof\n2. Ladder"), "Steel tank on the roof");
  assert.equal(shortTitle("Dear Sir,\n\nSupply of 4 gates. Please quote."), "Supply of 4 gates");
  assert.equal(shortTitle("TBD — clarify scope with client"), "");
  const long = shortTitle("Supply and installation of a glass fibre lined steel water tank with ladder, railing and pump room");
  assert.ok(long.length <= 71 && long.endsWith("…"));
});

test("a title follows the scope until somebody writes their own", () => {
  assert.equal(followTitle("Steel tank", "Steel tank", "Steel tank and ladder"), "Steel tank and ladder");
  assert.equal(followTitle("", "", "Gates"), "Gates");
  assert.equal(followTitle("Palm villa", "Steel tank", "Gates"), "Palm villa");
});

test("the newest scope of the job wins", () => {
  assert.equal(inspectionScope({ status: "VERIFIED", findings: "found", clientConfirmedScope: "confirmed" }), "confirmed");
  assert.equal(inspectionScope({ status: "REPORT_VERIFIED", findings: "reported", clientConfirmedScope: "confirmed" }), "reported");
  assert.equal(latestScope("", null, "TBD", "lead"), "lead");
});

test("the scope lives beside the notes without changing them", () => {
  const sheets = 'Call first\n<!--EST_SHEETS:[{"code":"EST-1"}]-->';
  const saved = withScope(sheets, 'Tank --> "big"\nLadder');
  assert.equal(readScope(saved), 'Tank --> "big"\nLadder');
  assert.equal(withoutScope(saved), sheets);
  assert.equal(readScope(withScope(saved, "New")), "New");
  assert.equal(withoutScope(withScope(saved, "")), sheets);
  assert.equal(withScope(null, ""), null);
});

test("estimation title and quotation scope", () => {
  assert.equal(estimationTitle("EST-1: Steel tank"), "Steel tank");
  assert.equal(estimationTitle("EST-1"), "");
  assert.equal(estimationTitle("EST-1: Tank | EST-2: Gate"), "");
  assert.equal(quotationScope("Tank", "Standard", false), "Tank");
  assert.equal(quotationScope("Tank", "Our text", true), "Tank\n\nOur text");
  assert.equal(quotationScope("", "Standard", false), "Standard");
});
