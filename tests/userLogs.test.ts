import test from "node:test";
import assert from "node:assert/strict";
import { logged, plainEntry } from "../src/lib/auditLog";
import { readDevice } from "../src/lib/device";
import { canOpenPage } from "../src/lib/permissions";

test("only the Admin and the Branch Admin open the user logs", () => {
  for (const role of ["ADMIN", "BRANCH_ADMIN", "SYSTEM_ADMIN"]) assert.equal(canOpenPage(role, "users"), true, role);
  for (const role of ["GENERAL_MANAGER", "MANAGER", "SALES", "ENGINEER", "ACCOUNTANT", "PROJECT_MANAGER", "PROJECT_ENGINEER", "HR", "ESTIMATOR", "SITE_INSPECTOR", "STAFF", "VIEWER"]) assert.equal(canOpenPage(role, "users"), false, role);
});

test("a device is named from what its browser says", () => {
  const chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0";
  assert.deepEqual(readDevice(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36`), { type: "Computer", system: "Windows", browser: "Chrome 141" });
  assert.equal(readDevice(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36 Edg/141.0.0.0`).browser, "Edge 141");
  assert.deepEqual(readDevice(`Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A) ${chrome} Mobile Safari/537.36`), { type: "Phone", system: "Android (SM-S918B)", browser: "Chrome 141" });
  assert.equal(readDevice(`Mozilla/5.0 (Linux; Android 10; K) ${chrome} Mobile Safari/537.36`).system, "Android");
  assert.deepEqual(readDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"), { type: "Phone", system: "iPhone", browser: "Safari 18" });
  assert.deepEqual(readDevice(null), { type: "Unknown", system: "Unknown device", browser: "Unknown browser" });
});

test("a plain log entry names the record and the step, and no other value", () => {
  const entry = plainEntry("PATCH", "http://x/api/v1/workforce", { entity: "leave_status", id: "l1", status: "APPROVED", reason: "private", salary: 9000 }, { ok: true });
  assert.deepEqual(entry, { action: "UPDATE", entity: "LeaveStatus", entityId: "l1", summary: "Updated leave status (approved)" });
  assert.equal(plainEntry("POST", "http://x/api/v1/procurement", { entity: "item" }, { id: "i1", sku: "ST-1" })?.summary, "Added item ST-1");
  assert.equal(plainEntry("DELETE", "http://x/api/v1/settings?entity=tax_code&id=t1", {}, { ok: true })?.entityId, "t1");
  assert.equal(plainEntry("PATCH", "http://x/api/v1/settings", { entity: "notifications_read" }, {}), null);
});

test("the wrapper leaves the request and the answer as they are", async () => {
  const handler = logged(async (req) => Response.json(await req.json(), { status: 201 }));
  const res = await handler(new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json" }, body: '{"a":1}' }));
  assert.deepEqual([res.status, await res.json()], [201, { a: 1 }]);
});
