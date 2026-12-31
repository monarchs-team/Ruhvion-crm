import { voiceLanguageName } from "@/lib/voice";
import { prisma } from "./prisma";
import { canAccessBranchRecord, type TenantContext } from "./auth";
import { num, round2 } from "./api";
import { byProject, paymentsInBranch } from "./branchScope";
import { amountToWords } from "./amountToWords";
import { billingStates, contractValue, MONEY_INCLUDE, projectCosts } from "./projectCosts";
import { budgetLeft, CATEGORY_LABELS, COST_CATEGORIES, isCategory, STAGE_LABELS, sumCategories } from "./projectMoney";
import { canPerform, canViewPrices, canViewSiteWork, getAllowedCrmPanels, type CrmPanelId } from "./permissions";
import { facts, printDate, textBlocks, type PrintBlock, type PrintDoc, type PrintType } from "./printDoc";
import { getOwnProjectScope } from "./projectScope";
import { isDay, SCHEDULE_STATUS_LABELS, type ScheduleStatus } from "./schedule";
import { formatDate, formatMoney } from "./utils";

const DAY = 86_400_000;
const EVIDENCE_PHOTO = /\.(jpe?g|png|webp)$/i;

type Content = Omit<PrintDoc, "company">;
type Refusal = { error: string; status: number };
export const isRefusal = (r: object): r is Refusal => "error" in r;

const missing = (what: string): Refusal => ({ error: `${what} not found`, status: 404 });
const denied = (ctx: TenantContext, what: string): Refusal => ({ error: `Your role (${ctx.role}) cannot open ${what}`, status: 403 });
/** Money without a project belongs to the whole company. */
const inBranch = (ctx: TenantContext, project: { branchId: string | null } | null | undefined) => !project || canAccessBranchRecord(ctx, project.branchId);
const wrongBranch: Refusal = { error: "Branch access denied", status: 403 };

const amount = (n: unknown) => formatMoney(num(n), "").trim();
const words = (value: string) => value.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
const fileName = (url: string) => decodeURIComponent(url).split(/[/=]/).pop()?.replace(/^\d+-[0-9a-f]{24}-/, "") || "";
const photosOf = (files: { name: string; url: string }[]) => files.filter((f) => f.url.startsWith("/api/v1/files") && (EVIDENCE_PHOTO.test(f.name) || EVIDENCE_PHOTO.test(fileName(f.url))));

/** One document for the print page and for email, after checking that this person may read it. */
export async function loadDocument(ctx: TenantContext, type: PrintType, id: string): Promise<PrintDoc | Refusal> {
  const content = await LOADERS[type](ctx, id);
  if (isRefusal(content)) return content;
  const c = await prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId } });
  return {
    ...content,
    company: {
      name: c.legalName || c.name, trn: c.trnNumber, address: c.address, contact: [c.phone || c.mobile, c.email].filter(Boolean).join(" · "),
      headerImageUrl: c.headerImageUrl, footerImageUrl: c.footerImageUrl,
    },
  };
}

const may = (ctx: TenantContext, module: Parameters<typeof canPerform>[1]) => ctx.isSystemAdmin || canPerform(ctx.role, module, "view");
const hasPanel = (ctx: TenantContext, ...panels: CrmPanelId[]) => may(ctx, "crm") && (ctx.isSystemAdmin || getAllowedCrmPanels(ctx.role, ctx.extraAccess).some((p) => panels.includes(p)));
const seesPrices = (ctx: TenantContext) => canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);

const LOADERS: Record<PrintType, (ctx: TenantContext, id: string) => Promise<Content | Refusal>> = {
  "site-report": siteReport,
  quotation,
  "purchase-order": purchaseOrder,
  invoice,
  receipt,
  expense,
  "daily-report": dailyReport,
  schedule,
  "project-profit": projectProfit,
  daybook,
};

async function siteReport(ctx: TenantContext, id: string): Promise<Content | Refusal> {
  const own = await getOwnProjectScope(ctx);
  if (!own && !hasPanel(ctx, "inspections", "report_creation")) return denied(ctx, "site reports");
  const i = await prisma.siteInspection.findFirst({ where: { id, companyId: ctx.companyId }, include: { enquiry: { include: { drawings: true } } } });
  if (!i) return missing("Site inspection");
  if (own) {
    // An engineer gets the report of the site they were assigned to, once it is handed over.
    const order = await prisma.workOrder.count({ where: { companyId: ctx.companyId, handedOverAt: { not: null }, quotation: { enquiryId: i.enquiryId }, AND: [own.workOrder] } });
    if (order === 0) return missing("Site inspection");
  } else if (!canAccessBranchRecord(ctx, i.branchId ?? i.enquiry.branchId)) return wrongBranch;
  const approved = i.status === "REPORT_VERIFIED";
  const photos = photosOf([...(i.externalReportUrl ? [{ name: i.externalReportName || "Report", url: i.externalReportUrl }] : []), ...i.enquiry.drawings.map((d) => ({ name: d.label, url: d.url }))]);
  return {
    title: "Site inspection report",
    number: i.enquiry.inquiryNo,
    date: formatDate(i.actualDate ?? i.scheduledAt),
    notice: approved ? undefined : "Not approved yet",
    blocks: [
      facts(
        ["Client", i.enquiry.companyName], ["Contact", [i.enquiry.pocName, i.enquiry.pocMobile].filter(Boolean).join(", ")], ["Site", i.enquiry.location],
        ["Inspector", i.inspectorName], ["Inspected on", printDate(i.actualDate ?? i.scheduledAt)],
        ["Approved by", approved ? [i.verifiedBy, printDate(i.verifiedAt)].filter(Boolean).join(", ") : null], ["Attached report", i.externalReportName],
      ),
      ...textBlocks(
        ["Scope of works", i.enquiry.scopeOfWorks], ["Findings", i.findings], ["Measurements", i.measurements], ["Site conditions", i.siteConditions], ["Requirements", i.requirements],
        ["Scope confirmed by the client", i.clientConfirmedScope], ["Notes from the site", i.voiceTranscriptEn || i.voiceNotesTranscript],
        [`Transcript, as spoken in ${voiceLanguageName(i.voiceNoteLang)}`, i.voiceTranscriptNative !== i.voiceTranscriptEn ? i.voiceTranscriptNative : null],
      ),
      ...(photos.length ? [{ kind: "photos" as const, heading: "Photos and drawings", photos }] : []),
    ],
    signatures: ["Inspected by", "Approved by"],
  };
}

interface Line { description: string; duration: string | null; unit: string; qty: unknown; unitPrice: unknown; totalAmount: unknown }

function priceTable(items: Line[], totals: [string, string][], currency: string): PrintBlock {
  const timed = items.some((l) => l.duration);
  return {
    kind: "table",
    columns: [{ label: "No." }, { label: "Description" }, ...(timed ? [{ label: "Duration" }] : []), { label: "Quantity", number: true }, { label: "Unit" }, { label: "Rate", number: true }, { label: `Amount (${currency})`, number: true }],
    rows: items.map((l, i) => [String(i + 1), l.description, ...(timed ? [l.duration || ""] : []), String(num(l.qty)), l.unit, amount(l.unitPrice), amount(l.totalAmount)]),
    totals,
  };
}

const taxTotals = (d: { subtotal: unknown; discount: unknown; taxRate: unknown; taxAmount: unknown; grandTotal: unknown }, currency: string): [string, string][] => [
  ["Subtotal", amount(d.subtotal)],
  ...(num(d.discount) > 0 ? ([["Discount", `-${amount(d.discount)}`]] as [string, string][]) : []),
  [`VAT ${num(d.taxRate)}%`, amount(d.taxAmount)],
  [`Total (${currency})`, amount(d.grandTotal)],
];

async function quotation(ctx: TenantContext, id: string): Promise<Content | Refusal> {
  if (!seesPrices(ctx) || !hasPanel(ctx, "quotations", "purchase_orders")) return denied(ctx, "quotations");
  const q = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId }, include: { lines: true, client: true, enquiry: true } });
  if (!q) return missing("Quotation");
  if (!canAccessBranchRecord(ctx, q.branchId)) return wrongBranch;
  let options: Line[] = [];
  try {
    const list: unknown = JSON.parse(q.optionalOfferLines || "[]");
    if (Array.isArray(list)) options = list.filter((o) => o?.description).map((o) => ({ description: String(o.description), duration: o.duration ? String(o.duration) : null, unit: String(o.unit || "LOT"), qty: num(o.qty) || 1, unitPrice: num(o.unitPrice), totalAmount: round2((num(o.qty) || 1) * num(o.unitPrice)) }));
  } catch {
    // Older quotations hold plain text here, which the terms already repeat.
  }
  return {
    title: "Quotation",
    number: q.revision > 1 ? `${q.quoteNo}, revision ${q.revision}` : q.quoteNo,
    date: formatDate(q.quoteDate),
    notice: q.approvalStatus === "APPROVED" ? undefined : "Draft, not approved",
    blocks: [
      facts(["To", q.companyName], ["Attention", q.enquiry?.pocName], ["Client TRN", q.client?.trnNumber], ["Subject", q.subject], ["Project", q.projectName], ["Site", q.enquiry?.location], ["Valid until", formatDate(new Date(q.quoteDate.getTime() + q.validityDays * DAY))]),
      priceTable(q.lines, taxTotals({ ...q, discount: q.discountAmount }, ctx.currency), ctx.currency),
      ...(ctx.currency === "AED" ? textBlocks(["Amount in words", amountToWords(num(q.grandTotal))]) : []),
      ...(options.length ? [{ ...priceTable(options, [], ctx.currency), heading: q.optionalOfferHeading || "Optional, not in the total" } as PrintBlock] : []),
      ...textBlocks(["Included", q.scopeIncludes], ["Not included", q.scopeExcludes], ["Delivery", q.deliveryAssumptions], ["Payment terms", q.paymentTerms], ["Terms and conditions", q.termsConditions], ["Remarks", q.remarks]),
    ],
    signatures: ["For the company", "Accepted by the client"],
  };
}

async function purchaseOrder(ctx: TenantContext, id: string): Promise<Content | Refusal> {
  if (!seesPrices(ctx) || !hasPanel(ctx, "purchase_orders")) return denied(ctx, "client POs");
  const q = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId }, include: { enquiry: true, workOrders: { select: { iwoNo: true } }, projects: { select: { projectCode: true, name: true } } } });
  if (!q || (q.poStatus !== "RECEIVED" && !q.clientPoNumber)) return missing("Client PO");
  if (!canAccessBranchRecord(ctx, q.branchId)) return wrongBranch;
  return {
    title: "Client PO record",
    number: q.clientPoNumber || q.quoteNo,
    date: formatDate(q.clientPoDate ?? q.confirmedAt ?? q.updatedAt),
    notice: q.poStatus === "RECEIVED" ? undefined : q.poStatus === "TO_VERIFY" ? "Not verified yet" : words(q.poStatus),
    blocks: [
      facts(
        ["Client", q.companyName], ["Client PO number", q.clientPoNumber], ["Client PO date", printDate(q.clientPoDate)], ["Quotation", q.quoteNo], ["Enquiry", q.enquiry?.inquiryNo],
        ["Work order", q.workOrders.map((w) => w.iwoNo).join(", ")], ["Project", q.projects.map((p) => `${p.projectCode}, ${p.name}`).join("; ")], ["Site", q.enquiry?.location],
        [`Value with VAT (${ctx.currency})`, amount(q.grandTotal)], ["Client's file", q.clientPoUrl ? fileName(q.clientPoUrl) : "None added"],
      ),
      ...textBlocks(["Payment terms", q.paymentTerms], ["Remarks", q.poRemarks]),
    ],
    signatures: ["Recorded by", "Checked by"],
  };
}

async function invoice(ctx: TenantContext, id: string): Promise<Content | Refusal> {
  if (!may(ctx, "finance")) return denied(ctx, "invoices");
  const [i, company] = await Promise.all([
    prisma.invoice.findFirst({ where: { id, companyId: ctx.companyId }, include: { lines: true, client: true, project: { select: { projectCode: true, name: true, branchId: true } } } }),
    prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: { trnNumber: true } }),
  ]);
  if (!i) return missing("Invoice");
  if (!inBranch(ctx, i.project)) return wrongBranch;
  const credit = i.invoiceType === "CREDIT_NOTE";
  const taxed = Boolean(company.trnNumber) && num(i.taxAmount) !== 0;
  const paid = num(i.paidAmount);
  return {
    title: credit ? (taxed ? "Tax credit note" : "Credit note") : taxed ? "Tax invoice" : "Invoice",
    number: i.invoiceNo,
    date: formatDate(i.invoiceDate),
    notice: i.status === "VOID" ? "Void" : i.status === "DRAFT" ? "Draft" : undefined,
    blocks: [
      facts(["Bill to", i.client.name], ["Address", i.client.address || i.client.location], ["Client TRN", i.client.trnNumber], ["Client PO", i.lpoNumber], ["Project", i.project && `${i.project.projectCode}, ${i.project.name}`], ["Due date", printDate(i.dueDate)]),
      priceTable(i.lines, [...taxTotals(i, ctx.currency), ...(paid > 0 && i.status !== "VOID" ? ([["Received", amount(paid)], ["Still to pay", amount(num(i.grandTotal) - paid)]] as [string, string][]) : [])], ctx.currency),
      ...(ctx.currency === "AED" ? textBlocks(["Amount in words", amountToWords(num(i.grandTotal))]) : []),
      ...textBlocks(["Notes", i.notes]),
    ],
    signatures: ["For the company"],
  };
}

async function receipt(ctx: TenantContext, id: string): Promise<Content | Refusal> {
  if (!may(ctx, "finance")) return denied(ctx, "receipts");
  const p = await prisma.payment.findFirst({ where: { id, companyId: ctx.companyId }, include: { client: true, vendor: true, invoice: { include: { project: { select: { projectCode: true, name: true, branchId: true } } } }, purchaseBill: { select: { billNo: true, vendorBillNo: true, project: { select: { branchId: true } } } } } });
  if (!p) return missing("Receipt");
  if (!inBranch(ctx, p.invoice?.project) || !inBranch(ctx, p.purchaseBill?.project)) return wrongBranch;
  const incoming = ["RECEIPT", "ADVANCE", "CREDIT_SETTLEMENT"].includes(p.paymentType);
  return {
    title: incoming ? "Receipt" : "Payment voucher",
    number: p.voucherNo,
    date: formatDate(p.paymentDate),
    notice: p.status === "REVERSED" ? "Reversed" : undefined,
    blocks: [
      facts(
        [incoming ? "Received from" : "Paid to", p.client?.name || p.vendor?.name], [`Amount (${ctx.currency})`, amount(p.amount)], ["Paid by", words(p.method)], ["Reference", p.reference],
        ["For invoice", p.invoice?.invoiceNo], ["For vendor bill", p.purchaseBill && [p.purchaseBill.billNo, p.purchaseBill.vendorBillNo].filter(Boolean).join(", ")], ["Project", p.invoice?.project && `${p.invoice.project.projectCode}, ${p.invoice.project.name}`],
        ["Invoice total", p.invoice && amount(p.invoice.grandTotal)], ["Still to pay on this invoice today", p.invoice && amount(num(p.invoice.grandTotal) - num(p.invoice.paidAmount))],
      ),
      ...(ctx.currency === "AED" ? textBlocks(["Amount in words", amountToWords(num(p.amount))]) : []),
      ...textBlocks(["Remarks", p.remarks]),
    ],
    signatures: incoming ? ["Received by"] : ["Paid by", "Received by"],
  };
}

async function expense(ctx: TenantContext, id: string): Promise<Content | Refusal> {
  if (!may(ctx, "finance")) return denied(ctx, "expenses");
  const e = await prisma.expense.findFirst({ where: { id, companyId: ctx.companyId }, include: { header: true, account: { select: { name: true } }, cheque: true, project: { select: { projectCode: true, name: true, branchId: true } } } });
  if (!e) return missing("Expense");
  if (!inBranch(ctx, e.project)) return wrongBranch;
  return {
    title: "Expense voucher",
    number: e.expenseNo,
    date: formatDate(e.expenseDate),
    blocks: [
      facts(
        ["Paid to", e.paidTo], ["Expense type", e.header.name], ["Project", e.project && `${e.project.projectCode}, ${e.project.name}`], ["Budget category", isCategory(e.category) ? CATEGORY_LABELS[e.category] : null],
        ["Paid from", e.cheque ? `Cheque ${e.cheque.chequeNo}, ${e.cheque.bankName}, dated ${formatDate(e.cheque.chequeDate)}, ${e.cheque.status.toLowerCase()}` : e.account?.name], ["Bill", e.billName],
        [`Amount without VAT (${ctx.currency})`, amount(e.baseAmount)], ["VAT", amount(e.taxAmount)], [`Total (${ctx.currency})`, amount(e.totalAmount)], ["Entered by", e.createdByName],
      ),
      ...textBlocks(["Particulars", e.particulars]),
    ],
    signatures: ["Prepared by", "Approved by", "Received by"],
  };
}

interface StoredFile { name: string; url: string; kind: string }

async function dailyReport(ctx: TenantContext, id: string): Promise<Content | Refusal> {
  if (!canViewSiteWork(ctx.role, ctx.isSystemAdmin)) return denied(ctx, "daily reports");
  const own = await getOwnProjectScope(ctx);
  const r = await prisma.dailyReport.findFirst({ where: { id, companyId: ctx.companyId, ...(own ? { project: own.project } : {}) }, include: { project: true } });
  if (!r) return missing("Daily report");
  if (!canAccessBranchRecord(ctx, r.project.branchId)) return wrongBranch;
  const people = await prisma.attendance.findMany({ where: { companyId: ctx.companyId, projectId: r.projectId, workDate: r.reportDate }, include: { employee: { select: { fullName: true, designation: true } } }, orderBy: { employee: { fullName: "asc" } } });
  const files = (r.files as unknown as StoredFile[]) ?? [];
  const photos = files.filter((f) => f.kind === "photo");
  const others = files.filter((f) => f.kind !== "photo");
  const present = people.filter((p) => p.status === "PRESENT" || p.status === "HALF_DAY").length;
  return {
    title: "Daily site report",
    number: r.project.projectCode,
    date: formatDate(r.reportDate),
    blocks: [
      facts(["Project", r.project.name], ["Client", r.project.clientName], ["Site", r.project.siteLocation], ["Reported by", r.submittedByName], ["People", people.length ? `${present} of ${people.length} present` : null]),
      ...textBlocks(["Work done", r.workDone], ["Problems", r.problems]),
      ...rows("Activities", [{ label: "Activity" }, { label: "Done", number: true }], (r.activities as unknown as { name: string; progressPct: number }[]).map((a) => [a.name, `${a.progressPct}%`])),
      ...rows("Attendance", [{ label: "Name" }, { label: "Job" }, { label: "Attendance" }, { label: "In" }, { label: "Out" }, { label: "Hours", number: true }, { label: "Overtime", number: true }],
        people.map((p) => [p.employee.fullName, p.employee.designation, words(p.status), p.timeIn || "", p.timeOut || "", num(p.hoursWorked) ? String(num(p.hoursWorked)) : "", num(p.overtimeHours) ? String(num(p.overtimeHours)) : ""])),
      ...(photos.length ? [{ kind: "photos" as const, heading: "Photos", photos }] : []),
      ...textBlocks(["Videos, voice notes and files, in the CRM", others.map((f) => f.name).join("\n")]),
    ],
    signatures: ["Project engineer", "Checked by"],
  };
}

const rows = (heading: string, columns: { label: string; number?: boolean }[], list: string[][]): PrintBlock[] => (list.length ? [{ kind: "table", heading, columns, rows: list }] : []);

async function schedule(ctx: TenantContext, id: string): Promise<Content | Refusal> {
  if (!may(ctx, "projects")) return denied(ctx, "schedules");
  const own = await getOwnProjectScope(ctx);
  const s = await prisma.projectSchedule.findFirst({ where: { id, companyId: ctx.companyId, ...(own ? { project: own.project } : {}) }, include: { items: { orderBy: [{ startDate: "asc" }, { activityCode: "asc" }] }, project: { include: { finishedActivities: true } } } });
  if (!s) return missing("Schedule");
  if (!canAccessBranchRecord(ctx, s.project.branchId)) return wrongBranch;
  const finished = new Map(s.project.finishedActivities.map((f) => [f.activityCode, formatDate(f.finishedOn)]));
  return {
    title: "Project schedule",
    number: `${s.project.projectCode}, S${s.version}`,
    date: formatDate(s.activeAt ?? s.approvedAt ?? s.createdAt),
    notice: s.status === "ACTIVE" ? undefined : SCHEDULE_STATUS_LABELS[s.status as ScheduleStatus],
    blocks: [
      facts(["Project", s.project.name], ["Client", s.project.clientName], ["Site", s.project.siteLocation], ["Prepared by", s.preparedByName], ["Approved by", [s.approvedByName, printDate(s.approvedAt)].filter(Boolean).join(", ")], ["Accepted by", [s.acceptedByName, printDate(s.activeAt)].filter(Boolean).join(", ")], ["Official document", s.documentName]),
      ...textBlocks(["Why the dates changed", s.reason]),
      ...rows("", [{ label: "Code" }, { label: "Phase" }, { label: "Activity" }, { label: "Start" }, { label: "Finish" }, { label: "Days", number: true }, { label: "Finished on" }],
        s.items.map((i) => [i.activityCode || "", i.phase, i.activityName, printDate(i.startDate) || "", printDate(i.finishDate) || "", String(i.durationDays), finished.get(i.activityCode || "") || ""])),
    ],
    signatures: ["Prepared by", "Approved by", "Accepted by"],
  };
}

async function projectProfit(ctx: TenantContext, id: string): Promise<Content | Refusal> {
  if (!may(ctx, "finance") || !seesPrices(ctx)) return denied(ctx, "project amounts");
  const p = await prisma.project.findFirst({ where: { id, companyId: ctx.companyId }, include: MONEY_INCLUDE });
  if (!p) return missing("Project");
  if (!canAccessBranchRecord(ctx, p.branchId)) return wrongBranch;
  const invoices = await prisma.invoice.findMany({ where: { companyId: ctx.companyId, projectId: p.id, status: { notIn: ["VOID", "DRAFT"] } } });
  const sum = (pick: (i: (typeof invoices)[number]) => number) => round2(invoices.reduce((total, i) => total + (i.invoiceType === "CREDIT_NOTE" ? -1 : 1) * pick(i), 0));
  const costs = projectCosts(p);
  const contract = contractValue(p);
  const actual = sumCategories(costs.actual);
  const planned = costs.planned ? sumCategories(costs.planned) : costs.total || null;
  const extra = sumCategories(costs.extra);
  const stages = billingStates(p);
  return {
    title: "Project profit and loss",
    number: p.projectCode,
    date: formatDate(new Date()),
    notice: p.status === "COMPLETED" ? undefined : "Project not completed",
    blocks: [
      facts(
        ["Project", p.name], ["Client", p.clientName], ["Quotation", p.quotation?.quoteNo], [`Contract (${ctx.currency})`, amount(contract)], ["Invoiced", amount(sum((i) => num(i.subtotal) - num(i.discount)))],
        ["Received, with VAT", amount(sum((i) => num(i.paidAmount)))], ["Client still owes, with VAT", amount(sum((i) => num(i.grandTotal) - num(i.paidAmount)))],
      ),
      {
        kind: "table", heading: "Costs, without VAT",
        columns: [{ label: "Cost" }, { label: "Estimated", number: true }, { label: "Extra approved", number: true }, { label: "Actual", number: true }, { label: "Left", number: true }],
        rows: [
          ...COST_CATEGORIES.map((c) => [CATEGORY_LABELS[c], costs.planned ? amount(costs.planned[c]) : "", amount(costs.extra[c]), amount(costs.actual[c]), costs.planned ? amount(budgetLeft(costs, c)) : ""]),
          ["Total", planned === null ? "" : amount(planned), amount(extra), amount(actual), planned === null ? "" : amount(planned + extra - actual)],
        ],
      },
      facts([`Planned profit (${ctx.currency})`, planned === null ? null : amount(contract - planned)], [p.status === "COMPLETED" ? `Actual profit (${ctx.currency})` : `Contract minus costs so far (${ctx.currency})`, amount(contract - actual)]),
      ...rows("Billing stages", [{ label: "Stage" }, { label: "Percent", number: true }, { label: "Invoice" }, { label: "Status" }], stages.map((s) => [s.label, `${num(s.percent)}%`, s.invoice && s.invoice.status !== "VOID" ? s.invoice.invoiceNo : "", STAGE_LABELS[s.state]])),
    ],
    signatures: ["Prepared by", "Approved by"],
  };
}

/** Everything that came in and went out on one day. Its id is the day itself. */
async function daybook(ctx: TenantContext, id: string): Promise<Content | Refusal> {
  if (!may(ctx, "finance")) return denied(ctx, "the day book");
  if (!isDay(id)) return { error: "Choose a date", status: 400 };
  const from = new Date(id);
  const range = { gte: from, lt: new Date(from.getTime() + DAY) };
  const [payments, expenses] = await Promise.all([
    prisma.payment.findMany({ where: { companyId: ctx.companyId, paymentDate: range, status: "POSTED", ...paymentsInBranch(ctx) }, include: { client: { select: { name: true } }, vendor: { select: { name: true } }, account: { select: { name: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.expense.findMany({ where: { companyId: ctx.companyId, expenseDate: range, ...byProject(ctx) }, include: { header: { select: { name: true } }, account: { select: { name: true } }, cheque: { select: { chequeNo: true, status: true } }, project: { select: { projectCode: true } } }, orderBy: { createdAt: "asc" } }),
  ]);
  const incoming = (p: { paymentType: string }) => ["RECEIPT", "ADVANCE", "CREDIT_SETTLEMENT"].includes(p.paymentType);
  const entries = [
    ...payments.map((p) => ({ no: p.voucherNo, what: `${words(p.paymentType)}, ${p.client?.name || p.vendor?.name || "no name"}`, account: p.account?.name || words(p.method), in: incoming(p) ? num(p.amount) : 0, out: incoming(p) ? 0 : num(p.amount) })),
    // A post-dated cheque is a cost today, but the money leaves on the day it clears.
    ...expenses.map((e) => ({ no: e.expenseNo, what: `${e.header.name}, ${e.paidTo}${e.project ? `, ${e.project.projectCode}` : ""}`, account: e.cheque ? `Cheque ${e.cheque.chequeNo}, ${e.cheque.status.toLowerCase()}` : e.account?.name || "Cash", in: 0, out: num(e.totalAmount) })),
  ];
  const total = (key: "in" | "out") => round2(entries.reduce((sum, e) => sum + e[key], 0));
  return {
    title: "Day book",
    number: "",
    date: id,
    blocks: entries.length
      ? [{
          kind: "table",
          columns: [{ label: "No." }, { label: "Entry" }, { label: "Account" }, { label: `In (${ctx.currency})`, number: true }, { label: `Out (${ctx.currency})`, number: true }],
          rows: [...entries.map((e) => [e.no, e.what, e.account, e.in ? amount(e.in) : "", e.out ? amount(e.out) : ""]), ["", "Total", "", amount(total("in")), amount(total("out"))]],
        }]
      : textBlocks(["Entries", "Nothing was entered for this day."]),
    signatures: ["Prepared by", "Checked by"],
  };
}
