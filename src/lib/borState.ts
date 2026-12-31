/*
 * status of a BOR: DRAFT (made by the CRM from the site report, not filled in yet), REVISED (reopened), READY (filled in
 * and saved, waits to be verified) or FINALIZED (verified, so it is in Pre-Estimation).
 */

type BorState = { status: string; lines?: { description?: string | null; notes?: string | null }[] | null };

/** What can be done with a BOR next. A BOR that was filled in before READY existed is known by its item details. */
export function borStep(bor: BorState): "FILL" | "VERIFY" | "REVISE" {
  if (bor.status === "FINALIZED") return "REVISE";
  if (bor.status === "READY") return "VERIFY";
  return bor.status === "DRAFT" && (bor.lines || []).some((l) => l.description || l.notes) ? "VERIFY" : "FILL";
}
