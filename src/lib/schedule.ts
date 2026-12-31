/** One planned activity. Dates are whole days, written as YYYY-MM-DD. */
export interface Activity {
  /** Stays the same in every version, so S1 and S2 can be compared line by line. */
  code: string;
  phase: string;
  name: string;
  startDate: string;
  finishDate: string;
  /** An invoice is due when this activity is finished. Not sent to people who may not see prices. */
  isInvoiceMilestone?: boolean;
}

export type ScheduleStatus = "DRAFT" | "PENDING_REVIEW" | "PENDING_APPROVAL" | "APPROVED" | "ACTIVE" | "SENT_BACK" | "SUPERSEDED";

export const SCHEDULE_STATUS_LABELS: Record<ScheduleStatus, string> = {
  DRAFT: "Draft",
  PENDING_REVIEW: "Waiting for Branch Admin",
  PENDING_APPROVAL: "Waiting for Manager",
  APPROVED: "Waiting for engineer to accept",
  ACTIVE: "In use",
  SENT_BACK: "Sent back",
  SUPERSEDED: "Replaced",
};

const DAY = 86_400_000;
const asTime = (day: string) => Date.parse(`${day}T00:00:00Z`);

export const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(asTime(value)) && addDays(value, 0) === value;

export function addDays(day: string, days: number): string {
  return new Date(asTime(day) + days * DAY).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((asTime(to) - asTime(from)) / DAY);
}

/** Both the first and the last day are work days, so an activity from the 11th to the 16th takes 6 days. */
export const durationDays = (a: Pick<Activity, "startDate" | "finishDate">) => daysBetween(a.startDate, a.finishDate) + 1;

/**
 * Gives one activity a new finish date and moves every activity that starts after its old finish by the same number
 * of days. Those keep their length. Activities that run beside it stay where they are, and every calendar day counts.
 */
export function moveFinish(activities: Activity[], code: string, newFinish: string): Activity[] {
  const moved = activities.find((a) => a.code === code);
  if (!moved) return activities;
  const shift = daysBetween(moved.finishDate, newFinish);
  return activities.map((a) => {
    if (a.code === code) return { ...a, startDate: a.startDate > newFinish ? newFinish : a.startDate, finishDate: newFinish };
    if (a.startDate <= moved.finishDate) return a;
    return { ...a, startDate: addDays(a.startDate, shift), finishDate: addDays(a.finishDate, shift) };
  });
}

/**
 * Pushes (more days) or pulls (fewer days) every activity that comes after the given one in the plan. The plan in use
 * decides which ones those are, so moving twice, or after a finish date changed, still moves the same activities.
 */
export function moveLaterWork(activities: Activity[], plan: Activity[], code: string, days: number): Activity[] {
  const planned = new Map(plan.map((a) => [a.code, a]));
  const anchor = planned.get(code);
  if (!anchor) return activities;
  return activities.map((a) =>
    (planned.get(a.code) ?? a).startDate > anchor.finishDate ? { ...a, startDate: addDays(a.startDate, days), finishDate: addDays(a.finishDate, days) } : a,
  );
}

/** The first problem that stops a schedule from being sent, in words for the person who fills it in. */
export function scheduleProblem(activities: Activity[]): string | null {
  if (activities.length === 0) return "Add at least one activity";
  const codes = new Set<string>();
  for (const [i, a] of activities.entries()) {
    const name = a.name.trim() || `Activity ${i + 1}`;
    if (a.name.trim().length < 2) return `Write a name for activity ${i + 1}`;
    if (!isDay(a.startDate) || !isDay(a.finishDate)) return `Choose both dates for "${name}"`;
    if (a.finishDate < a.startDate) return `"${name}" finishes before it starts`;
    if (!a.code || codes.has(a.code)) return `"${name}" needs its own activity number`;
    codes.add(a.code);
  }
  return null;
}

/** The next free number: A-01, A-02 and so on. Numbers of removed activities are not used again within a schedule. */
export function nextActivityCode(activities: Pick<Activity, "code">[]): string {
  const highest = activities.reduce((max, a) => Math.max(max, Number(/^A-(\d+)$/.exec(a.code)?.[1] ?? 0)), 0);
  return `A-${String(highest + 1).padStart(2, "0")}`;
}

export const lastFinish = (activities: Activity[]) => activities.reduce((last, a) => (a.finishDate > last ? a.finishDate : last), "");

export type SetupStep = "READINESS" | "SCHEDULE" | "REVIEW" | "APPROVAL" | "ACCEPTANCE" | "READY";

export const SETUP_STEPS = ["Readiness", "Schedule", "Approval", "Engineer accepts"] as const;

/** Where a project stands before work starts, and who acts next. Worked out from its records, so it can't go stale. */
export function setupStep(project: { readinessConfirmedAt: Date | string | null; schedules: { status: string }[] }): SetupStep {
  const has = (status: ScheduleStatus) => project.schedules.some((s) => s.status === status);
  if (has("ACTIVE")) return "READY";
  if (!project.readinessConfirmedAt) return "READINESS";
  if (has("PENDING_REVIEW")) return "REVIEW";
  if (has("PENDING_APPROVAL")) return "APPROVAL";
  if (has("APPROVED")) return "ACCEPTANCE";
  return "SCHEDULE";
}

export const SETUP_LABELS: Record<SetupStep, string> = {
  READINESS: "Waiting for the readiness check",
  SCHEDULE: "Waiting for the schedule",
  REVIEW: "Schedule waiting for Branch Admin",
  APPROVAL: "Schedule waiting for approval",
  ACCEPTANCE: "Waiting for the engineer to accept",
  READY: "Schedule accepted",
};
