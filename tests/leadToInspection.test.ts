import assert from "node:assert/strict";
import { test } from "node:test";
import { hasOpenClarification, leadStep, missingForInspection } from "../src/lib/enquiryReady";
import { canVisitSites, crmJobsOf, isVisitingJob } from "../src/lib/nameLists";

const complete = { companyName: "Palm Bakery", pocName: "Sara", pocMobile: "0500000000", location: "DUBAI", address: "Shop 4", scopeOfWorks: "Mezzanine floor" };

test("a lead offers both steps, then only follow-up, then the enquiry", () => {
  assert.equal(leadStep([]), "CHOOSE");
  assert.equal(leadStep([{ status: "CANCELLED" }]), "CHOOSE");
  assert.equal(leadStep([{ status: "DONE" }, { status: "OPEN" }]), "FOLLOW_UP");
  assert.equal(leadStep([{ status: "DONE" }]), "ENQUIRY");
});

test("an enquiry is ready for the inspection once every detail is in and no clarification is open", () => {
  assert.deepEqual(missingForInspection(complete), []);
  assert.deepEqual(missingForInspection({ ...complete, address: " " }), ["Site Address"]);
  assert.equal(hasOpenClarification({ clarifications: [{ status: "RESOLVED" }] }), false);
  assert.equal(hasOpenClarification({ clarifications: [{ status: "RESOLVED" }, { status: "OPEN" }] }), true);
});

test("name lists follow the role and the panels from User Management", () => {
  assert.deepEqual(crmJobsOf("SALES"), ["lead", "enquiry", "followup", "client"]);
  for (const role of ["HR", "VIEWER", "ACCOUNTANT", "SITE_INSPECTOR", "PROJECT_ENGINEER"]) assert.deepEqual(crmJobsOf(role), []);
  assert.deepEqual(crmJobsOf("SALES", { panels: ["leads"] }), ["lead", "client"]);
  assert.ok(crmJobsOf("BRANCH_ADMIN").includes("lead"));
  assert.ok(canVisitSites("SITE_INSPECTOR") && !canVisitSites("HR"));
  assert.ok(isVisitingJob("Site Inspector") && !isVisitingJob("Welder") && !isVisitingJob(null));
});
