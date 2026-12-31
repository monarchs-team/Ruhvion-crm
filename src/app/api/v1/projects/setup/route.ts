import { NextResponse } from "next/server";
import { logged } from "@/lib/auditLog";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getBranchFilter, logAudit, requireTenant } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { canViewPrices, needsApprovalReason } from "@/lib/permissions";
import { getOwnProjectScope, projectRights } from "@/lib/projectScope";
import { canUseJob, jobsInBranch } from "@/lib/branchScope";
import { withPortfolio } from "@/lib/portfolio/record";
import { durationDays, scheduleProblem, type Activity } from "@/lib/schedule";

const refuse = (error: string, status = 403) => NextResponse.json({ error }, { status });

/** Versions that somebody still has to finish. A project has at most one. */
const OPEN = ["DRAFT", "PENDING_REVIEW", "PENDING_APPROVAL", "APPROVED", "SENT_BACK"];
const EDITABLE = ["DRAFT", "SENT_BACK"];

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "projects", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const bf = getBranchFilter(ctx, new URL(req.url).searchParams.get("branchId"));
  if ("error" in bf) return bf.error;

  try {
    const own = await getOwnProjectScope(ctx);
    const projects = await prisma.project.findMany({
      where: { companyId: ctx.companyId, ...jobsInBranch(bf.where), status: { notIn: ["COMPLETED", "CANCELLED"] }, ...(own ? { AND: [own.project] } : {}) },
      select: {
        id: true, projectCode: true, name: true, clientName: true, siteLocation: true, status: true, startDate: true, dueDate: true,
        projectEngineerId: true, readinessConfirmedAt: true, readinessConfirmedBy: true,
        projectEngineer: { select: { fullName: true } },
        schedules: { orderBy: { version: "desc" }, include: { items: { orderBy: [{ startDate: "asc" }, { activityCode: "asc" }] } } },
      },
      orderBy: { createdAt: "desc" },
    });
    const decisions = await prisma.approvalHistory.findMany({
      where: { companyId: ctx.companyId, entityType: "SCHEDULE", entityId: { in: projects.flatMap((p) => p.schedules.map((s) => s.id)) } },
      orderBy: { decidedAt: "asc" },
    });
    const showMilestones = canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);

    return NextResponse.json({
      needsReason: needsApprovalReason(ctx.role, ctx.isSystemAdmin),
      showMilestones,
      projects: projects.map(({ schedules, projectEngineer, ...p }) => {
        const can = projectRights(ctx, p);
        // A draft is only for the people who write it and check it.
        const visible = schedules.filter((s) => !EDITABLE.includes(s.status) || can.prepare || can.approve || s.preparedById === ctx.userId);
        return {
          ...p,
          projectEngineer: projectEngineer?.fullName ?? null,
          can,
          schedules: visible.map(({ items, ...s }) => ({
            ...s,
            isMine: s.preparedById === ctx.userId,
            activities: items.map((i): Activity => ({
              code: i.activityCode || i.id,
              phase: i.phase,
              name: i.activityName,
              startDate: day(i.startDate),
              finishDate: day(i.finishDate),
              ...(showMilestones ? { isInvoiceMilestone: i.isInvoiceMilestone } : {}),
            })),
            decisions: decisions
              .filter((d) => d.entityId === s.id)
              .map((d) => ({ id: d.id, by: d.approverName, decision: d.decision, note: d.comments || d.rejectionReason, at: d.decidedAt })),
          })),
        };
      }),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const activityInput = z.object({
  code: z.string().trim().max(40),
  phase: z.string().trim().max(120).default(""),
  name: z.string().trim().max(300),
  startDate: z.string(),
  finishDate: z.string(),
  isInvoiceMilestone: z.boolean().optional(),
});

const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm_readiness"), projectId: z.string().min(1), people: z.literal(true), materials: z.literal(true), timing: z.literal(true) }),
  z.object({
    action: z.literal("save_schedule"),
    projectId: z.string().min(1),
    activities: z.array(activityInput).max(300),
    reason: z.string().trim().max(1000).optional(),
    documentName: z.string().trim().max(300).optional(),
    documentUrl: z.string().trim().max(1000).optional(),
    submit: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("decide"),
    scheduleId: z.string().min(1),
    /** The step the person was looking at, so a late click can't decide the step after it. */
    status: z.enum(["PENDING_REVIEW", "PENDING_APPROVAL", "APPROVED"]),
    decision: z.enum(["APPROVE", "SEND_BACK"]),
    comments: z.string().trim().max(1000).optional(),
  }),
  z.object({ action: z.literal("withdraw"), scheduleId: z.string().min(1) }),
]);

export const PATCH = logged(withPortfolio(async (req: Request) => {
  const auth = await requireTenant(req, undefined, { module: "projects", action: "edit" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;

  try {
    const parsed = input.safeParse(await req.json());
    if (!parsed.success) {
      const readiness = parsed.error.issues.some((i) => ["people", "materials", "timing"].includes(String(i.path[0])));
      return refuse(readiness ? "Confirm people, materials and timing before you continue" : parsed.error.issues[0].message, 400);
    }
    const body = parsed.data;

    const own = await getOwnProjectScope(ctx);
    const project = await prisma.project.findFirst({
      where: {
        companyId: ctx.companyId,
        ...("projectId" in body ? { id: body.projectId } : { schedules: { some: { id: body.scheduleId } } }),
        ...(own ? { AND: [own.project] } : {}),
      },
    });
    if (!project) return refuse("Project not found", 404);
    if (!canUseJob(ctx, project.branchId)) return refuse("Branch access denied");
    if (["COMPLETED", "CANCELLED"].includes(project.status)) return refuse("This project is closed", 409);
    const can = projectRights(ctx, project);
    const done = { ok: true, projectId: project.id };

    if (body.action === "confirm_readiness") {
      if (!can.prepare && !can.lead) return refuse("The project engineer or a Branch Admin confirms that a project is ready");
      await prisma.project.update({ where: { id: project.id }, data: { readinessConfirmedAt: new Date(), readinessConfirmedBy: ctx.userName } });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Project", project.id, `Confirmed people, materials and timing for ${project.projectCode}`);
      return NextResponse.json(done);
    }

    // Two people can act on the same schedule at once, so each change runs alone and reads the current state itself.
    const locked = <T>(change: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`schedule:${project.id}`}))`;
        return change(tx);
      });

    if (body.action === "save_schedule") {
      const result = await locked(async (tx) => {
        const versions = await tx.projectSchedule.findMany({ where: { projectId: project.id }, orderBy: { version: "desc" }, include: { items: true } });
        const active = versions.find((s) => s.status === "ACTIVE");
        const open = versions.find((s) => OPEN.includes(s.status));
        if (!active && !can.prepare && !can.lead) return refuse("The project engineer or the Branch Admin prepares the first schedule");
        if (!can.prepare && !can.lead) return refuse("Only the project engineer or a Branch Admin can ask for new dates");
        if (!project.readinessConfirmedAt && !active) return refuse("Confirm that people, materials and timing are ready before you make the schedule", 409);
        if (open && !EDITABLE.includes(open.status)) return refuse(`S${open.version} is already waiting for a decision`, 409);
        if (open && !can.prepare && open.preparedById !== ctx.userId) return refuse(`${open.preparedByName} is already preparing S${open.version}`, 409);

        let activities: Activity[] = body.activities.map((a) => ({ ...a, phase: a.phase || "General" }));
        if (active && !can.prepare) {
          // An engineer proposes dates only. Names, and the invoice marks that they don't see, come from the version in use.
          const dates = new Map(activities.map((a) => [a.code, a]));
          activities = active.items.map((i) => {
            const proposed = dates.get(i.activityCode || i.id);
            return {
              code: i.activityCode || i.id, phase: i.phase, name: i.activityName, isInvoiceMilestone: i.isInvoiceMilestone,
              startDate: proposed?.startDate ?? day(i.startDate), finishDate: proposed?.finishDate ?? day(i.finishDate),
            };
          });
        }
        const problem = scheduleProblem(activities);
        if (problem) return refuse(problem, 400);
        if (active && body.submit) {
          if ((body.reason || "").length < 3) return refuse("Write why the dates change", 400);
          const line = (a: Activity) => [a.code, a.phase, a.name, a.startDate, a.finishDate, Boolean(a.isInvoiceMilestone)].join("|");
          const before = active.items.map((i) => line({ code: i.activityCode || i.id, phase: i.phase, name: i.activityName, startDate: day(i.startDate), finishDate: day(i.finishDate), isInvoiceMilestone: i.isInvoiceMilestone }));
          if (before.sort().join("\n") === activities.map(line).sort().join("\n")) return refuse("Change at least one date first", 400);
        }

        const data = {
          status: !body.submit ? "DRAFT" : can.prepare ? "PENDING_APPROVAL" : "PENDING_REVIEW",
          reason: active ? body.reason || null : null,
          documentName: body.documentName || null,
          documentUrl: body.documentUrl || null,
          preparedById: ctx.userId,
          preparedByName: ctx.userName,
          submittedAt: body.submit ? new Date() : null,
          approvedByName: null,
          approvedAt: null,
        };
        const items = {
          create: activities.map((a) => ({
            projectId: project.id,
            phase: a.phase,
            activityCode: a.code,
            activityName: a.name,
            startDate: new Date(a.startDate),
            finishDate: new Date(a.finishDate),
            durationDays: durationDays(a),
            isInvoiceMilestone: Boolean(a.isInvoiceMilestone),
          })),
        };
        const schedule = open
          ? await tx.projectSchedule.update({ where: { id: open.id }, data: { ...data, items: { deleteMany: {}, ...items } } })
          : await tx.projectSchedule.create({ data: { ...data, companyId: ctx.companyId, projectId: project.id, version: (versions[0]?.version ?? 0) + 1, items } });
        return schedule;
      });
      if (result instanceof Response) return result;
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "ProjectSchedule", result.id, `${body.submit ? "Sent" : "Saved a draft of"} schedule S${result.version} for ${project.projectCode}`);
      return NextResponse.json({ ...done, version: result.version, status: result.status });
    }

    if (body.action === "withdraw") {
      const result = await locked(async (tx) => {
        const schedule = await tx.projectSchedule.findUnique({ where: { id: body.scheduleId } });
        if (!schedule || !["DRAFT", "SENT_BACK", "PENDING_REVIEW", "PENDING_APPROVAL"].includes(schedule.status)) return refuse("This schedule can no longer be withdrawn", 409);
        if (!can.prepare && schedule.preparedById !== ctx.userId) return refuse("Only the person who prepared it can withdraw it");
        return tx.projectSchedule.delete({ where: { id: schedule.id } });
      });
      if (result instanceof Response) return result;
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "ProjectSchedule", result.id, `Withdrew schedule S${result.version} for ${project.projectCode} before it was used`);
      return NextResponse.json(done);
    }

    const sendsBack = body.decision === "SEND_BACK";
    const inPlaceOf = body.status === "PENDING_APPROVAL" ? "the approver" : "the engineer";
    const result = await locked(async (tx) => {
      const schedule = await tx.projectSchedule.findUnique({ where: { id: body.scheduleId } });
      if (!schedule || schedule.status !== body.status) return refuse("Someone has already decided this. Reload the page to see the current state.", 409);
      const allowed = body.status === "PENDING_REVIEW" ? can.prepare : body.status === "PENDING_APPROVAL" ? can.approve : can.accept;
      if (!allowed) return refuse(body.status === "APPROVED" ? "Only the project engineer accepts the schedule" : `Your role (${ctx.role}) cannot approve this schedule`);
      if (sendsBack && (body.comments || "").length < 3) return refuse("Write what needs to change", 400);
      // Reviewing a change is the Branch Admin's own step. The other two steps belong to someone else.
      const standsIn = body.status === "PENDING_APPROVAL" ? needsApprovalReason(ctx.role, ctx.isSystemAdmin) : body.status === "APPROVED" && !can.lead;
      if (!sendsBack && standsIn && (body.comments || "").length < 3) return refuse(`Write a reason, because you are deciding in place of ${inPlaceOf}`, 400);

      const now = new Date();
      // The engineer accepts S1. A later version was proposed or agreed with them, so it is used once the Manager approves it.
      // An engineer who made S1 has already agreed with it, so it is used as well.
      const fromEngineer = schedule.version > 1 || (await tx.approvalHistory.count({ where: { entityType: "SCHEDULE", entityId: schedule.id, stage: "BRANCH_REVIEW", decision: "APPROVED", decidedAt: { gte: schedule.submittedAt ?? schedule.createdAt } } })) > 0;
      const next = sendsBack ? "SENT_BACK" : body.status === "PENDING_REVIEW" ? "PENDING_APPROVAL" : body.status === "PENDING_APPROVAL" && !fromEngineer ? "APPROVED" : "ACTIVE";
      if (next === "ACTIVE") await tx.projectSchedule.updateMany({ where: { projectId: project.id, status: "ACTIVE" }, data: { status: "SUPERSEDED" } });
      await tx.approvalHistory.create({
        data: {
          companyId: ctx.companyId,
          branchId: project.branchId,
          entityType: "SCHEDULE",
          entityId: schedule.id,
          revision: schedule.version,
          stage: body.status === "PENDING_REVIEW" ? "BRANCH_REVIEW" : body.status === "PENDING_APPROVAL" ? "MANAGER" : "ENGINEER_ACCEPTANCE",
          decision: sendsBack ? "REVISION_REQUESTED" : "APPROVED",
          approverId: ctx.userId,
          approverName: ctx.userName,
          approverRole: ctx.role,
          comments: sendsBack ? null : body.comments || null,
          rejectionReason: sendsBack ? body.comments : null,
        },
      });
      return tx.projectSchedule.update({
        where: { id: schedule.id },
        data: {
          status: next,
          ...(body.status === "PENDING_APPROVAL" && !sendsBack ? { approvedByName: ctx.userName, approvedAt: now } : {}),
          ...(body.status === "APPROVED" && !sendsBack ? { acceptedByName: ctx.userName } : {}),
          ...(next === "ACTIVE" ? { activeAt: now } : {}),
        },
      });
    });
    if (result instanceof Response) return result;
    const verb = sendsBack ? "Sent back" : body.status === "APPROVED" ? "Accepted" : "Approved";
    await logAudit(ctx.companyId, ctx.userId, sendsBack ? "REJECT" : "APPROVE", "ProjectSchedule", result.id, `${verb} schedule S${result.version} for ${project.projectCode}${body.comments ? `: ${body.comments}` : ""}`);
    return NextResponse.json({ ...done, version: result.version, status: result.status });
  } catch (err) {
    return handleApiError(err);
  }
}));
