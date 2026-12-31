import { dateSteps, dateWaitsFor } from "./visitDate";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getBranchFilter, type TenantContext } from "@/lib/auth";
import { num } from "@/lib/api";
import { visibleEmails } from "@/lib/clientEmail";
import { splitTranscript } from "./voice";
import { byProject, chequesInBranch } from "./branchScope";
import { getOwnProjectScope } from "@/lib/projectScope";
import { canViewCosts, canPerform, canPrepareSchedule, canViewPrices, getAllowedCrmPanels, needsApprovalReason } from "@/lib/permissions";
import { setupStep } from "@/lib/schedule";
import { billingStates, MONEY_INCLUDE, projectAdvanceProblem, projectCosts, type MoneyProject } from "@/lib/projectCosts";
import { CATEGORY_LABELS, COST_CATEGORIES, isCategory, sumCategories } from "@/lib/projectMoney";

export type AlertGroup = "MINE" | "TEAM" | "PROJECTS" | "DECISIONS" | "MONEY" | "DOCUMENTS";
export type AlertTone = "red" | "amber" | "info";

export interface AlertItem {
  /** Changes when the situation does, so a follow-up that was read while open is unread again once overdue. */
  key: string;
  group: AlertGroup;
  tone: AlertTone;
  title: string;
  detail: string;
  date: Date;
  path: string;
}

const DAY = 86_400_000;
const NEWS_DAYS = 14;
const DUE_SOON_DAYS = 2;
const CHEQUE_NOTICE_DAYS = 7;
const DOCUMENT_NOTICE_DAYS = 30;
const BUDGET_WARNING = 0.9;
const REPORT_NEWS_DAYS = 3;

/** Whole days from today until a date. Due dates are stored as UTC days. */
export function daysUntil(date: Date, now = new Date()): number {
  const day = (d: Date) => Math.floor(d.getTime() / DAY);
  return day(date) - day(now);
}

export function dueText(days: number): string {
  if (days < 0) return `${-days} ${days === -1 ? "day" : "days"} overdue`;
  if (days === 0) return "Due today";
  return days === 1 ? "Due tomorrow" : `Due in ${days} days`;
}

const dueTone = (days: number): AlertTone => (days < 0 ? "red" : days <= DUE_SOON_DAYS ? "amber" : "info");
const dueState = (days: number) => (days < 0 ? "overdue" : days <= DUE_SOON_DAYS ? "due" : "assigned");

const sameName = (a: string | null | undefined, names: string[]) => Boolean(a) && names.some((n) => n.trim().toLowerCase() === a!.trim().toLowerCase());

/**
 * What this person should know now, worked out from the records themselves. Nothing has to be sent or cleaned up:
 * an alert goes away when its cause does.
 */
export async function listAlerts(ctx: TenantContext): Promise<AlertItem[]> {
  const { companyId, role, userId } = ctx;
  const branch = getBranchFilter(ctx);
  if ("error" in branch) return [];
  const may = (module: Parameters<typeof canPerform>[1], action: Parameters<typeof canPerform>[2]) => ctx.isSystemAdmin || canPerform(role, module, action);

  const own = await getOwnProjectScope(ctx);
  const employee = ctx.extraAccess.linkedEmployeeId
    ? await prisma.employee.findFirst({ where: { id: ctx.extraAccess.linkedEmployeeId, companyId }, select: { id: true, fullName: true } })
    : null;
  const names = [...new Set([ctx.userName, ...(employee ? [employee.fullName] : [])])];
  const isMe = names.map((n) => ({ equals: n, mode: "insensitive" as const }));

  const leads = may("crm", "approve");
  const runsProjects = may("projects", "approve");
  const money = may("finance", "edit");
  const prepares = canPrepareSchedule(role, ctx.isSystemAdmin);
  const hr = may("workforce", "approve");
  const showCosts = canViewCosts(role, ctx.isSystemAdmin, ctx.extraAccess);
  const none = Promise.resolve([] as never[]);
  const now = new Date();
  const dueBy = (days: number) => new Date(now.getTime() + days * DAY);
  const news = new Date(now.getTime() - NEWS_DAYS * DAY);

  // A follow-up has no branch of its own, so it takes the branch of its record.
  const branchOfFollowUp: Prisma.ActivityWhereInput = ctx.allBranchesAccess
    ? {}
    : { OR: [{ lead: branch.where }, { enquiry: branch.where }, { quotation: branch.where }] };
  const activeProject: Prisma.ProjectWhereInput = { companyId, status: { in: ["OPEN", "IN_PROGRESS", "ON_HOLD"] } };

  const [followUps, inspections, visits, tasks, projects, enquiries, handovers, decisions, siteReports, closed, invoices, cheques, employees, vehicles, emails] = await Promise.all([
    may("crm", "view")
      ? prisma.activity.findMany({
          where: {
            companyId,
            status: "OPEN",
            OR: [{ assignedUserId: userId }, ...(leads ? [{ AND: [branchOfFollowUp, { dueDate: { lt: now } }] }] : [])],
          },
          include: { lead: { select: { leadNo: true } } },
        })
      : none,
    may("crm", "view")
      ? prisma.siteInspection.findMany({
          where: {
            companyId,
            status: { in: ["SCHEDULED", "ACCEPTED", "IN_PROGRESS", "REWORK_REQUIRED"] },
            OR: [{ inspectorUserId: userId }, ...isMe.map((inspectorName) => ({ inspectorName })), ...(leads ? [{ ...branch.where, OR: [{ scheduledAt: { lt: now } }, { status: "SCHEDULED", dateWith: "OFFICE" }] }] : [])],
          },
          include: { enquiry: { select: { inquiryNo: true, companyName: true } } },
        })
      : none,
    may("projects", "view")
      ? prisma.siteVisit.findMany({
          where: {
            companyId,
            status: { in: ["SCHEDULED", "SUBMITTED"] },
            OR: [
              ...isMe.map((visitorName) => ({ visitorName })),
              ...(employee ? [{ workOrder: { projectEngineerId: employee.id } }] : []),
              ...(runsProjects ? [{ ...branch.where, OR: [{ scheduledAt: { lt: now } }, { status: "SUBMITTED" }, { dateWith: "OFFICE" }] }] : []),
            ],
          },
          include: { workOrder: { select: { iwoNo: true, clientName: true, projectEngineerId: true } } },
        })
      : none,
    // Everyone who can change something may get a task, whatever panels they have.
    role !== "VIEWER" || ctx.isSystemAdmin
      ? prisma.task.findMany({
          where: {
            companyId,
            status: { not: "DONE" },
            OR: [
              { assignedUserId: userId },
              ...isMe.map((assignedTo) => ({ assignedUserId: null, assignedTo })),
              ...(runsProjects ? [{ dueDate: { lt: now }, ...(ctx.allBranchesAccess ? {} : { project: branch.where }) }] : []),
            ],
          },
          include: { project: { select: { projectCode: true } } },
        })
      : none,
    may("projects", "view") && (own || employee || runsProjects || money)
      ? prisma.project.findMany({
          where: {
            ...activeProject,
            OR: [
              ...(own ? [own.project] : []),
              ...(employee ? [{ projectEngineerId: employee.id }, { siteEngineerId: employee.id }, { technicalEngineerId: employee.id }] : []),
              // An empty filter inside OR matches nothing, so "every branch" is written out.
              ...(runsProjects || money ? [ctx.allBranchesAccess ? { companyId } : branch.where] : []),
            ],
          },
          include: {
            ...MONEY_INCLUDE,
            schedules: { include: { items: true } },
            finishedActivities: true, // with the days, for the alerts about site work
            manpowerRequests: true,
            dailyReports: { orderBy: { reportDate: "desc" }, take: 1, select: { reportDate: true } },
          },
        })
      : none,
    leads
      ? prisma.enquiry.findMany({
          where: {
            companyId,
            ...branch.where,
            deadlineDate: { lt: dueBy(DUE_SOON_DAYS + 1) },
            status: { notIn: ["QUOTED", "APPROVED", "CONVERTED", "CLOSED", "REJECTED"] },
          },
          select: { id: true, inquiryNo: true, companyName: true, deadlineDate: true },
        })
      : none,
    may("projects", "view") && (employee || prepares || (money && showCosts))
      ? prisma.workOrder.findMany({
          where: {
            companyId,
            handedOverAt: { not: null },
            status: { not: "CANCELLED" },
            OR: [
              ...(employee ? [{ projectId: null, projectEngineerId: employee.id }, { handedOverAt: { gte: news }, OR: [{ projectEngineerId: employee.id }, { siteEngineerId: employee.id }, { technicalEngineerId: employee.id }] }] : []),
              ...(money && showCosts ? [{ ...branch.where, handedOverAt: { gte: news } }] : []),
              ...(prepares ? [{ ...branch.where, projectId: null }] : []),
            ],
          },
          include: { siteVisits: { where: { status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" }, take: 1 } },
        })
      : none,
    may("crm", "view")
      ? prisma.approvalHistory.findMany({ where: { companyId, ...branch.where, decidedAt: { gte: news }, NOT: { approverId: userId } }, orderBy: { decidedAt: "desc" } })
      : none,
    // Branch Admin, HR and the Accountant follow the daily reports.
    prepares || hr || money
      ? prisma.dailyReport.findMany({
          where: { companyId, project: branch.where, createdAt: { gte: dueBy(-REPORT_NEWS_DAYS) }, NOT: { submittedById: userId } },
          include: { project: { select: { id: true, projectCode: true, name: true } } },
        })
      : none,
    // The last stages are invoiced after the project is closed.
    money && showCosts
      ? prisma.project.findMany({ where: { companyId, ...branch.where, status: "COMPLETED", billingStages: { some: {} } }, include: MONEY_INCLUDE })
      : none,
    money
      ? prisma.invoice.findMany({
          where: { companyId, ...byProject(ctx), status: { in: ["POSTED", "PARTIAL"] }, dueDate: { lt: now } },
          include: { client: { select: { name: true } } },
        })
      : none,
    money ? prisma.cheque.findMany({ where: { companyId, ...chequesInBranch(ctx), status: "PENDING", chequeDate: { lt: dueBy(CHEQUE_NOTICE_DAYS + 1) } } }) : none,
    may("workforce", "edit")
      ? prisma.employee.findMany({ where: { companyId, isActive: true, visaExpiry: { lt: dueBy(DOCUMENT_NOTICE_DAYS + 1) } }, select: { id: true, fullName: true, visaExpiry: true } })
      : none,
    may("workforce", "edit") ? prisma.vehicle.findMany({ where: { companyId, isActive: true } }) : none,
    may("settings", "edit")
      ? prisma.emailMessage.findMany({ where: { ...visibleEmails(ctx), status: { in: ["WAITING", "FAILED"] }, createdAt: { gte: news } }, select: { id: true, reference: true, toAddress: true, status: true, createdAt: true } })
      : none,
  ]);

  const alerts: AlertItem[] = [];
  /** An item with a due date: its owner always sees it, and the people who run the work see it once it is overdue. */
  const due = (type: string, id: string, date: Date, mine: boolean, title: string, detail: string, path: string) => {
    const days = daysUntil(date, now);
    if (!mine && days >= 0) return;
    alerts.push({
      key: `${type}:${id}:${mine ? "mine" : "team"}:${dueState(days)}`,
      group: mine ? "MINE" : "TEAM",
      tone: dueTone(days),
      title,
      detail: [dueText(days), detail].filter(Boolean).join(" · "),
      date,
      path,
    });
  };

  /** A date that waits for an answer, shown to the side that has to give it. */
  const dateAlert = (type: string, v: { id: string; scheduledAt: Date; dateStatus: string | null; dateWith: string | null; dateLog: unknown; updatedAt: Date }, mine: boolean, office: boolean, name: string, path: string): boolean => {
    const side = dateWaitsFor(v);
    const last = dateSteps(v).at(-1);
    if (!side || !(side === "VISITOR" ? mine : office)) return false;
    const date = v.scheduledAt.toISOString().slice(0, 10);
    alerts.push({
      key: `${type}-date:${v.id}:${dateSteps(v).length}`, group: side === "VISITOR" ? "MINE" : "TEAM", tone: "amber", date: v.updatedAt, path,
      title: side === "VISITOR" ? `Accept the date: ${name}` : `Another date asked: ${name}`,
      detail: [date, last?.reason, last?.by].filter(Boolean).join(" · "),
    });
    return true;
  };

  for (const a of followUps) {
    const mine = a.assignedUserId === userId;
    due("followup", a.id, a.dueDate, mine, a.title, mine ? "" : a.assignedTo || "Nobody assigned", "/crm#follow-ups");
  }

  for (const i of inspections) {
    const mine = i.inspectorUserId === userId || sameName(i.inspectorName, names);
    const name = `${i.enquiry.inquiryNo}, ${i.enquiry.companyName}`;
    if (i.status === "REWORK_REQUIRED") {
      if (mine) alerts.push({ key: `rework:${i.id}:${i.updatedAt.getTime()}`, group: "MINE", tone: "red", title: `Site report sent back: ${name}`, detail: i.notes || "", date: i.updatedAt, path: `/crm#inspection/${i.id}` });
      continue;
    }
    if (dateAlert("inspection", i, mine, leads, `site inspection of ${name}`, `/crm#inspection/${i.id}`)) continue;
    due("inspection", i.id, i.scheduledAt, mine, `Site inspection: ${name}`, mine ? "" : i.inspectorName, `/crm#inspection/${i.id}`);
  }

  for (const v of visits) {
    const mine = sameName(v.visitorName, names) || (Boolean(employee) && v.workOrder.projectEngineerId === employee!.id);
    const place = v.workOrder.clientName || v.workOrder.iwoNo;
    if (v.status === "SUBMITTED") {
      if (runsProjects) alerts.push({ key: `visit-report:${v.id}:${v.updatedAt.getTime()}`, group: "PROJECTS", tone: "amber", title: `Verify the visit report ${v.visitNo}: ${place}`, detail: `Sent by ${v.submittedBy || v.visitorName}`, date: v.updatedAt, path: "/projects#handover" });
      continue;
    }
    if (mine && v.returnReason) {
      alerts.push({ key: `visit-back:${v.id}:${v.updatedAt.getTime()}`, group: "MINE", tone: "red", title: `Visit report sent back: ${place}`, detail: v.returnReason, date: v.updatedAt, path: "/projects#handover" });
      continue;
    }
    if (dateAlert("visit", v, mine, runsProjects, `site visit ${v.visitNo}, ${place}`, "/projects#handover")) continue;
    due("visit", v.id, v.scheduledAt, mine, `Site visit ${v.visitNo}: ${v.workOrder.clientName || v.workOrder.iwoNo}`, mine ? "" : v.visitorName, "/projects#site_visits");
  }

  for (const t of tasks) {
    const mine = t.assignedUserId ? t.assignedUserId === userId : sameName(t.assignedTo, names);
    const detail = [t.project?.projectCode, mine ? null : t.assignedTo || "Nobody assigned"].filter(Boolean).join(" · ");
    if (t.dueDate) due("task", t.id, t.dueDate, mine, t.title, detail, "/tasks");
    else alerts.push({ key: `task:${t.id}:mine:assigned`, group: "MINE", tone: "info", title: t.title, detail: ["No due date", detail].filter(Boolean).join(" · "), date: t.createdAt, path: "/tasks" });
  }

  for (const w of handovers) {
    const name = `${w.iwoNo}, ${w.clientName || "no client name"}`;
    const seat = employee && ([["project engineer", w.projectEngineerId], ["site engineer", w.siteEngineerId], ["technical engineer", w.technicalEngineerId]] as const).filter(([, id]) => id === employee.id).map(([label]) => label);
    const isNew = w.handedOverAt! >= news;
    if (seat?.length && isNew && !w.projectId) alerts.push({ key: `handover:${w.id}:engineer`, group: "MINE", tone: "info", title: `You are ${seat.join(" and ")} for ${name}`, detail: [w.siteLocation, "documents are ready"].filter(Boolean).join(" · "), date: w.handedOverAt!, path: `/projects#documents/${w.id}` });
    if (money && showCosts && isNew) alerts.push({ key: `handover:${w.id}:accounts`, group: "PROJECTS", tone: "info", title: `Work order handed over: ${name}`, detail: "Client PO, quotation and estimation are ready", date: w.handedOverAt!, path: `/projects#documents/${w.id}` });
    const visit = w.siteVisits[0];
    const leads = Boolean(employee) && w.projectEngineerId === employee!.id;
    if ((prepares || (leads && visit?.readyToStart)) && !w.projectId && visit?.status === "COMPLETED") {
      alerts.push({
        key: `visited:${visit.id}`, group: leads ? "MINE" : "PROJECTS", tone: "amber", path: "/projects#handover", date: visit.updatedAt,
        title: visit.readyToStart ? `Start the project: ${name}` : `Site not ready: ${name}`,
        detail: visit.readyToStart ? "Check materials, labour and schedule" : splitTranscript(visit.findings).description,
      });
    }
  }

  for (const p of projects) {
    const mine = Boolean(employee) && [p.projectEngineerId, p.siteEngineerId, p.technicalEngineerId].includes(employee!.id);
    const name = `${p.projectCode}, ${p.name}`;
    if (mine && p.createdAt >= news) {
      alerts.push({ key: `project:${p.id}:assigned`, group: "MINE", tone: "info", title: `You are on project ${name}`, detail: p.siteLocation || "", date: p.createdAt, path: "/projects#projects" });
    }
    if (p.dueDate && (mine || runsProjects) && daysUntil(p.dueDate, now) <= DUE_SOON_DAYS) due("project", p.id, p.dueDate, mine, `Project ${name}`, `${p.progressPct}% done`, "/projects#projects");
    alerts.push(...scheduleAlerts(ctx, p, { lead: Boolean(employee) && p.projectEngineerId === employee!.id, mine, prepares, informed: money || prepares, news }));
    alerts.push(...siteAlerts(p, { lead: Boolean(employee) && p.projectEngineerId === employee!.id, manages: runsProjects, bills: money && showCosts, userId, news, now }));
    if (showCosts && (runsProjects || money)) alerts.push(...budgetAlerts(p, may("finance", "view")));
    if (money && showCosts) alerts.push(...billingAlerts(p, p.finishedActivities));
    for (const r of p.budgetRequests) {
      if (r.requestedById !== userId || !r.decidedAt || r.decidedAt < news) continue;
      const approved = r.status === "APPROVED";
      alerts.push({ key: `budget-answer:${r.id}`, group: "DECISIONS", tone: approved ? "info" : "red", title: `${approved ? "More budget approved" : "More budget refused"}: ${name}`, detail: [isCategory(r.category) ? CATEGORY_LABELS[r.category] : null, r.answer].filter(Boolean).join(". "), date: r.decidedAt, path: may("finance", "view") ? `/finance#pnl/${p.id}` : "/procurement#bills" });
    }
  }
  for (const p of closed) alerts.push(...billingAlerts(p, []));

  for (const r of siteReports) {
    alerts.push({
      key: `daily:${r.id}`, group: "PROJECTS", tone: r.problems ? "amber" : "info", date: r.createdAt,
      title: `Daily report ${r.reportDate.toISOString().slice(0, 10)}: ${r.project.projectCode}, ${r.project.name}`,
      detail: r.problems ? `Problem: ${r.problems}` : r.workDone,
      path: may("projects", "view") ? `/projects#site/${r.project.id}` : `/workforce#manpower/${r.project.id}`,
    });
  }

  for (const e of enquiries) {
    const days = daysUntil(e.deadlineDate!, now);
    alerts.push({
      key: `deadline:${e.id}:${dueState(days)}`,
      group: "TEAM",
      tone: dueTone(days),
      title: `Quotation deadline: ${e.inquiryNo}, ${e.companyName}`,
      detail: dueText(days),
      date: e.deadlineDate!,
      path: `/crm#enquiry/${e.id}`,
    });
  }

  alerts.push(...(await decisionAlerts(ctx, decisions)));

  for (const i of invoices) {
    const days = daysUntil(i.dueDate!, now);
    if (days >= 0 || num(i.grandTotal) <= num(i.paidAmount) || i.invoiceType === "CREDIT_NOTE") continue;
    alerts.push({ key: `invoice:${i.id}:overdue`, group: "MONEY", tone: "red", title: `Invoice ${i.invoiceNo} not paid: ${i.client.name}`, detail: dueText(days), date: i.dueDate!, path: "/finance#invoices" });
  }

  for (const c of cheques) {
    const days = daysUntil(c.chequeDate, now);
    const state = days < 0 ? "overdue" : days <= 1 ? "due" : "soon";
    alerts.push({
      key: `cheque:${c.id}:${state}`,
      group: "MONEY",
      tone: days < 0 ? "red" : "amber",
      title: `${c.direction === "ISSUED" ? "Cheque to" : "Cheque from"} ${c.partyName}, no. ${c.chequeNo}`,
      detail: days < 0 ? `Dated ${-days} ${days === -1 ? "day" : "days"} ago and not cleared yet` : dueText(days),
      date: c.chequeDate,
      path: "/finance#cheques",
    });
  }

  const document = (id: string, label: string, date: Date | null, path: string) => {
    if (!date) return;
    const days = daysUntil(date, now);
    if (days > DOCUMENT_NOTICE_DAYS) return;
    alerts.push({
      key: `document:${id}:${date.toISOString().slice(0, 10)}:${days < 0 ? "expired" : days <= 7 ? "week" : "month"}`,
      group: "DOCUMENTS",
      tone: days < 0 ? "red" : "amber",
      title: label,
      detail: days < 0 ? "Expired" : days === 0 ? "Expires today" : `Expires in ${days} ${days === 1 ? "day" : "days"}`,
      date,
      path,
    });
  };
  for (const e of employees) document(`visa-${e.id}`, `Visa: ${e.fullName}`, e.visaExpiry, "/workforce#employees");
  for (const v of vehicles) {
    const name = `${v.brand} (${v.plateNo})`;
    document(`mulkiya-${v.id}`, `Mulkiya: ${name}`, v.mulkiyaExpiry, "/workforce#fleet");
    document(`insurance-${v.id}`, `Insurance: ${name}`, v.insuranceExpiry, "/workforce#fleet");
    document(`licence-${v.id}`, `Licence: ${name}`, v.licenseExpiry, "/workforce#fleet");
  }

  for (const m of emails) {
    alerts.push({ key: `email:${m.id}:${m.status}`, group: "TEAM", tone: m.status === "FAILED" ? "red" : "amber", title: `Email not sent: ${m.reference}`, detail: m.toAddress, date: m.createdAt, path: "/settings#email" });
  }

  const order: AlertTone[] = ["red", "amber", "info"];
  return alerts.sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone) || a.date.getTime() - b.date.getTime());
}

/** Each part of the budget that is nearly used up. Without an estimation the budget is one amount. */
function budgetAlerts(p: MoneyProject, opensFinance: boolean): AlertItem[] {
  const costs = projectCosts(p);
  const parts = costs.planned
    ? COST_CATEGORIES.map((c) => ({ id: c as string, label: CATEGORY_LABELS[c], budget: costs.planned![c] + costs.extra[c], spent: costs.actual[c] }))
    : [{ id: "ALL", label: "Budget", budget: costs.total > 0 ? costs.total + sumCategories(costs.extra) : 0, spent: sumCategories(costs.actual) }];
  return parts
    .filter((x) => x.spent > 0 && (costs.planned || x.budget > 0) && x.spent >= x.budget * BUDGET_WARNING)
    .map((x) => {
      const over = x.spent > x.budget;
      return {
        key: `budget:${p.id}:${x.id}:${over ? "over" : "near"}`, group: "MONEY", tone: over ? "red" : "amber", date: p.updatedAt, path: opensFinance ? `/finance#pnl/${p.id}` : "/projects#variance",
        title: `${over ? "Over budget" : "Close to budget"}: ${p.projectCode}, ${p.name}`,
        detail: x.budget > 0 ? `${x.label}: ${Math.round((x.spent / x.budget) * 100)}% is used` : `${x.label}: there is no budget for this`,
      };
    });
}

/** Stages to set up, and stages whose moment to invoice has come. */
function billingAlerts(p: MoneyProject, finished: { activityCode: string; finishedOn: Date }[]): AlertItem[] {
  const name = `${p.projectCode}, ${p.name}`;
  const path = `/finance#billing/${p.id}`;
  const stages = billingStates(p);
  if (stages.length === 0) {
    return p.status === "OPEN" && projectAdvanceProblem(p) ? [{ key: `billing:${p.id}:setup`, group: "MONEY", tone: "amber", title: `Set the billing stages: ${name}`, detail: "Work can't start before this", date: p.createdAt, path }] : [];
  }
  return stages.filter((s) => s.state === "DUE").map((s) => ({
    key: `stage:${s.id}:due`, group: "MONEY", tone: "amber", title: `Invoice now: ${name}`, detail: `${s.label}, ${num(s.percent)}%`, path,
    date: finished.find((f) => f.activityCode === s.activityCode)?.finishedOn ?? (s.trigger === "BEFORE_START" ? p.createdAt : p.updatedAt),
  }));
}

type ScheduledProject = Omit<MoneyProject, "finishedActivities"> & Prisma.ProjectGetPayload<{ include: { schedules: { include: { items: true } }; finishedActivities: true; manpowerRequests: true; dailyReports: { select: { reportDate: true } } } }>;

/** The next step before work starts, for the person who takes it, and new dates for everyone who works by them. */
function scheduleAlerts(ctx: TenantContext, p: ScheduledProject, who: { lead: boolean; mine: boolean; prepares: boolean; informed: boolean; news: Date }): AlertItem[] {
  const name = `${p.projectCode}, ${p.name}`;
  const path = `/projects#schedule/${p.id}`;
  const alerts: AlertItem[] = [];
  const step = setupStep(p);
  if (p.status === "OPEN" && (who.prepares || who.lead) && (step === "READINESS" || step === "SCHEDULE") && !p.schedules.some((s) => s.status === "SENT_BACK")) {
    const readiness = step === "READINESS";
    alerts.push({ key: `setup:${p.id}:${step}`, group: "PROJECTS", tone: "amber", title: `${readiness ? "Check readiness" : "Prepare the schedule"}: ${name}`, detail: readiness ? "Confirm materials, labour and timing" : "Readiness is confirmed", date: p.readinessConfirmedAt ?? p.createdAt, path });
  }
  for (const s of p.schedules) {
    if (s.status === "SENT_BACK" && (s.preparedById === ctx.userId || (who.prepares && s.version === 1))) {
      alerts.push({ key: `schedule:${s.id}:back:${s.updatedAt.getTime()}`, group: "DECISIONS", tone: "red", title: `Sent back: schedule S${s.version}, ${name}`, detail: "Open it to see what needs to change", date: s.updatedAt, path });
    }
    if (s.status === "APPROVED" && who.lead) {
      alerts.push({ key: `schedule:${s.id}:accept`, group: "MINE", tone: "amber", title: `Accept schedule S${s.version}: ${name}`, detail: `Approved by ${s.approvedByName}`, date: s.approvedAt ?? s.updatedAt, path });
    }
    if (s.status === "ACTIVE" && s.activeAt && s.activeAt >= who.news && (who.mine || who.informed)) {
      alerts.push({ key: `schedule:${s.id}:active`, group: "PROJECTS", tone: "info", title: `Schedule S${s.version} is in use: ${name}`, detail: s.reason || (s.acceptedByName ? `Accepted by ${s.acceptedByName}` : ""), date: s.activeAt, path });
    }
  }
  return alerts;
}

/** Work on site: HR's answer, the start, activities that are due, today's report, and finished work to invoice. */
function siteAlerts(p: ScheduledProject, who: { lead: boolean; manages: boolean; bills: boolean; userId: string; news: Date; now: Date }): AlertItem[] {
  const name = `${p.projectCode}, ${p.name}`;
  const path = `/projects#site/${p.id}`;
  const alerts: AlertItem[] = [];
  const active = p.schedules.find((s) => s.status === "ACTIVE");
  const confirmed = p.manpowerRequests.some((r) => r.status === "CONFIRMED");

  for (const r of p.manpowerRequests) {
    if (r.requestedById !== who.userId || !r.decidedAt) continue;
    const back = r.status === "SENT_BACK";
    if (!back && r.decidedAt < who.news) continue;
    if (back || r.status === "CONFIRMED") {
      alerts.push({ key: `manpower:${r.id}:${r.decidedAt.getTime()}`, group: "DECISIONS", tone: back ? "red" : "info", title: `${back ? "HR asks for a change" : "People confirmed"}: ${name}`, detail: back ? r.answer || "" : `Confirmed by ${r.decidedByName}`, date: r.decidedAt, path });
    }
  }
  if (!active) return alerts;

  const asked = !confirmed && p.manpowerRequests.length > 0;
  const advance = confirmed ? projectAdvanceProblem(p) : null;
  if (p.status === "OPEN" && who.lead && !asked) {
    alerts.push({ key: `start:${p.id}:${confirmed}:${Boolean(advance)}`, group: "MINE", tone: advance ? "info" : "amber", title: `${!confirmed ? "Ask for people" : advance ? "Waiting for the advance" : "Start the work"}: ${name}`, detail: confirmed ? advance ?? "The people are confirmed" : "HR confirms them before work starts", date: active.activeAt ?? p.updatedAt, path });
  }
  if (p.status !== "IN_PROGRESS") return alerts;

  const finished = new Map(p.finishedActivities.map((f) => [f.activityCode, f]));
  for (const i of active.items) {
    const done = finished.get(i.activityCode || i.id);
    if (done) {
      if (who.bills && i.isInvoiceMilestone && p.billingStages.length === 0 && done.createdAt >= who.news) {
        alerts.push({ key: `milestone:${p.id}:${done.activityCode}`, group: "MONEY", tone: "amber", title: `Invoice due: ${name}`, detail: `"${i.activityName}" is finished`, date: done.finishedOn, path: "/finance#invoices" });
      }
      continue;
    }
    const days = daysUntil(i.finishDate!, who.now);
    if (days >= 0 ? !(who.lead && days <= DUE_SOON_DAYS) : !(who.lead || who.manages)) continue;
    alerts.push({
      key: `activity:${p.id}:${i.activityCode}:${active.version}:${dueState(days)}`, group: who.lead ? "MINE" : "TEAM", tone: dueTone(days), date: i.finishDate!, path,
      title: `${i.activityName}: ${name}`, detail: dueText(days),
    });
  }

  // Between the first and the last planned day, each day has its report.
  const today = who.now.toISOString().slice(0, 10);
  const last = p.dailyReports[0]?.reportDate.toISOString().slice(0, 10);
  const planned = active.items.some((i) => i.startDate! <= who.now) && active.items.some((i) => !finished.has(i.activityCode || i.id));
  if (who.lead && planned && (!last || last < today)) {
    alerts.push({ key: `report-due:${p.id}:${today}`, group: "MINE", tone: "info", title: `Send today's report: ${name}`, detail: last ? `Last report: ${last}` : "No report yet", date: who.now, path });
  }
  return alerts;
}

type DecisionRow = Prisma.ApprovalHistoryGetPayload<object>;

/** Work that was sent back, for the people who prepare it, and approvals a Branch Admin gave, for the usual approver. */
async function decisionAlerts(ctx: TenantContext, decisions: DecisionRow[]): Promise<AlertItem[]> {
  const panels = getAllowedCrmPanels(ctx.role, ctx.extraAccess);
  const prepares = canPerform(ctx.role, "crm", "edit") && canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);
  const ids = (type: string) => decisions.filter((d) => d.entityType === type).map((d) => d.entityId);
  const [estimations, quotations, clientPos, inspections, schedules] = await Promise.all([
    prisma.estimation.findMany({ where: { companyId: ctx.companyId, id: { in: ids("ESTIMATION") } }, select: { id: true, estNo: true, companyName: true, status: true } }),
    prisma.quotation.findMany({ where: { companyId: ctx.companyId, id: { in: ids("QUOTATION") } }, select: { id: true, quoteNo: true, companyName: true, approvalStatus: true } }),
    prisma.quotation.findMany({ where: { companyId: ctx.companyId, id: { in: ids("CLIENT_PO") } }, select: { id: true, quoteNo: true, clientPoNumber: true, companyName: true, poStatus: true } }),
    prisma.siteInspection.findMany({ where: { companyId: ctx.companyId, id: { in: ids("INSPECTION") } }, select: { id: true, enquiry: { select: { inquiryNo: true, companyName: true } } } }),
    prisma.projectSchedule.findMany({ where: { companyId: ctx.companyId, id: { in: ids("SCHEDULE") } }, select: { id: true, version: true, projectId: true, project: { select: { projectCode: true, name: true } } } }),
  ]);
  const records = new Map<string, { name: string; path: string; sentBack: boolean; canPrepare: boolean }>();
  for (const e of estimations) records.set(`ESTIMATION:${e.id}`, { name: `estimation ${e.estNo}, ${e.companyName}`, path: `/crm#estimation/${e.id}`, sentBack: e.status === "REVISED", canPrepare: prepares && panels.includes("estimations") });
  for (const q of quotations) records.set(`QUOTATION:${q.id}`, { name: `quotation ${q.quoteNo}, ${q.companyName}`, path: `/crm#quotation/${q.id}`, sentBack: q.approvalStatus === "REJECTED", canPrepare: prepares && panels.includes("quotations") });
  for (const q of clientPos) records.set(`CLIENT_PO:${q.id}`, { name: `client PO ${q.clientPoNumber || q.quoteNo}, ${q.companyName}`, path: `/crm#client-po/${q.id}`, sentBack: q.poStatus === "AWAITING_PO", canPrepare: prepares && panels.includes("purchase_orders") });
  for (const i of inspections) records.set(`INSPECTION:${i.id}`, { name: `site report ${i.enquiry.inquiryNo}, ${i.enquiry.companyName}`, path: `/crm#inspection/${i.id}`, sentBack: false, canPrepare: false });
  for (const s of schedules) records.set(`SCHEDULE:${s.id}`, { name: `schedule S${s.version}, ${s.project.projectCode}, ${s.project.name}`, path: `/projects#schedule/${s.projectId}`, sentBack: false, canPrepare: false });

  const alerts: AlertItem[] = [];
  const latest = new Set<string>();
  for (const d of decisions) {
    const key = `${d.entityType}:${d.entityId}`;
    const record = records.get(key);
    if (!record) continue;
    const isLatest = !latest.has(key);
    latest.add(key);
    if (d.decision !== "APPROVED") {
      if (isLatest && record.sentBack && record.canPrepare) {
        alerts.push({ key: `decision:${d.id}`, group: "DECISIONS", tone: "red", title: `Sent back: ${record.name}`, detail: `${d.approverName}: ${d.rejectionReason || d.comments || "no reason written"}`, date: d.decidedAt, path: record.path });
      }
      continue;
    }
    // A review or an acceptance is not a Manager's decision.
    if (d.stage === "BRANCH_REVIEW" || d.stage === "ENGINEER_ACCEPTANCE") continue;
    const usualApprover = d.stage === "GENERAL_MANAGER" ? "GENERAL_MANAGER" : "MANAGER";
    if (!needsApprovalReason(d.approverRole) || ctx.role !== usualApprover) continue;
    alerts.push({ key: `decision:${d.id}`, group: "DECISIONS", tone: "info", title: `Approved in your place: ${record.name}`, detail: `${d.approverName}: ${d.comments || "no reason written"}`, date: d.decidedAt, path: record.path });
  }
  return alerts;
}
