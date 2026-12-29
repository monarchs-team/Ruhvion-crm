import test from "node:test";
import assert from "node:assert/strict";
import { projectStage, type StageInputs } from "../src/lib/projectStage";

const project = (changes: Partial<StageInputs>): StageInputs => ({ status: "OPEN", readinessChecked: false, schedules: [], hasPeople: false, advanceMissing: true, owed: true, ...changes });

test("the stage follows a project from the site visit to the last payment", () => {
  const steps: [Partial<StageInputs>, string][] = [
    [{}, "Site visit completed"],
    [{ readinessChecked: true }, "Readiness confirmed"],
    [{ readinessChecked: true, schedules: [{ status: "PENDING_APPROVAL" }] }, "Schedule waiting for approval"],
    [{ readinessChecked: true, schedules: [{ status: "APPROVED" }] }, "Schedule approved"],
    [{ schedules: [{ status: "ACTIVE" }] }, "Schedule accepted, people needed"],
    [{ schedules: [{ status: "ACTIVE" }], hasPeople: true }, "Resources ready, awaiting advance"],
    [{ schedules: [{ status: "ACTIVE" }], hasPeople: true, advanceMissing: false }, "Ready to start"],
    [{ status: "IN_PROGRESS" }, "In progress"],
    [{ status: "COMPLETED" }, "Financial review"],
    [{ status: "COMPLETED", owed: false }, "Completed"],
  ];
  for (const [changes, label] of steps) assert.equal(projectStage(project(changes)), label);
});

test("a new schedule version waiting for approval does not hide the accepted one", () => {
  assert.equal(projectStage(project({ schedules: [{ status: "PENDING_APPROVAL" }, { status: "ACTIVE" }], hasPeople: true, advanceMissing: false })), "Ready to start");
});

test("a project that was stopped says so whatever its schedule is", () => {
  assert.equal(projectStage(project({ status: "ON_HOLD", schedules: [{ status: "ACTIVE" }] })), "On hold");
  assert.equal(projectStage(project({ status: "CANCELLED", readinessChecked: true })), "Cancelled");
});
