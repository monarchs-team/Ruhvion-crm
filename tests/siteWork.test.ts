import test from "node:test";
import assert from "node:assert/strict";
import { activityState, clash, latestToday, projectProgress, startProblem, validRange, workedHours, type BusyPeriod } from "../src/lib/siteWork";

const busy: BusyPeriod[] = [
  { employeeId: "ali", from: "2027-01-10", to: "2027-01-12", label: "Works on PRJ-1", requestId: "r1" },
  { employeeId: "sam", from: "2027-01-05", to: "2027-01-06", label: "On leave" },
];

test("a person can't be in two places on the same day", () => {
  assert.equal(clash(busy, "ali", "2027-01-12", "2027-01-20"), "Works on PRJ-1, 2027-01-10 to 2027-01-12");
  assert.equal(clash(busy, "ali", "2027-01-13", "2027-01-20"), null);
  assert.equal(clash(busy, "ali", "2027-01-01", "2027-01-09"), null);
  assert.match(clash(busy, "sam", "2027-01-01", "2027-01-31")!, /On leave/);
});

test("a request does not clash with itself, but leave always counts", () => {
  assert.equal(clash(busy, "ali", "2027-01-10", "2027-01-12", "r1"), null);
  assert.ok(clash(busy, "ali", "2027-01-10", "2027-01-12", "r2"));
  assert.ok(clash(busy, "sam", "2027-01-05", "2027-01-05", "r1"));
});

test("hours leave out the break and split off overtime", () => {
  assert.deepEqual(workedHours("08:00", "17:00"), { hours: 8, overtime: 0, breakHours: 1 });
  assert.deepEqual(workedHours("08:00", "19:30"), { hours: 8, overtime: 2.5, breakHours: 1 });
  assert.deepEqual(workedHours("08:00", "12:00"), { hours: 4, overtime: 0, breakHours: 0 });
  assert.deepEqual(workedHours("20:00", "05:00"), { hours: 8, overtime: 0, breakHours: 1 });
  for (const [a, b] of [["08:00", "08:00"], ["", "17:00"], ["25:00", "17:00"]]) assert.equal(workedHours(a, b), null);
});

test("long activities weigh more in the project's progress", () => {
  const long = { startDate: "2027-01-01", finishDate: "2027-01-09", progressPct: 100 };
  const short = { startDate: "2027-01-10", finishDate: "2027-01-10", progressPct: 0 };
  assert.equal(projectProgress([long, short]), 90);
  assert.equal(projectProgress([]), 0);
});

test("work starts only with an accepted schedule and confirmed people", () => {
  assert.match(startProblem({ hasSchedule: false, hasPeople: true, advance: null })!, /schedule/);
  assert.match(startProblem({ hasSchedule: true, hasPeople: false, advance: null })!, /HR/);
  assert.equal(startProblem({ hasSchedule: true, hasPeople: true, advance: null }), null);
  assert.equal(startProblem({ hasSchedule: true, hasPeople: true, advance: "Advance first" }), "Advance first");
});

test("an activity is late from the day after its planned finish", () => {
  const a = { startDate: "2027-01-05", finishDate: "2027-01-10", finishedOn: null, progressPct: 0 };
  assert.equal(activityState(a, "2027-01-04"), "PLANNED");
  assert.equal(activityState(a, "2027-01-10"), "RUNNING");
  assert.equal(activityState(a, "2027-01-11"), "LATE");
  assert.equal(activityState({ ...a, finishedOn: "2027-01-12" }, "2027-01-20"), "DONE");
});

test("dates", () => {
  assert.equal(latestToday(new Date("2027-01-01T12:00:00Z")), "2027-01-02");
  assert.equal(validRange("2027-01-02", "2027-01-01"), false);
  assert.equal(validRange("2027-01-01", "2027-01-01"), true);
});
