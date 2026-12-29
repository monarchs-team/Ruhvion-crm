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
