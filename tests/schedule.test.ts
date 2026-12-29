import test from "node:test";
import assert from "node:assert/strict";
import { durationDays, moveFinish, moveLaterWork, nextActivityCode, scheduleProblem, setupStep, type Activity } from "../src/lib/schedule";

const activity = (code: string, startDate: string, finishDate: string): Activity => ({ code, phase: "General", name: `Work ${code}`, startDate, finishDate });
// The example from Star Fab's minutes: soil compaction from the 11th to the 16th, then the drainage slope from the 17th.
const s1 = [activity("A-01", "2027-01-11", "2027-01-16"), activity("A-02", "2027-01-17", "2027-01-20"), activity("A-03", "2027-01-15", "2027-01-25")];
const dates = (list: Activity[]) => list.map((a) => [a.startDate.slice(8), a.finishDate.slice(8)]);

test("an early finish pulls the later work forward and keeps its length", () => {
  const s2 = moveFinish(s1, "A-01", "2027-01-15");
  assert.deepEqual(dates(s2), [["11", "15"], ["16", "19"], ["15", "25"]]);
  assert.equal(durationDays(s2[1]), durationDays(s1[1]));
});

test("a late finish pushes the later work back, and work that runs beside it stays", () => {
  assert.deepEqual(dates(moveFinish(s1, "A-01", "2027-01-18")), [["11", "18"], ["19", "22"], ["15", "25"]]);
});

test("moving a date across a month end keeps whole days", () => {
  const list = [activity("A-01", "2027-02-20", "2027-02-27"), activity("A-02", "2027-02-28", "2027-03-02")];
  const [, next] = moveFinish(list, "A-01", "2027-03-01");
  assert.deepEqual([next.startDate, next.finishDate], ["2027-03-02", "2027-03-04"]);
});

test("a schedule needs names, dates in order and separate numbers", () => {
  assert.equal(scheduleProblem(s1), null);
  assert.match(scheduleProblem([])!, /at least one/);
  assert.match(scheduleProblem([activity("A-01", "2027-01-11", "2027-01-10")])!, /finishes before/);
  assert.match(scheduleProblem([activity("A-01", "2027-02-30", "2027-03-01")])!, /both dates/);
  assert.match(scheduleProblem([s1[0], s1[0]])!, /own activity number/);
  assert.equal(nextActivityCode(s1), "A-04");
});

test("a project moves from readiness to an accepted schedule", () => {
  const at = (readinessConfirmedAt: string | null, ...statuses: string[]) => setupStep({ readinessConfirmedAt, schedules: statuses.map((status) => ({ status })) });
  assert.equal(at(null), "READINESS");
  assert.equal(at("2027-01-01"), "SCHEDULE");
  assert.equal(at("2027-01-01", "SENT_BACK"), "SCHEDULE");
  assert.equal(at("2027-01-01", "PENDING_APPROVAL"), "APPROVAL");
  assert.equal(at("2027-01-01", "APPROVED"), "ACCEPTANCE");
  assert.equal(at("2027-01-01", "PENDING_REVIEW", "ACTIVE"), "READY");
});

test("later work can be pushed or pulled by a chosen number of days", () => {
  const pushed = moveLaterWork(s1, s1, "A-01", 3);
  assert.deepEqual(dates(pushed), [["11", "16"], ["20", "23"], ["15", "25"]]);
  assert.deepEqual(moveLaterWork(pushed, s1, "A-01", -3), s1);
  // Compaction ends on the 18th but the drainage work moves by one day only: the plan still knows what comes after it.
  const late = s1.map((a) => (a.code === "A-01" ? { ...a, finishDate: "2027-01-18" } : a));
  assert.deepEqual(dates(moveLaterWork(late, s1, "A-01", 1)), [["11", "18"], ["18", "21"], ["15", "25"]]);
  // An activity that is not in the plan yet goes by its own dates.
  assert.deepEqual(dates(moveLaterWork([...s1, activity("A-04", "2027-01-26", "2027-01-27")], s1, "A-03", 2)).at(-1), ["28", "29"]);
});
