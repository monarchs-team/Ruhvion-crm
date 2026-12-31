import { prisma } from "@/lib/prisma";
import { getBranchFilter, type TenantContext } from "@/lib/auth";
import { num } from "@/lib/api";
import { CATEGORY_LABELS, isCategory } from "@/lib/projectMoney";
import {
  canApproveBudget, canApproveEstimationStage, canApprovePayroll, canApproveQuotation, canApproveSchedule, canPerform, canPrepareSchedule, canViewPrices, canViewSalaries, needsApprovalReason,
} from "@/lib/permissions";

export type ApprovalKind = "SITE_REPORT" | "ESTIMATION" | "QUOTATION" | "CLIENT_PO" | "SCHEDULE" | "SUPPLY_PO" | "MANPOWER" | "BUDGET" | "LEAVE" | "PAYROLL";

/** A request to an existing endpoint, so a decision made here follows the same rules as one made on its own page. */
interface Decision {
  url: string;
  body: Record<string, unknown>;
  /** The field that carries the written reason, where the endpoint keeps one. */
  reasonField?: string;
}

export interface ApprovalItem {
  key: string;
  /** For a decision on a project, so that it shows the project's job number. */
  projectId?: string | null;
  kind: ApprovalKind;
  ref: string;
  title: string;
  detail: string;
  amount: number | null;
  waitingSince: Date;
  /** The page and record to open, inside the company's workspace. */
  path: string;
  file: { name: string; url: string } | null;
  needsReason: boolean;
  approve: Decision;
  sendBack: Decision | null;
}

const CRM = "/api/v1/crm";
const SETUP = "/api/v1/projects/setup";
const SITE_WORK = "/api/v1/site-work";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const day = (d: Date) => d.toISOString().slice(0, 10);

/** The price is below the commercial floor, which only the GM may accept. */
export const isBelowFloor = (est: { proposedQuoteValue: unknown; commercialFloor: unknown }) =>
  num(est.proposedQuoteValue) > 0 && num(est.proposedQuoteValue) < num(est.commercialFloor);

/** Everything that waits for this person's decision, oldest first. */
export async function listApprovals(ctx: TenantContext): Promise<ApprovalItem[]> {
  const { companyId, role, isSystemAdmin } = ctx;
  const branch = getBranchFilter(ctx);
  if ("error" in branch) return [];
  const may = (module: "crm" | "procurement" | "workforce") => isSystemAdmin || canPerform(role, module, "approve");
  const prices = canViewPrices(role, isSystemAdmin, ctx.extraAccess);
  const asManager = canApproveEstimationStage(role, "MANAGER", isSystemAdmin);
  const asGm = canApproveEstimationStage(role, "GENERAL_MANAGER", isSystemAdmin);
  const needsReason = needsApprovalReason(role, isSystemAdmin);
  const none = Promise.resolve([] as never[]);

  const [reports, estimations, quotations, clientPos, schedules, orders, manpower, budgets, leaves, payrolls] = await Promise.all([
    may("crm")
      ? prisma.siteInspection.findMany({
          where: { companyId, ...branch.where, status: { in: ["COMPLETED", "REPORT_CREATED", "VERIFIED"] }, externalReportName: { not: null } },
          include: { enquiry: { select: { inquiryNo: true, companyName: true } } },
        })
      : none,
    may("crm") && prices && (asManager || asGm)
      ? prisma.estimation.findMany({
          // Without a supplier quote the CRM does not offer an estimation for approval yet.
          where: { companyId, ...branch.where, status: { in: ["COMPLETED", "SUBMITTED", "MANAGER_APPROVED"] }, vendorQuotes: { some: {} } },
        })
      : none,
    may("crm") && prices && canApproveQuotation(role, isSystemAdmin)
      ? prisma.quotation.findMany({
          where: {
            companyId,
            ...branch.where,
            approvalStatus: { in: ["DRAFT", "PENDING"] },
            clientStage: { in: ["OPEN", "SENT"] },
            poStatus: { not: "NOT_SELECTED" },
            // While its estimation is being revised, a quotation still shows the old price.
            OR: [{ estimationId: null }, { estimation: { status: "APPROVED" } }],
          },
          include: { estimation: { select: { commercialFloor: true } } },
        })
      : none,
    may("crm") && prices && canApproveQuotation(role, isSystemAdmin)
      ? prisma.quotation.findMany({ where: { companyId, ...branch.where, poStatus: "TO_VERIFY" } })
      : none,
    canApproveSchedule(role, isSystemAdmin) || canPrepareSchedule(role, isSystemAdmin)
      ? prisma.projectSchedule.findMany({
          where: {
            companyId,
            status: { in: [...(canPrepareSchedule(role, isSystemAdmin) ? ["PENDING_REVIEW"] : []), ...(canApproveSchedule(role, isSystemAdmin) ? ["PENDING_APPROVAL"] : [])] },
            project: { ...branch.where, status: { notIn: ["COMPLETED", "CANCELLED"] } },
          },
          include: { project: { select: { projectCode: true, name: true } }, items: { select: { startDate: true, finishDate: true } } },
        })
      : none,
    may("procurement")
      ? prisma.purchaseOrder.findMany({
          where: { companyId, status: "DRAFT" },
          include: { vendor: { select: { name: true } }, project: { select: { projectCode: true } } },
        })
      : none,
    may("workforce")
      ? prisma.manpowerRequest.findMany({
          where: { companyId, status: "PENDING", project: { ...branch.where, status: { notIn: ["COMPLETED", "CANCELLED"] } } },
          include: { project: { select: { id: true, projectCode: true, name: true } }, people: { include: { employee: { select: { fullName: true } } } } },
        })
      : none,
    prices && canApproveBudget(role, isSystemAdmin)
      ? prisma.budgetRequest.findMany({
          where: { companyId, status: "PENDING", project: { ...branch.where, status: { not: "CANCELLED" } } },
          include: { project: { select: { projectCode: true, name: true } } },
        })
      : none,
    may("workforce")
      ? prisma.leaveRequest.findMany({ where: { companyId, status: "PENDING" }, include: { employee: { select: { fullName: true } } } })
      : none,
    canApprovePayroll(role, isSystemAdmin) && canViewSalaries(role, isSystemAdmin)
      ? prisma.payrollRun.findMany({ where: { companyId, status: "DRAFT" }, include: { lines: { select: { id: true } } } })
      : none,
  ]);

  const items: ApprovalItem[] = [];

  for (const r of reports) {
    items.push({
      key: `report:${r.id}`,
      kind: "SITE_REPORT",
      ref: r.enquiry.inquiryNo,
      title: r.enquiry.companyName,
      detail: `Report by ${r.reportCreatedBy || r.inspectorName}. The BOR starts after this.`,
      amount: null,
      waitingSince: r.reportCreatedAt || r.updatedAt,
      path: `/crm#inspection/${r.id}`,
      file: r.externalReportUrl ? { name: r.externalReportName!, url: r.externalReportUrl } : null,
      needsReason,
      approve: { url: CRM, body: { entity: "inspection_update", id: r.id, status: "REPORT_VERIFIED" }, reasonField: "comments" },
      sendBack: { url: CRM, body: { entity: "inspection_update", id: r.id, status: "REWORK_REQUIRED" }, reasonField: "notes" },
    });
  }

  for (const e of estimations) {
    const belowFloor = isBelowFloor(e);
    const final = (asManager && asGm) || (asGm && (e.status === "MANAGER_APPROVED" || belowFloor));
    if (!final && !(asManager && e.status !== "MANAGER_APPROVED" && !belowFloor)) continue;
    items.push({
      key: `estimation:${e.id}`,
      kind: "ESTIMATION",
      ref: e.estNo,
      title: e.companyName,
      detail: [
        e.scopeSummary,
        e.status === "MANAGER_APPROVED" ? `Approved by ${e.managerApprovedBy}, waiting for the final approval` : null,
        belowFloor ? "The price is below the commercial floor" : null,
      ].filter(Boolean).join(". "),
      amount: num(e.proposedQuoteValue) || num(e.grandTotal),
      waitingSince: e.updatedAt,
      path: `/crm#estimation/${e.id}`,
      file: null,
      needsReason,
      approve: {
        url: CRM,
        body: final ? { entity: "estimation", id: e.id, action: "FINALIZE" } : { entity: "estimation_approve", id: e.id, stage: "MANAGER" },
        reasonField: "comments",
      },
      sendBack: { url: CRM, body: { entity: "estimation_reject", id: e.id, stage: asManager && e.status !== "MANAGER_APPROVED" ? "MANAGER" : "GENERAL_MANAGER" }, reasonField: "rejectionReason" },
    });
  }

  for (const q of quotations) {
    items.push({
      key: `quotation:${q.id}`,
      kind: "QUOTATION",
      ref: q.quoteNo,
      title: q.companyName,
      detail: [
        q.subject || q.projectName,
        num(q.subtotal) - num(q.discountAmount) < num(q.estimation?.commercialFloor) ? "The price is below the commercial floor of its estimation" : null,
      ].filter(Boolean).join(". "),
      amount: num(q.grandTotal),
      waitingSince: q.updatedAt,
      path: `/crm#quotation/${q.id}`,
      file: null,
      needsReason,
      approve: { url: CRM, body: { entity: "quotation_status", id: q.id, approvalStatus: "APPROVED" }, reasonField: "comments" },
      sendBack: { url: CRM, body: { entity: "quotation_status", id: q.id, approvalStatus: "REJECTED" }, reasonField: "comments" },
    });
  }

  for (const q of clientPos) {
    // The details go along, so a PO that is changed meanwhile is not verified unseen.
    const shown = { entity: "po_verify", id: q.id, clientPoNumber: q.clientPoNumber ?? "", clientPoDate: q.clientPoDate ? day(q.clientPoDate) : "", clientPoUrl: q.clientPoUrl ?? "" };
    items.push({
      key: `client-po:${q.id}:${q.updatedAt.getTime()}`,
      kind: "CLIENT_PO",
      ref: q.clientPoNumber || q.quoteNo,
      title: q.companyName,
      detail: [`For quotation ${q.quoteNo}`, q.clientPoUrl ? null : "No file was added", q.poRemarks, "The work order starts after this"].filter(Boolean).join(". "),
      amount: num(q.grandTotal),
      waitingSince: q.updatedAt,
      path: `/crm#client-po/${q.id}`,
      file: q.clientPoUrl ? { name: "Client's PO", url: q.clientPoUrl } : null,
      needsReason,
      approve: { url: CRM, body: { ...shown, decision: "APPROVE" }, reasonField: "comments" },
      sendBack: { url: CRM, body: { ...shown, decision: "SEND_BACK" }, reasonField: "comments" },
    });
  }

  for (const s of schedules) {
    const time = (d: Date | null) => d?.getTime() ?? 0;
    const starts = new Date(Math.min(...s.items.map((i) => time(i.startDate))));
    const ends = new Date(Math.max(...s.items.map((i) => time(i.finishDate))));
    items.push({
      key: `schedule:${s.id}:${s.status}`,
      projectId: s.projectId,
      kind: "SCHEDULE",
      ref: `${s.project.projectCode} S${s.version}`,
      title: s.project.name,
      detail: [
        `${s.items.length} ${s.items.length === 1 ? "activity" : "activities"}, ${day(starts)} to ${day(ends)}`,
        s.reason ? `New dates asked by ${s.preparedByName}: ${s.reason}` : `Prepared by ${s.preparedByName}`,
      ].join(". "),
      amount: null,
      waitingSince: s.submittedAt || s.updatedAt,
      path: `/projects#schedule/${s.projectId}`,
      file: s.documentUrl ? { name: s.documentName || "Schedule document", url: s.documentUrl } : null,
      needsReason: needsReason && s.status === "PENDING_APPROVAL",
      approve: { url: SETUP, body: { action: "decide", scheduleId: s.id, status: s.status, decision: "APPROVE" }, reasonField: "comments" },
      sendBack: { url: SETUP, body: { action: "decide", scheduleId: s.id, status: s.status, decision: "SEND_BACK" }, reasonField: "comments" },
    });
  }

  for (const p of orders) {
    items.push({
      key: `po:${p.id}`,
      projectId: p.projectId,
      kind: "SUPPLY_PO",
      ref: p.poNo,
      title: p.vendor.name,
      detail: [p.project?.projectCode, p.notes].filter(Boolean).join(". "),
      amount: num(p.grandTotal),
      waitingSince: p.createdAt,
      path: "/procurement#pos",
      file: null,
      needsReason: false,
      approve: { url: "/api/v1/procurement", body: { entity: "po_status", id: p.id, status: "APPROVED" } },
      sendBack: { url: "/api/v1/procurement", body: { entity: "po_status", id: p.id, status: "REJECTED" } },
    });
  }

  for (const m of manpower) {
    const first = new Date(Math.min(...m.people.map((p) => p.startDate.getTime())));
    const last = new Date(Math.max(...m.people.map((p) => p.finishDate.getTime())));
    items.push({
      key: `manpower:${m.id}:${m.requestedAt.getTime()}`,
      projectId: m.projectId,
      kind: "MANPOWER",
      ref: `${m.project.projectCode}, ${m.people.length} ${m.people.length === 1 ? "person" : "people"}`,
      title: m.project.name,
      detail: [`${day(first)} to ${day(last)}`, m.people.map((p) => p.employee.fullName).join(", "), m.note].filter(Boolean).join(". "),
      amount: null,
      waitingSince: m.requestedAt,
      path: `/workforce#manpower/${m.project.id}`,
      file: null,
      needsReason: false,
      approve: { url: SITE_WORK, body: { action: "decide_people", requestId: m.id, decision: "CONFIRM" } },
      sendBack: { url: SITE_WORK, body: { action: "decide_people", requestId: m.id, decision: "SEND_BACK" }, reasonField: "comments" },
    });
  }

  for (const b of budgets) {
    const decide = { action: "decide_budget", projectId: b.projectId, requestId: b.id };
    items.push({
      key: `budget:${b.id}`,
      projectId: b.projectId,
      kind: "BUDGET",
      ref: `${b.project.projectCode}, ${isCategory(b.category) ? CATEGORY_LABELS[b.category].toLowerCase() : b.category}`,
      title: b.project.name,
      detail: `Asked by ${b.requestedByName}: ${b.reason}`,
      amount: num(b.amount),
      waitingSince: b.requestedAt,
      path: `/finance#pnl/${b.projectId}`,
      file: null,
      needsReason,
      approve: { url: "/api/v1/finance/projects", body: { ...decide, decision: "APPROVE" }, reasonField: "comments" },
      sendBack: { url: "/api/v1/finance/projects", body: { ...decide, decision: "REJECT" }, reasonField: "comments" },
    });
  }

  for (const l of leaves) {
    items.push({
      key: `leave:${l.id}`,
      kind: "LEAVE",
      ref: `${l.days} ${Number(l.days) === 1 ? "day" : "days"}`,
      title: l.employee.fullName,
      detail: [`${l.leaveType.replace(/_/g, " ").toLowerCase()} leave, ${day(l.startDate)} to ${day(l.endDate)}`, l.reason].filter(Boolean).join(". "),
      amount: null,
      waitingSince: l.createdAt,
      path: "/workforce#leaves",
      file: null,
      needsReason: false,
      approve: { url: "/api/v1/workforce", body: { entity: "leave_status", id: l.id, status: "APPROVED" } },
      sendBack: { url: "/api/v1/workforce", body: { entity: "leave_status", id: l.id, status: "REJECTED" } },
    });
  }

  for (const p of payrolls) {
    items.push({
      key: `payroll:${p.id}`,
      kind: "PAYROLL",
      ref: `${MONTHS[p.month - 1] ?? p.month} ${p.year}`,
      title: "Payroll run",
      detail: `${p.lines.length} employees`,
      amount: num(p.totalNet),
      waitingSince: p.createdAt,
      path: "/workforce#payroll",
      file: null,
      needsReason: false,
      approve: { url: "/api/v1/workforce", body: { entity: "payroll_status", id: p.id, status: "APPROVED" } },
      sendBack: null,
    });
  }

  return items.sort((a, b) => a.waitingSince.getTime() - b.waitingSince.getTime());
}
