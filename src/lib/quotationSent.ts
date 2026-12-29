import type { Quotation } from "@prisma/client";
import { prisma } from "./prisma";
import type { TenantContext } from "./auth";
import { hasClientPo } from "./clientPo";
import { findFollowUpRecord, openFollowUp } from "./followUps";

/** The client has the quotation, by email or handed over another way: next comes their PO. */
export async function markQuotationSent(ctx: TenantContext, quote: Pick<Quotation, "id" | "enquiryId" | "poStatus">) {
  await prisma.quotation.update({
    where: { id: quote.id },
    data: { clientStage: "SENT", sentAt: new Date(), poStatus: hasClientPo(quote) ? quote.poStatus : "AWAITING_PO" },
  });
  if (quote.enquiryId) await prisma.enquiry.updateMany({ where: { id: quote.enquiryId, companyId: ctx.companyId }, data: { status: "QUOTED" } });
  const followUp = await findFollowUpRecord(ctx.companyId, "QUOTATION", quote.id);
  if (followUp && !hasClientPo(quote)) await openFollowUp(ctx, followUp);
}
