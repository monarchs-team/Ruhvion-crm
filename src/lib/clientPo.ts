import type { Prisma } from "@prisma/client";

/*
 * poStatus of a quotation: NONE, AWAITING_PO (sent to the client), TO_VERIFY (the PO is recorded and waits for the
 * Manager), RECEIVED (verified, so the work order can start), REVISED (back to Estimation) or NOT_SELECTED (the job goes
 * on with the PO of another quotation).
 */

type PoState = { poStatus: string; clientStage: string; clientPoNumber: string | null };

/** The client's PO is recorded and verified. Older quotations were confirmed without a PO status. */
export function isPoReceived(q: PoState): boolean {
  return q.poStatus === "RECEIVED" || (q.poStatus === "NONE" && q.clientStage === "CONFIRMED" && Boolean(q.clientPoNumber));
}

export const PO_RECEIVED_WHERE: Prisma.QuotationWhereInput = {
  OR: [
    { poStatus: "RECEIVED" },
    { poStatus: "NONE", clientStage: "CONFIRMED", clientPoNumber: { not: null }, NOT: { clientPoNumber: "" } },
  ],
};

/** The client's PO is in the CRM, verified or not, so nobody has to ask the client for it. */
export const hasClientPo = (q: { poStatus: string }) => q.poStatus === "RECEIVED" || q.poStatus === "TO_VERIFY";

type NamedQuote = { id: string; estimationId?: string | null; subject?: string | null };

/** The one quotation for the client. An approved estimation names it "… — Overall Quotation" and the others "… — supplier". */
export const isOverallQuote = (q: { subject?: string | null }) => /\boverall\b/i.test((q.subject ?? "").split(" — ").pop() ?? "");

/** A supplier's part of an overall quotation. It is only printed: the client gets, and orders, the overall one. */
export function isSupplierCopy(q: NamedQuote, others: NamedQuote[]): boolean {
  return Boolean(q.estimationId) && !isOverallQuote(q) && others.some((o) => o.id !== q.id && o.estimationId === q.estimationId && isOverallQuote(o));
}

/** The overall quotation keeps its name when its subject is edited, because the rules above go by it. */
export function keepOverallName(saved: string | null, next: string | null): string | null {
  if (!isOverallQuote({ subject: saved }) || isOverallQuote({ subject: next })) return next;
  return next ? `${next} — Overall Quotation` : "Overall Quotation";
}

/** The quotations of one job: every quotation of the same enquiry, or without one, of the same estimation. */
export function jobKey(q: { id: string; enquiryId: string | null; estimationId: string | null }): string {
  return q.enquiryId ?? q.estimationId ?? q.id;
}

export function sameJobWhere(q: { id: string; enquiryId: string | null; estimationId: string | null }): Prisma.QuotationWhereInput {
  const job = q.enquiryId ? { enquiryId: q.enquiryId } : q.estimationId ? { enquiryId: null, estimationId: q.estimationId } : null;
  return job ? { ...job, id: { not: q.id } } : { id: "" };
}

/** True when a request holds another PO number, date or file than the record. A field that is left out is not a change. */
export function poDetailsChanged(
  saved: { clientPoNumber: string | null; clientPoDate: Date | null; clientPoUrl: string | null },
  sent: { clientPoNumber?: unknown; clientPoDate?: unknown; clientPoUrl?: unknown },
): boolean {
  const differs = (next: unknown, now: string) => next !== undefined && next !== null && String(next).trim() !== now;
  return (
    differs(sent.clientPoNumber, saved.clientPoNumber?.trim() ?? "") ||
    differs(sent.clientPoUrl, saved.clientPoUrl ?? "") ||
    differs(typeof sent.clientPoDate === "string" ? sent.clientPoDate.slice(0, 10) : undefined, saved.clientPoDate?.toISOString().slice(0, 10) ?? "")
  );
}
