import { dateWaitsFor } from "@/lib/visitDate";
import { prisma } from "./prisma";
import type { TenantContext } from "./auth";
import { daysUntil, dueText, listAlerts, type AlertItem, type AlertTone } from "./alerts";
import { listApprovals } from "./approvals";
import { getOwnInspections } from "./crmAccess";
import { MONEY_INCLUDE, projectAdvanceProblem } from "./projectCosts";
import { getOwnProjectScope } from "./projectScope";
import { projectStage } from "./projectStage";

export interface HomeItem {
  key: string;
  title: string;
  detail: string;
  tone: AlertTone | null;
  /** The page and record to open, inside the company's workspace. */
  path: string;
  amount?: number | null;
  /** For the people who work outside: call the client, or find the site. */
  phone?: string;
  address?: string;
}

export interface HomeSection {
  title: string;
  /** What to say when there is nothing in it. */
  empty: string;
  path: string;
  items: HomeItem[];
}

export interface RoleHomeData {
  name: string;
  currency: string;
  stats: { label: string; value: number; path: string; tone: "mint" | "rose" | "amber" | "frost" }[];
  sections: HomeSection[];
}

const DAY = 86_400_000;
const RECENT_DAYS = 14;
const ON_THE_WAY = ["SCHEDULED", "ACCEPTED", "IN_PROGRESS"];
const day = (d: Date) => d.toISOString().slice(0, 10);

const fromAlert = (a: AlertItem): HomeItem => ({ key: a.key, title: a.title, detail: a.detail, tone: a.tone, path: a.path });
const keyed = (alerts: AlertItem[], ...types: string[]) => alerts.filter((a) => types.includes(a.key.split(":")[0]));
/** A number that needs attention gets a colour only when there is something behind it. */
const warn = (value: number, tone: "rose" | "amber") => (value > 0 ? tone : "frost");

/** The start page of a role that has one: its own work first, worked out from the same alerts and approvals as elsewhere. */
export async function roleHome(ctx: TenantContext): Promise<RoleHomeData | null> {
  const build = { GENERAL_MANAGER: generalManager, PROJECT_ENGINEER: projectEngineer, HR: hr, SITE_INSPECTOR: siteInspector }[ctx.role as string];
  if (!build) return null;
  const alerts = await listAlerts(ctx);
  const page = await build(ctx, alerts);
  const tasks: HomeSection = { title: "My tasks", empty: "You have no open tasks.", path: "/tasks", items: keyed(alerts, "task").filter((a) => a.group === "MINE").map(fromAlert) };
  return { name: ctx.userName, currency: ctx.currency, stats: page.stats, sections: [...page.sections, tasks] };
}

type Page = Pick<RoleHomeData, "stats" | "sections">;

async function waitingForMe(ctx: TenantContext): Promise<HomeItem[]> {
  return (await listApprovals(ctx)).map((a) => ({
    key: a.key, title: a.kind === "LEAVE" ? `${a.title}, ${a.ref} leave` : a.kind === "PAYROLL" ? `${a.title}, ${a.ref}` : `${a.ref}, ${a.title}`, detail: a.detail, path: "/approvals", amount: a.amount,
    tone: daysUntil(a.waitingSince) <= -2 ? "amber" : null,
  }));
}

async function generalManager(ctx: TenantContext, alerts: AlertItem[]): Promise<Page> {
  const approvals = await waitingForMe(ctx);
  const running = await prisma.project.count({ where: { companyId: ctx.companyId, status: "IN_PROGRESS" } });
  const late = keyed(alerts, "activity", "project").filter((a) => a.tone === "red");
  const money = keyed(alerts, "budget", "invoice", "cheque", "stage", "billing");
  const overdue = alerts.filter((a) => a.group === "TEAM" && a.tone === "red" && !late.includes(a));
  const decided = alerts.filter((a) => a.group === "DECISIONS");
  const overBudget = new Set(keyed(alerts, "budget").filter((a) => a.tone === "red").map((a) => a.key.split(":")[1])).size;
  return {
    stats: [
      { label: "Waiting for you", value: approvals.length, path: "/approvals", tone: warn(approvals.length, "amber") },
      { label: "Late project work", value: late.length, path: "/alerts", tone: warn(late.length, "rose") },
      { label: "Projects over budget", value: overBudget, path: "/finance#pnl", tone: warn(overBudget, "rose") },
      { label: "Projects in progress", value: running, path: "/projects#projects", tone: "mint" },
    ],
    sections: [
      { title: "Waiting for your approval", empty: "Nothing is waiting for you.", path: "/approvals", items: approvals },
      { title: "Late project work", empty: "No activity or project is late.", path: "/alerts", items: late.map(fromAlert) },
      { title: "Money to look at", empty: "No budget, invoice or cheque needs attention.", path: "/alerts", items: money.map(fromAlert) },
      { title: "Overdue with the team", empty: "The team has nothing overdue.", path: "/alerts", items: overdue.map(fromAlert) },
      { title: "Decided by others", empty: "No news about approvals.", path: "/alerts", items: decided.map(fromAlert) },
    ],
  };
}

async function projectEngineer(ctx: TenantContext, alerts: AlertItem[]): Promise<Page> {
  const own = await getOwnProjectScope(ctx);
  const projects = own
    ? await prisma.project.findMany({
        where: { companyId: ctx.companyId, status: { in: ["OPEN", "IN_PROGRESS", "ON_HOLD"] }, AND: [own.project] },
        include: { ...MONEY_INCLUDE, schedules: { where: { status: { not: "SUPERSEDED" } }, select: { status: true } }, manpowerRequests: { where: { status: "CONFIRMED" }, select: { id: true } } },
        orderBy: { createdAt: "desc" },
      })
    : [];
  const activities = keyed(alerts, "activity");
  const reports = keyed(alerts, "report-due");
  const next = alerts.filter((a) => (a.group === "MINE" || a.group === "DECISIONS") && !keyed([a], "activity", "task", "project").length);
  return {
    stats: [
      { label: "Your projects", value: projects.length, path: "/projects#projects", tone: "mint" },
      { label: "To do now", value: next.length, path: "/alerts", tone: warn(next.length, "amber") },
      { label: "Work due or late", value: activities.length, path: "/projects#projects", tone: warn(activities.length, activities.some((a) => a.tone === "red") ? "rose" : "amber") },
      { label: "Daily reports to send", value: reports.length, path: reports[0]?.path ?? "/projects#projects", tone: warn(reports.length, "amber") },
    ],
    sections: [
      { title: "Your next steps", empty: "Nothing is waiting for you.", path: "/alerts", items: next.map(fromAlert) },
      { title: "Work due or late", empty: "No activity is due in the next 2 days.", path: "/projects#projects", items: activities.map(fromAlert) },
      {
        title: "Your projects",
        empty: ctx.extraAccess.linkedEmployeeId ? "No project names you as an engineer yet." : "Your sign-in is not linked to an employee yet. Ask an Admin to link it in Settings.",
        path: "/projects#projects",
        items: projects.map((p) => {
          // The engineer waits for the advance too, without seeing any amount.
          const stage = projectStage({ status: p.status, readinessChecked: Boolean(p.readinessConfirmedAt), schedules: p.schedules, hasPeople: p.manpowerRequests.length > 0, advanceMissing: Boolean(projectAdvanceProblem(p)), owed: false });
          const working = p.schedules.some((s) => s.status === "ACTIVE");
          return { key: p.id, title: `${p.projectCode}, ${p.name}`, detail: [stage, working ? `${p.progressPct}% done` : null, p.siteLocation].filter(Boolean).join(" · "), tone: null, path: `/projects#${working ? "site" : "schedule"}/${p.id}`, address: p.siteLocation || undefined };
        }),
      },
    ],
  };
}

async function hr(ctx: TenantContext, alerts: AlertItem[]): Promise<Page> {
  const { companyId } = ctx;
  const today = new Date(day(new Date()));
  const [approvals, employees, attendances, leaves, booked] = await Promise.all([
    waitingForMe(ctx),
    prisma.employee.findMany({ where: { companyId, isActive: true }, select: { id: true } }),
    prisma.attendance.findMany({ where: { companyId, workDate: { gte: today, lt: new Date(today.getTime() + DAY) }, status: { in: ["PRESENT", "HALF_DAY"] } }, select: { employeeId: true } }),
    prisma.leaveRequest.findMany({ where: { companyId, status: "APPROVED", startDate: { lt: new Date(today.getTime() + DAY) }, endDate: { gte: today } }, select: { employeeId: true } }),
    prisma.manpowerPerson.findMany({
      where: { startDate: { lt: new Date(today.getTime() + DAY) }, finishDate: { gte: today }, request: { companyId, status: "CONFIRMED", project: { status: { notIn: ["COMPLETED", "CANCELLED"] } } } },
      select: { employeeId: true, employee: { select: { fullName: true } }, request: { select: { project: { select: { id: true, projectCode: true, name: true } } } } },
    }),
  ]);
  const active = new Set(employees.map((e) => e.id));
  const count = (rows: { employeeId: string }[]) => new Set(rows.map((r) => r.employeeId).filter((id) => active.has(id))).size;
  const away = new Set([...leaves, ...booked].map((r) => r.employeeId));
  const sites = new Map<string, { title: string; names: Set<string> }>();
  for (const b of booked) {
    const { id, projectCode, name } = b.request.project;
    const site = sites.get(id) ?? { title: `${projectCode}, ${name}`, names: new Set<string>() };
    site.names.add(b.employee.fullName);
    sites.set(id, site);
  }
  return {
    stats: [
      { label: "Waiting for you", value: approvals.length, path: "/approvals", tone: warn(approvals.length, "amber") },
      { label: "Present today", value: count(attendances), path: "/workforce#attendance", tone: "mint" },
      { label: "On leave today", value: count(leaves), path: "/workforce#leaves", tone: "frost" },
      { label: "Free today", value: [...active].filter((id) => !away.has(id)).length, path: "/workforce#manpower", tone: "frost" },
    ],
    sections: [
      { title: "Waiting for your answer", empty: "No request for people, leave or payroll is waiting.", path: "/approvals", items: approvals },
      { title: "On projects today", empty: "Nobody is planned on a project today.", path: "/workforce#manpower", items: [...sites].map(([id, s]) => ({ key: id, title: s.title, detail: `${s.names.size} ${s.names.size === 1 ? "person" : "people"}: ${[...s.names].join(", ")}`, tone: null, path: `/workforce#manpower/${id}` })) },
      { title: "Daily reports", empty: "No report in the last 3 days.", path: "/workforce#manpower", items: keyed(alerts, "daily").map(fromAlert) },
      { title: "Documents to renew", empty: "No visa or vehicle paper runs out in the next 30 days.", path: "/workforce#employees", items: keyed(alerts, "document").map(fromAlert) },
    ],
  };
}

const INSPECTION_LABELS: Record<string, string> = {
  COMPLETED: "Finished, the report is being written",
  REPORT_CREATED: "Report waiting for approval",
  VERIFIED: "Report approved",
  REPORT_VERIFIED: "Report approved",
};

async function siteInspector(ctx: TenantContext): Promise<Page> {
  const own = await getOwnInspections(ctx);
  const now = new Date();
  const inspections = await prisma.siteInspection.findMany({
    where: { companyId: ctx.companyId, AND: [own ?? {}, { OR: [{ status: { in: [...ON_THE_WAY, "REWORK_REQUIRED"] } }, { updatedAt: { gte: new Date(now.getTime() - RECENT_DAYS * DAY) } }] }] },
    include: { enquiry: { select: { inquiryNo: true, companyName: true, pocName: true, pocMobile: true, location: true, address: true } } },
    orderBy: { scheduledAt: "asc" },
  });
  const item = (i: (typeof inspections)[number], detail: string, tone: AlertTone | null): HomeItem => ({ key: i.id, title: `${i.enquiry.companyName}, ${i.enquiry.inquiryNo}`, detail, tone, path: `/crm#inspection/${i.id}` });
  const place = (i: (typeof inspections)[number]) => [i.enquiry.address, i.enquiry.location].filter(Boolean).join(", ");
  const visits = inspections.filter((i) => ON_THE_WAY.includes(i.status));
  const back = inspections.filter((i) => i.status === "REWORK_REQUIRED");
  const finished = inspections.filter((i) => INSPECTION_LABELS[i.status]).reverse();
  const late = visits.filter((i) => daysUntil(i.scheduledAt, now) < 0).length;
  const dueToday = visits.filter((i) => daysUntil(i.scheduledAt, now) === 0).length;
  return {
    stats: [
      { label: "Today", value: dueToday, path: "/crm#inspections", tone: "mint" },
      { label: "Overdue", value: late, path: "/crm#inspections", tone: warn(late, "rose") },
      { label: "Sent back to you", value: back.length, path: "/crm#inspections", tone: warn(back.length, "amber") },
      { label: "All open visits", value: visits.length, path: "/crm#inspections", tone: "frost" },
    ],
    sections: [
      {
        title: "Your visits", empty: "No inspection is planned for you.", path: "/crm#inspections",
        items: visits.map((i) => {
          const days = daysUntil(i.scheduledAt, now);
          return { ...item(i, [dateWaitsFor(i) === "VISITOR" ? "Accept the date" : dateWaitsFor(i) === "OFFICE" ? "The office answers your date" : "", dueText(days), day(i.scheduledAt), i.enquiry.pocName, place(i)].filter(Boolean).join(" · "), days < 0 ? "red" : days === 0 ? "amber" : null), phone: i.enquiry.pocMobile || undefined, address: place(i) || undefined };
        }),
      },
      { title: "Sent back to you", empty: "Nothing was sent back.", path: "/crm#inspections", items: back.map((i) => ({ ...item(i, i.notes || "Open it to see what needs to change", "red"), phone: i.enquiry.pocMobile || undefined, address: place(i) || undefined })) },
      { title: "Finished in the last 14 days", empty: "No finished inspection yet.", path: "/crm#inspections", items: finished.map((i) => item(i, INSPECTION_LABELS[i.status], null)) },
    ],
  };
}
