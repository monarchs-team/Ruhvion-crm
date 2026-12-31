export interface StageInputs {
  status: string;
  readinessChecked: boolean;
  /** Every schedule version that is not replaced. */
  schedules: { status: string }[];
  hasPeople: boolean;
  advanceMissing: boolean;
  /** Something is still to be invoiced or paid by the client. */
  owed: boolean;
}

/** Where a project stands between the finished site visit and the last payment, in one short label. */
export function projectStage(p: StageInputs): string {
  if (p.status === "CANCELLED") return "Cancelled";
  if (p.status === "COMPLETED") return p.owed ? "Financial review" : "Completed";
  if (p.status === "ON_HOLD") return "On hold";
  if (p.status === "IN_PROGRESS") return "In progress";
  const has = (...statuses: string[]) => p.schedules.some((s) => statuses.includes(s.status));
  if (has("ACTIVE")) return !p.hasPeople ? "Schedule accepted, people needed" : p.advanceMissing ? "Resources ready, awaiting advance" : "Ready to start";
  if (has("APPROVED")) return "Schedule approved";
  if (has("PENDING_APPROVAL", "PENDING_REVIEW")) return "Schedule waiting for approval";
  return p.readinessChecked ? "Readiness confirmed" : "Site visit completed";
}

export interface NextInputs extends Pick<StageInputs, "status" | "readinessChecked" | "schedules" | "hasPeople" | "advanceMissing"> {
  /** People were asked for and HR has not answered yet. */
  peopleAsked: boolean;
  can: { lead: boolean; prepare: boolean; approve: boolean; accept: boolean; confirmPeople: boolean };
}

/** The next thing this person does on a project, and the tab where it is done. Null when somebody else is next. */
export function projectNext(p: NextInputs): { label: string; view: "schedule" | "site" } | null {
  if (!["OPEN", "IN_PROGRESS"].includes(p.status)) return null;
  const has = (...statuses: string[]) => p.schedules.some((s) => statuses.includes(s.status));
  const runs = p.can.lead || p.can.prepare;
  const schedule = (may: boolean, label: string) => (may ? { label, view: "schedule" as const } : null);
  if (has("PENDING_REVIEW")) return schedule(p.can.prepare, "Review the schedule");
  if (has("PENDING_APPROVAL")) return schedule(p.can.approve, "Approve the schedule");
  if (has("APPROVED")) return schedule(p.can.accept, "Accept the schedule");
  if (!has("ACTIVE") && p.status === "OPEN") {
    if (has("DRAFT", "SENT_BACK")) return schedule(runs, "Finish the schedule");
    return schedule(runs, p.readinessChecked ? "Prepare the schedule" : "Check readiness");
  }
  const site = (may: boolean, label: string) => (may ? { label, view: "site" as const } : null);
  if (p.peopleAsked) return site(p.can.confirmPeople, "Confirm the people");
  if (p.status === "IN_PROGRESS") return site(runs, "Daily report");
  if (!p.hasPeople) return site(runs, "Ask for people");
  return p.advanceMissing ? null : site(runs, "Start the work");
}
