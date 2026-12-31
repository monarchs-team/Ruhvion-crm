import { dateWaitsFor } from "./visitDate";

interface Visit { status: string; readyToStart: boolean | null; dateStatus: string | null; dateWith: string | null }

/** Where a job stands from the sent quotation until its project exists. Nobody sets this by hand. */
export function handoverStage(job: { poStatus?: string; approvalStatus?: string; poNumber?: string | null; workOrder?: { status: string; siteVisits: Visit[] } | null }): string {
  const { workOrder } = job;
  if (!workOrder) {
    if (job.poStatus === "TO_VERIFY") return "PO submitted, waiting for the Manager";
    // A quotation without its approval can't take the PO yet, even when it is marked as sent.
    if (job.approvalStatus && job.approvalStatus !== "APPROVED") return "Quotation to be approved first";
    if (job.poStatus === "AWAITING_PO" || job.poStatus === "NONE") return "Waiting for the client's PO";
    return job.poNumber ? "PO received, work order next" : "PO not submitted yet";
  }
  if (workOrder.status === "CANCELLED") return "Cancelled";
  const visit = workOrder.siteVisits.find((v) => v.status !== "CANCELLED");
  if (!visit) return "Site visit to be assigned";
  return visitStage(visit);
}

export function visitStage(visit: Visit): string {
  if (visit.status === "CANCELLED") return "Cancelled";
  if (visit.status === "SUBMITTED") return "Visit report to be verified";
  if (visit.status === "COMPLETED") return visit.readyToStart ? "Visit verified, project initiation next" : "Site not ready, another visit needed";
  const waitsFor = dateWaitsFor(visit);
  return waitsFor === "VISITOR" ? "Engineer to accept the date" : waitsFor === "OFFICE" ? "Engineer asked for another date" : "Site visit planned";
}
