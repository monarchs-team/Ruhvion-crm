import test from "node:test";
import assert from "node:assert/strict";
import { borFormLine, borLineMissing, durationOf, emptyBorLine, writeDuration } from "../src/lib/borState";

test("a new item starts empty and cannot be saved like that", () => {
  assert.equal(borLineMissing(emptyBorLine()), "a category");
  assert.equal(borLineMissing({ description: "LABOUR", unit: "", qty: 1 }), "a unit");
  assert.equal(borLineMissing({ description: "LABOUR", unit: "DAY", qty: "" }), "a quantity");
  assert.equal(borLineMissing({ description: "LABOUR", unit: "DAY", qty: "2" }), null);
});

test("values nobody chose start empty, saved values stay", () => {
  const made = { itemName: "Stairs", description: null, unit: "NOS", qty: "1", notes: null };
  assert.deepEqual(borFormLine("DRAFT", made), { ...made, description: "", unit: "", qty: "" });
  assert.deepEqual(borFormLine("READY", { ...made, description: "LABOUR" }), { ...made, description: "LABOUR", qty: 1 });
  assert.deepEqual(borFormLine("REVISED", made), { ...made, description: "PURCHASE", qty: 1 });
});

test("a duration has no unit until one is chosen", () => {
  assert.deepEqual(durationOf("5 DAYS"), { value: "5", unit: "DAYS" });
  assert.deepEqual(durationOf(writeDuration("5", "")), { value: "5", unit: "" });
  assert.deepEqual(durationOf(writeDuration("", "HRS")), { value: "", unit: "HRS" });
  assert.equal(writeDuration("", ""), "");
});
