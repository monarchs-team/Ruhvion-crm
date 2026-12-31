import { supplierCopyProblem } from "./jobPo";
import { prisma } from "./prisma";
import type { Prisma } from "@prisma/client";
import type { TenantContext } from "./auth";
import { num } from "./api";
import { byProject, paymentsInBranch } from "./branchScope";
import { canPerform } from "./permissions";
import type { EmailType } from "./printDoc";
import { formatDate, formatMoney } from "./utils";

export interface EmailDraft { branchId: string | null; reference: string; to: string; subject: string; message: string; /** Why it can't go out yet. */ problem: string | null }

/** Sending to a client changes the client's record, so reading the document is not enough. */
export const canEmail = (ctx: TenantContext, type: EmailType) => ctx.isSystemAdmin || canPerform(ctx.role, type === "quotation" ? "crm" : "finance", "edit");

/** Emails of other branches stay hidden, like the records they are about. */
export const visibleEmails = (ctx: TenantContext): Prisma.EmailMessageWhereInput => ({
  companyId: ctx.companyId,
  ...(ctx.allBranchesAccess ? {} : { OR: [{ branchId: null }, { branchId: { in: ctx.allowedBranchIds } }] }),
});

/** The suggested email for a document. The person changes it before it goes out. */
export async function draftEmail(ctx: TenantContext, type: EmailType, id: string): Promise<EmailDraft | null> {
  const { companyId, companyName: from } = ctx;
  const money = (n: unknown) => formatMoney(num(n), ctx.currency);
  const write = (name: string | null | undefined, ...paragraphs: string[]) => [`Dear ${name?.trim() || "Sir or Madam"},`, ...paragraphs, `Kind regards,\n${ctx.userName}\n${from}`].join("\n\n");

  if (type === "quotation") {
    const q = await prisma.quotation.findFirst({ where: { id, companyId }, include: { enquiry: true, client: true } });
    if (!q) return null;
    return {
      branchId: q.branchId,
      reference: q.quoteNo,
      to: q.enquiry?.pocEmail || q.client?.email || "",
      subject: `Quotation ${q.quoteNo}: ${q.projectName || q.subject || q.companyName}`,
      message: write(q.enquiry?.pocName, `Thank you for your enquiry. Please find our quotation ${q.quoteNo} below.`, `It is valid for ${q.validityDays} days. To go ahead, please reply with your purchase order.`),
      problem: (await supplierCopyProblem(q)) ?? (q.approvalStatus === "APPROVED" ? null : "The Manager has to approve this quotation before it is sent"),
    };
  }

  if (type === "invoice") {
    const i = await prisma.invoice.findFirst({ where: { id, companyId, ...byProject(ctx) }, include: { client: true, project: { select: { branchId: true } } } });
    if (!i) return null;
    const open = num(i.grandTotal) - num(i.paidAmount);
    const credit = i.invoiceType === "CREDIT_NOTE";
    const overdue = !credit && open > 0.01 && Boolean(i.dueDate) && i.dueDate!.getTime() + 86_400_000 <= Date.now();
    const name = credit ? "credit note" : "invoice";
    return {
      branchId: i.project?.branchId ?? null,
      reference: i.invoiceNo,
      to: i.client.email || "",
      subject: overdue ? `Payment reminder: invoice ${i.invoiceNo}` : `${credit ? "Credit note" : "Invoice"} ${i.invoiceNo} from ${from}`,
      message: overdue
        ? write(i.client.concernPerson, `Invoice ${i.invoiceNo} was due on ${formatDate(i.dueDate)}, and ${money(open)} is still open.`, "Please arrange the payment, or let us know if you have already paid.")
        : write(i.client.concernPerson, `Please find our ${name} ${i.invoiceNo} for ${money(i.grandTotal)} below.`, ...(credit || open <= 0.01 ? [] : [`${num(i.paidAmount) > 0 ? `${money(open)} is still open. ` : ""}${i.dueDate ? `Payment is due by ${formatDate(i.dueDate)}.` : ""}`.trim()].filter(Boolean))),
      problem: ["VOID", "DRAFT"].includes(i.status) ? `This ${name} is ${i.status.toLowerCase()}, so it can't be sent` : null,
    };
  }

  const p = await prisma.payment.findFirst({ where: { id, companyId, ...paymentsInBranch(ctx) }, include: { client: true, invoice: { select: { invoiceNo: true, project: { select: { branchId: true } } } } } });
  if (!p) return null;
  return {
    branchId: p.invoice?.project?.branchId ?? null,
    reference: p.voucherNo,
    to: p.client?.email || "",
    subject: `Receipt ${p.voucherNo} from ${from}`,
    message: write(p.client?.concernPerson, `Thank you. We received ${money(p.amount)}${p.invoice ? ` for invoice ${p.invoice.invoiceNo}` : ""}. The receipt is below.`),
    problem: !p.client || !["RECEIPT", "ADVANCE"].includes(p.paymentType) ? "Only receipts for money from a client can be sent" : p.status === "REVERSED" ? "This receipt was reversed, so it can't be sent" : null,
  };
}
