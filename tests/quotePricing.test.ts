import test from "node:test";
import assert from "node:assert/strict";
import { sellingRates } from "../src/lib/quotePricing";

const total = (lines: { qty: number; unitRate: number }[], price: number) => {
  const rates = sellingRates(lines, price);
  return Math.round(lines.reduce((s, l, i) => s + Math.round(l.qty * rates[i] * 100) / 100, 0) * 100) / 100;
};

test("the quotation is made at the approved price, not at cost", () => {
  assert.equal(total([{ qty: 1, unitRate: 6000 }, { qty: 1, unitRate: 2000 }, { qty: 1, unitRate: 1000 }], 12500), 12500);
  assert.equal(total([{ qty: 137, unitRate: 3.33 }, { qty: 1, unitRate: 47.1 }], 1500), 1500);
  const pieces = total([{ qty: 137, unitRate: 3.33 }, { qty: 11, unitRate: 47.1 }], 1500);
  assert.ok(pieces >= 1500 && pieces < 1502);
});

test("without a higher approved price the rates stay as they are", () => {
  assert.equal(total([{ qty: 2, unitRate: 50 }], 0), 100);
  assert.equal(total([{ qty: 2, unitRate: 50 }], 90), 100);
});
