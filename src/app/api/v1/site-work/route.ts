import { NextResponse } from "next/server";
import { logged } from "@/lib/auditLog";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { canAccessBranchRecord, getBranchFilter, logAudit, requireTenant } from "@/lib/auth";
import { handleApiError, num, round2 } from "@/lib/api";
import { canPerform, canViewPrices, canViewSiteWork } from "@/lib/permissions";
import { getOwnProjectScope, projectRights } from "@/lib/projectScope";
import { MONEY_INCLUDE, projectAdvanceProblem } from "@/lib/projectCosts";
import { withPortfolio } from "@/lib/portfolio/record";
import { addDays, isDay } from "@/lib/schedule";
import { clash, latestToday, projectProgress, REPORT_EDIT_DAYS, startProblem, validRange, workedHours, type BusyPeriod, type SiteFile } from "@/lib/siteWork";

type Tx = Prisma.TransactionClient;

const refuse = (error: string, status = 403) => NextResponse.json({ error }, { status });
const day = (d: Date) => d.toISOString().slice(0, 10);
const REPORTS_SHOWN = 30;

/** Approved leave and other manpower requests, from a day on. A request that waits for HR already holds its people. */
async function busyPeriods(tx: Tx, companyId: string, from: Date): Promise<BusyPeriod[]> {
  const [leaves, people] = await Promise.all([
    tx.leaveRequest.findMany({ where: { companyId, status: "APPROVED", endDate: { gte: from } } }),
    tx.manpowerPerson.findMany({
      where: { finishDate: { gte: from }, request: { companyId, status: { in: ["PENDING", "CONFIRMED"] }, project: { status: { notIn: ["COMPLETED", "CANCELLED"] } } } },
      include: { request: { select: { status: true, project: { select: { projectCode: true } } } } },
    }),
  ]);
  return [
    ...leaves.map((l) => ({ employeeId: l.employeeId, from: day(l.startDate), to: day(l.endDate), label: "On leave" })),
    ...people.map((p) => ({
      employeeId: p.employeeId, from: day(p.startDate), to: day(p.finishDate), requestId: p.requestId,
      label: `${p.request.status === "CONFIRMED" ? "Works on" : "Asked for"} ${p.request.project.projectCode}`,
    })),
  ];
}

/** Progress of each activity from the latest report that mentions it. A finished activity is at 100. */
function progressByCode(reports: { activities: unknown }[], finished: { activityCode: string }[]): Map<string, number> {
  const progress = new Map<string, number>();
  for (const report of reports) {
    for (const a of report.activities as { code: string; progressPct: number }[]) if (!progress.has(a.code)) progress.set(a.code, a.progressPct);
  }
  for (const f of finished) progress.set(f.activityCode, 100);
  return progress;
}

export async function GET(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  if (!canViewSiteWork(ctx.role, ctx.isSystemAdmin)) return refuse(`Your role (${ctx.role}) cannot open site work`);
  const bf = getBranchFilter(ctx);
  if ("error" in bf) return bf.error;

  try {
    const own = await getOwnProjectScope(ctx);
    const confirms = ctx.isSystemAdmin || canPerform(ctx.role, "workforce", "approve");
    const showMilestones = canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);
    const rows = await prisma.project.findMany({
      where: {
        companyId: ctx.companyId,
        ...bf.where,
        status: { notIn: ["COMPLETED", "CANCELLED"] },
        ...(own ? { AND: [own.project] } : {}),
        OR: [{ status: "IN_PROGRESS" }, { schedules: { some: { status: "ACTIVE" } } }, { manpowerRequests: { some: {} } }, { dailyReports: { some: {} } }],
      },
      select: {
        id: true, projectCode: true, name: true, clientName: true, siteLocation: true, status: true, progressPct: true, projectEngineerId: true,
        projectEngineer: { select: { fullName: true } },
        schedules: { where: { status: "ACTIVE" }, include: { items: { orderBy: [{ startDate: "asc" }, { activityCode: "asc" }] } } },
        finishedActivities: true,
        manpowerRequests: { orderBy: { createdAt: "desc" }, include: { people: { include: { employee: { select: { fullName: true, designation: true } } }, orderBy: { employee: { fullName: "asc" } } } } },
        dailyReports: { orderBy: { reportDate: "desc" } },
      },
      orderBy: { createdAt: "desc" },
    });

    // Only the answer leaves this function: the engineer learns that the advance is missing, not how much it is.
    const waiting = await prisma.project.findMany({ where: { id: { in: rows.filter((p) => p.status !== "IN_PROGRESS").map((p) => p.id) } }, include: MONEY_INCLUDE });
    const advances = new Map(waiting.map((p) => [p.id, projectAdvanceProblem(p)]));

    const shown = rows.flatMap((p) => p.dailyReports.slice(0, REPORTS_SHOWN));
    const attendance = shown.length
      ? await prisma.attendance.findMany({
          where: { companyId: ctx.companyId, projectId: { in: rows.map((p) => p.id) }, workDate: { gte: new Date(Math.min(...shown.map((r) => r.reportDate.getTime()))) } },
          select: { projectId: true, workDate: true, employeeId: true, status: true, timeIn: true, timeOut: true, hoursWorked: true, overtimeHours: true, employee: { select: { fullName: true, designation: true } } },
          orderBy: { employee: { fullName: "asc" } },
        })
      : [];

    const projects = rows.map((p) => {
      const can = projectRights(ctx, p);
      const schedule = p.schedules[0];
      const progress = progressByCode(p.dailyReports, p.finishedActivities);
      const finished = new Map(p.finishedActivities.map((f) => [f.activityCode, f]));
      return {
        id: p.id,
        projectCode: p.projectCode,
        name: p.name,
        clientName: p.clientName,
        siteLocation: p.siteLocation,
        status: p.status,
        progressPct: p.progressPct,
        projectEngineer: p.projectEngineer?.fullName ?? null,
        can: { work: can.lead || can.prepare, correct: can.prepare },
        version: schedule?.version ?? null,
        startProblem: startProblem({ hasSchedule: Boolean(schedule), hasPeople: p.manpowerRequests.some((r) => r.status === "CONFIRMED"), advance: advances.get(p.id) ?? null }),
        activities: (schedule?.items ?? []).map((i) => {
          const code = i.activityCode || i.id;
          return {
            code, name: i.activityName, startDate: day(i.startDate!), finishDate: day(i.finishDate!), progressPct: progress.get(code) ?? 0,
            finishedOn: finished.has(code) ? day(finished.get(code)!.finishedOn) : null,
            ...(showMilestones ? { isInvoiceMilestone: i.isInvoiceMilestone } : {}),
          };
        }),
        requests: p.manpowerRequests.map((r) => ({
          id: r.id, status: r.status, note: r.note, answer: r.answer, requestedByName: r.requestedByName, decidedByName: r.decidedByName, requestedAt: r.requestedAt,
          people: r.people.map((x) => ({ id: x.id, employeeId: x.employeeId, name: x.employee.fullName, designation: x.employee.designation, startDate: day(x.startDate), finishDate: day(x.finishDate) })),
        })),
        reports: p.dailyReports.slice(0, REPORTS_SHOWN).map((r) => ({
          id: r.id, date: day(r.reportDate), workDone: r.workDone, problems: r.problems, activities: r.activities, files: r.files, submittedByName: r.submittedByName,
          people: attendance
            .filter((a) => a.projectId === p.id && day(a.workDate) === day(r.reportDate))
            .map((a) => ({ employeeId: a.employeeId, name: a.employee.fullName, designation: a.employee.designation, status: a.status, timeIn: a.timeIn, timeOut: a.timeOut, hours: num(a.hoursWorked), overtime: num(a.overtimeHours) })),
        })),
      };
    });

    // Who is free matters to the people who ask for them and to HR.
    const planning = confirms || projects.some((p) => p.can.work);
    const [employees, busy] = planning
      ? await Promise.all([
          prisma.employee.findMany({ where: { companyId: ctx.companyId, isActive: true }, select: { id: true, fullName: true, designation: true }, orderBy: [{ designation: "asc" }, { fullName: "asc" }] }),
          busyPeriods(prisma, ctx.companyId, new Date(addDays(day(new Date()), -REPORT_EDIT_DAYS))),
        ])
      : [[], []];

    return NextResponse.json({ confirms, projects, employees, busy });
  } catch (err) {
    return handleApiError(err);
  }
}

const id = z.string().min(1);
const isoDay = z.string().refine(isDay, "Choose a date");
const fileInput = z.object({ name: z.string().max(300), url: z.string().max(1000).startsWith("/api/v1/files?key="), kind: z.enum(["photo", "video", "voice", "document"]) });

const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("request_people"), projectId: id, requestId: z.string().optional(), employeeIds: z.array(id).min(1, "Choose at least one person").max(200), startDate: isoDay, finishDate: isoDay, note: z.string().trim().max(1000).optional() }),
  z.object({ action: z.literal("decide_people"), requestId: id, decision: z.enum(["CONFIRM", "SEND_BACK"]), comments: z.string().trim().max(1000).optional() }),
  z.object({ action: z.literal("cancel_request"), requestId: id }),
  z.object({ action: z.literal("release_person"), requestId: id, employeeId: id, lastDay: isoDay }),
  z.object({ action: z.literal("start_work"), projectId: id }),
  z.object({
    action: z.literal("save_report"),
    projectId: id,
    date: isoDay,
    workDone: z.string().trim().min(3, "Write what was done today").max(5000),
    problems: z.string().trim().max(3000).optional(),
    activities: z.array(z.object({ code: id, progressPct: z.number().int().min(0).max(100) })).max(300),
    people: z.array(z.object({ employeeId: id, status: z.enum(["PRESENT", "ABSENT", "HALF_DAY", "LEAVE"]), timeIn: z.string().max(5), timeOut: z.string().max(5) })).max(300),
    files: z.array(fileInput).max(40),
  }),
  z.object({ action: z.literal("finish_activity"), projectId: id, code: id, finishedOn: isoDay }),
  z.object({ action: z.literal("reopen_activity"), projectId: id, code: id }),
]);

export const PATCH = logged(withPortfolio(async (req: Request) => {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  if (!canViewSiteWork(ctx.role, ctx.isSystemAdmin)) return refuse(`Your role (${ctx.role}) cannot open site work`);

  try {
    const parsed = input.safeParse(await req.json());
    if (!parsed.success) return refuse(parsed.error.issues[0].message, 400);
    const body = parsed.data;

    const own = await getOwnProjectScope(ctx);
    const project = await prisma.project.findFirst({
      where: {
        companyId: ctx.companyId,
        ...("projectId" in body ? { id: body.projectId } : { manpowerRequests: { some: { id: body.requestId } } }),
        ...(own ? { AND: [own.project] } : {}),
      },
    });
    if (!project) return refuse("Project not found", 404);
    if (!canAccessBranchRecord(ctx, project.branchId)) return refuse("Branch access denied");
    if (["COMPLETED", "CANCELLED"].includes(project.status)) return refuse("This project is closed", 409);

    const rights = projectRights(ctx, project);
    const confirms = ctx.isSystemAdmin || canPerform(ctx.role, "workforce", "approve");
    if (body.action === "decide_people") {
      if (!confirms) return refuse("HR confirms the people");
    } else if (!rights.lead && !rights.prepare && !(body.action === "release_person" && confirms)) {
      return refuse("Only the project engineer or a Branch Admin does this");
    }

    // Two projects can ask for the same person at once, so changes to people run one at a time in the whole company.
    const lock = ["request_people", "decide_people", "cancel_request", "release_person"].includes(body.action) ? `manpower:${ctx.companyId}` : `site:${project.id}`;
    const result = await prisma.$transaction(async (tx): Promise<{ audit: string; data?: Record<string, unknown> } | NextResponse> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lock}))`;
      const schedule = await tx.projectSchedule.findFirst({ where: { projectId: project.id, status: "ACTIVE" }, include: { items: true } });

      switch (body.action) {
        case "request_people": {
          if (!schedule) return refuse("Ask for people after the schedule is accepted", 409);
          if (!validRange(body.startDate, body.finishDate)) return refuse("The last day is before the first day", 400);
          const existing = body.requestId ? await tx.manpowerRequest.findFirst({ where: { id: body.requestId, projectId: project.id } }) : null;
          if (body.requestId && existing?.status !== "SENT_BACK") return refuse("This request can no longer be changed", 409);
          const waiting = await tx.manpowerRequest.findFirst({ where: { projectId: project.id, status: { not: "CONFIRMED" }, NOT: { id: body.requestId || "" } } });
          if (waiting) return refuse("Finish the request that is still open first", 409);
          const employeeIds = [...new Set(body.employeeIds)];
          const employees = await tx.employee.findMany({ where: { companyId: ctx.companyId, isActive: true, id: { in: employeeIds } }, select: { id: true, fullName: true } });
          if (employees.length !== employeeIds.length) return refuse("One of the chosen people is not an active employee", 400);
          const busy = await busyPeriods(tx, ctx.companyId, new Date(body.startDate));
          for (const e of employees) {
            const reason = clash(busy, e.id, body.startDate, body.finishDate, existing?.id);
            if (reason) return refuse(`${e.fullName} is not free: ${reason}`, 409);
          }
          const data = { status: "PENDING", note: body.note || null, requestedById: ctx.userId, requestedByName: ctx.userName, requestedAt: new Date(), decidedByName: null, decidedAt: null, answer: null };
          const people = { create: employeeIds.map((employeeId) => ({ employeeId, startDate: new Date(body.startDate), finishDate: new Date(body.finishDate) })) };
          if (existing) await tx.manpowerRequest.update({ where: { id: existing.id }, data: { ...data, people: { deleteMany: {}, ...people } } });
          else await tx.manpowerRequest.create({ data: { ...data, companyId: ctx.companyId, projectId: project.id, people } });
          return { audit: `Asked HR for ${employees.length} people for ${project.projectCode}` };
        }

        case "decide_people": {
          const request = await tx.manpowerRequest.findUnique({ where: { id: body.requestId }, include: { people: { include: { employee: { select: { fullName: true, isActive: true } } } } } });
          if (request?.status !== "PENDING") return refuse("This request has already been answered", 409);
          if (body.decision === "SEND_BACK") {
            if ((body.comments || "").length < 3) return refuse("Write what needs to change", 400);
          } else {
            // Leave may have been approved after the engineer asked.
            const first = new Date(Math.min(...request.people.map((p) => p.startDate.getTime())));
            const busy = await busyPeriods(tx, ctx.companyId, first);
            for (const p of request.people) {
              const reason = p.employee.isActive ? clash(busy, p.employeeId, day(p.startDate), day(p.finishDate), request.id) : "no longer employed";
              if (reason) return refuse(`${p.employee.fullName} is not free: ${reason}. Send the request back.`, 409);
            }
          }
          const confirmed = body.decision === "CONFIRM";
          await tx.manpowerRequest.update({ where: { id: request.id }, data: { status: confirmed ? "CONFIRMED" : "SENT_BACK", answer: body.comments || null, decidedByName: ctx.userName, decidedAt: new Date() } });
          return { audit: `${confirmed ? "Confirmed" : "Sent back"} ${request.people.length} people for ${project.projectCode}${body.comments ? `: ${body.comments}` : ""}` };
        }

        case "cancel_request": {
          const removed = await tx.manpowerRequest.deleteMany({ where: { id: body.requestId, projectId: project.id, status: { not: "CONFIRMED" } } });
          return removed.count ? { audit: `Withdrew a manpower request for ${project.projectCode}` } : refuse("Confirmed people are released one by one", 409);
        }

        case "release_person": {
          const person = await tx.manpowerPerson.findFirst({ where: { requestId: body.requestId, employeeId: body.employeeId, request: { status: "CONFIRMED" } }, include: { employee: { select: { fullName: true } } } });
          if (!person) return refuse("This person is not on the project", 404);
          const lastDay = new Date(body.lastDay);
          if (lastDay > person.finishDate) return refuse("To keep somebody longer, ask HR with a new request", 409);
          if (lastDay < person.startDate) await tx.manpowerPerson.delete({ where: { id: person.id } });
          else await tx.manpowerPerson.update({ where: { id: person.id }, data: { finishDate: lastDay } });
          return { audit: `Released ${person.employee.fullName} from ${project.projectCode} after ${body.lastDay}` };
        }

        case "start_work": {
          const current = await tx.project.findUniqueOrThrow({ where: { id: project.id }, include: { ...MONEY_INCLUDE, manpowerRequests: { where: { status: "CONFIRMED" }, take: 1 } } });
          if (current.status === "IN_PROGRESS") return refuse("Work has already started", 409);
          const problem = startProblem({ hasSchedule: Boolean(schedule), hasPeople: current.manpowerRequests.length > 0, advance: projectAdvanceProblem(current) });
          if (problem) return refuse(problem, 409);
          await tx.project.update({ where: { id: project.id }, data: { status: "IN_PROGRESS" } });
          return { audit: `Started work on ${project.projectCode}` };
        }

        case "save_report": {
          if (project.status !== "IN_PROGRESS") return refuse("Start the work before you send a daily report", 409);
          if (body.date > latestToday()) return refuse("A report can't be for a day that is still to come", 400);
          if (!rights.prepare && body.date < addDays(day(new Date()), -REPORT_EDIT_DAYS)) return refuse(`Reports older than ${REPORT_EDIT_DAYS} days are corrected by the Branch Admin`, 409);
          const reportDate = new Date(body.date);

          const names = new Map((schedule?.items ?? []).map((i) => [i.activityCode || i.id, i.activityName]));
          const activities = body.activities.filter((a) => names.has(a.code)).map((a) => ({ ...a, name: names.get(a.code)! }));

          const crew = await tx.manpowerPerson.findMany({
            where: { startDate: { lte: reportDate }, finishDate: { gte: reportDate }, request: { projectId: project.id, status: "CONFIRMED" } },
            include: { employee: { select: { fullName: true, hourlyRate: true } } },
          });
          const present = new Map(body.people.map((p) => [p.employeeId, p]));
          if (present.size !== body.people.length) return refuse("Somebody is on the list twice", 400);
          const entries: Prisma.AttendanceCreateManyInput[] = [];
          for (const p of body.people) {
            const member = crew.find((c) => c.employeeId === p.employeeId);
            if (!member) return refuse("Somebody on the list is not confirmed for this project on this day. Reload the page.", 409);
            const works = p.status === "PRESENT" || p.status === "HALF_DAY";
            const time = works ? workedHours(p.timeIn, p.timeOut) : { hours: 0, overtime: 0, breakHours: 0 };
            if (!time) return refuse(`Check the arrival and departure of ${member.employee.fullName}`, 400);
            const rate = num(member.employee.hourlyRate);
            entries.push({
              companyId: ctx.companyId, projectId: project.id, employeeId: p.employeeId, workDate: reportDate, status: p.status,
              timeIn: works ? p.timeIn : null, timeOut: works ? p.timeOut : null, hoursWorked: time.hours, overtimeHours: time.overtime, breakHours: time.breakHours,
              hourlyRate: rate, labourCost: round2((time.hours + time.overtime * 1.25) * rate),
            });
          }

          const data = { workDone: body.workDone, problems: body.problems || null, activities, files: body.files as SiteFile[] as unknown as Prisma.InputJsonValue, submittedById: ctx.userId, submittedByName: ctx.userName };
          const report = await tx.dailyReport.upsert({
            where: { projectId_reportDate: { projectId: project.id, reportDate } },
            create: { ...data, companyId: ctx.companyId, projectId: project.id, reportDate },
            update: data,
          });
          // An entry that HR made or corrected no longer belongs to the report, and stays as HR left it.
          await tx.attendance.deleteMany({ where: { dailyReportId: report.id } });
          const kept = new Set((await tx.attendance.findMany({ where: { companyId: ctx.companyId, projectId: project.id, workDate: reportDate }, select: { employeeId: true } })).map((a) => a.employeeId));
          await tx.attendance.createMany({ data: entries.filter((e) => !kept.has(e.employeeId)).map((e) => ({ ...e, dailyReportId: report.id })) });
          await updateProgress(tx, project.id);
          return { audit: `Sent the daily report of ${body.date} for ${project.projectCode}`, data: { keptByHr: entries.filter((e) => kept.has(e.employeeId)).length } };
        }

        case "finish_activity": {
          const activity = schedule?.items.find((i) => (i.activityCode || i.id) === body.code);
          if (!activity) return refuse("This activity is not in the schedule that is in use", 404);
          if (project.status !== "IN_PROGRESS") return refuse("Start the work first", 409);
          if (body.finishedOn > latestToday()) return refuse("The finish day can't be in the future", 400);
          if (await tx.finishedActivity.findUnique({ where: { projectId_activityCode: { projectId: project.id, activityCode: body.code } } })) return refuse("This activity is already finished", 409);
          await tx.finishedActivity.create({ data: { projectId: project.id, activityCode: body.code, finishedOn: new Date(body.finishedOn), recordedByName: ctx.userName } });
          await updateProgress(tx, project.id);
          return { audit: `Finished "${activity.activityName}" on ${body.finishedOn} for ${project.projectCode} (planned ${day(activity.finishDate!)})` };
        }

        case "reopen_activity": {
          const removed = await tx.finishedActivity.deleteMany({ where: { projectId: project.id, activityCode: body.code } });
          if (!removed.count) return refuse("This activity is not finished", 409);
          await updateProgress(tx, project.id);
          return { audit: `Reopened activity ${body.code} of ${project.projectCode}` };
        }
      }
    });
    if (result instanceof Response) return result;
    await logAudit(ctx.companyId, ctx.userId, "UPDATE", "SiteWork", project.id, result.audit);
    return NextResponse.json({ ok: true, projectId: project.id, ...result.data });
  } catch (err) {
    return handleApiError(err);
  }
}));

/** Keeps the project's percentage in step with its activities. Without a schedule it stays as typed in. */
async function updateProgress(tx: Tx, projectId: string) {
  const project = await tx.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { schedules: { where: { status: "ACTIVE" }, include: { items: true } }, finishedActivities: true, dailyReports: { orderBy: { reportDate: "desc" }, select: { activities: true } } },
  });
  const items = project.schedules[0]?.items;
  if (!items?.length) return;
  const progress = progressByCode(project.dailyReports, project.finishedActivities);
  await tx.project.update({
    where: { id: projectId },
    data: { progressPct: projectProgress(items.map((i) => ({ startDate: day(i.startDate!), finishDate: day(i.finishDate!), progressPct: progress.get(i.activityCode || i.id) ?? 0 }))) },
  });
}
