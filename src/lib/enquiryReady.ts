type InspectionDetails = {
  companyName?: string | null; pocName?: string | null; pocMobile?: string | null;
  location?: string | null; address?: string | null; scopeOfWorks?: string | null;
};

/** What an enquiry still needs before an inspector can be sent. The screen and the server use the same list. */
export function missingForInspection(enq: InspectionDetails): string[] {
  const missing: string[] = [];
  if (!enq.companyName?.trim() || enq.companyName.startsWith("Pending")) missing.push("Company Name");
  if (!enq.pocName?.trim() || enq.pocName.startsWith("Pending")) missing.push("POC Name");
  if (!enq.pocMobile?.trim() || enq.pocMobile === "TBD") missing.push("POC Mobile");
  if (!enq.location?.trim()) missing.push("Region / Location");
  if (!enq.address?.trim()) missing.push("Site Address");
  if (!enq.scopeOfWorks?.trim() || enq.scopeOfWorks.startsWith("TBD")) missing.push("Scope of Works");
  return missing;
}

export const hasOpenClarification = (enq: { clarifications?: { status: string }[] | null }) =>
  (enq.clarifications || []).some((c) => c.status === "OPEN");

/** Where a lead stands: nobody follows it up yet, a follow-up is open, or it was followed up and can become an enquiry. */
export function leadStep(followUps?: { status: string }[] | null): "CHOOSE" | "FOLLOW_UP" | "ENQUIRY" {
  const kept = (followUps || []).filter((f) => f.status !== "CANCELLED");
  if (kept.length === 0) return "CHOOSE";
  return kept.some((f) => f.status === "OPEN") ? "FOLLOW_UP" : "ENQUIRY";
}
