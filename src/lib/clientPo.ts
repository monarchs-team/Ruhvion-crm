import type { Prisma } from "@prisma/client";

/*
 * poStatus of a quotation: NONE, AWAITING_PO (sent to the client), TO_VERIFY (the PO is recorded and waits for the
 * Manager), RECEIVED (verified, so the work order can start) or REVISED (back to Estimation).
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
