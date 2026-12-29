import { durationDays, isDay, type Activity } from "@/lib/schedule";

/** Days on which a person can't take new work, with the reason in words that don't reveal private details. */
export interface BusyPeriod {
  employeeId: string;
  from: string;
  to: string;
  label: string;
  /** Set when the reason is another manpower request, so a request never clashes with itself. */
  requestId?: string;
}

export interface SiteFile {
  name: string;
  url: string;
  kind: "photo" | "video" | "voice" | "document";
}

export const BREAK_HOURS = 1;
export const NORMAL_HOURS = 8;
/** How long after the day an engineer can still correct a report. */
export const REPORT_EDIT_DAYS = 2;

/** Why this person can't work on all of these days, or null when they are free. */
export function clash(busy: BusyPeriod[], employeeId: string, from: string, to: string, ownRequestId?: string): string | null {
  const period = busy.find((b) => b.employeeId === employeeId && b.from <= to && b.to >= from && (!b.requestId || b.requestId !== ownRequestId));
  return period ? `${period.label}, ${period.from} to ${period.to}` : null;
}

const minutes = (time: string) => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/**
 * Hours from arrival and departure. One hour of break is taken off a day longer than five hours, and work beyond
 * eight hours is overtime. A departure before the arrival is on the next day.
 */
export function workedHours(timeIn: string, timeOut: string): { hours: number; overtime: number; breakHours: number } | null {
  const start = minutes(timeIn);
  const end = minutes(timeOut);
  if (start === null || end === null || start === end) return null;
  const present = ((end - start + 24 * 60) % (24 * 60)) / 60;
  const breakHours = present > 5 ? BREAK_HOURS : 0;
  const worked = Math.round((present - breakHours) * 100) / 100;
  return { hours: Math.min(worked, NORMAL_HOURS), overtime: Math.max(0, Math.round((worked - NORMAL_HOURS) * 100) / 100), breakHours };
}

/** How far the whole project is: every activity counts by its number of planned days. */
export function projectProgress(activities: (Pick<Activity, "startDate" | "finishDate"> & { progressPct: number })[]): number {
  const days = activities.reduce((sum, a) => sum + durationDays(a), 0);
  return days ? Math.round(activities.reduce((sum, a) => sum + a.progressPct * durationDays(a), 0) / days) : 0;
}

/** What is still missing before physical work may start. */
export function startProblem(project: { hasSchedule: boolean; hasPeople: boolean; advance: string | null }): string | null {
  if (!project.hasSchedule) return "Work starts after the schedule is approved and the project engineer has accepted it. See Readiness & Schedule.";
  if (!project.hasPeople) return "Work starts after HR has confirmed the people. See Site Work.";
  return project.advance;
}

/** The current day in the time zone that is furthest ahead, so nobody's own today is refused as a future day. */
export const latestToday = (now = new Date()) => new Date(now.getTime() + 14 * 3_600_000).toISOString().slice(0, 10);

/** Today where this person is. */
export function localToday(now = new Date()): string {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export type ActivityState = "DONE" | "LATE" | "RUNNING" | "PLANNED";

export function activityState(a: { startDate: string; finishDate: string; finishedOn: string | null; progressPct: number }, today: string): ActivityState {
  if (a.finishedOn) return "DONE";
  if (a.finishDate < today) return "LATE";
  return a.progressPct > 0 || a.startDate <= today ? "RUNNING" : "PLANNED";
}

export const validRange = (from: string, to: string) => isDay(from) && isDay(to) && from <= to;
