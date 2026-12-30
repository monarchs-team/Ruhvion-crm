import assert from "node:assert/strict";
import { test } from "node:test";
import { lastMonths } from "../src/lib/months";

const keys = (date: Date) => lastMonths(6, date).map((m) => m.key);

test("the last six months are all different on the 31st", () => {
  assert.deepEqual(keys(new Date(2026, 11, 31, 0, 30)), ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
  assert.deepEqual(keys(new Date(2027, 2, 31)), ["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);
});

test("every day of three years gives six different months", () => {
  for (let day = 0; day < 1096; day++) assert.equal(new Set(keys(new Date(2026, 0, 1 + day))).size, 6);
});
