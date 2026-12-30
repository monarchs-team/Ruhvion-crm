import { NextResponse } from "next/server";
import { logged } from "@/lib/auditLog";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit, requireTenant, type TenantContext } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { refuseOtherBranch } from "@/lib/branchScope";
import { findMember } from "@/lib/followUps";
import { canPerform } from "@/lib/permissions";
import { getOwnProjectScope } from "@/lib/projectScope";
import { followsAllTasks as seesAll, visibleTasks } from "@/lib/taskAccess";
import { deleteWithCopy } from "@/lib/recycleBin";

export const dynamic = "force-dynamic";

const refuse = (error: string, status = 403) => NextResponse.json({ error }, { status });
const isViewer = (ctx: TenantContext) => ctx.role === "VIEWER" && !ctx.isSystemAdmin;
export async function GET(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  try {
    const own = await getOwnProjectScope(ctx);
    const mayLink = canPerform(ctx.role, "projects", "view") || ctx.isSystemAdmin;
    const [tasks, members, projects] = await Promise.all([
      prisma.task.findMany({ where: { companyId: ctx.companyId, ...(await visibleTasks(ctx)) }, include: { project: { select: { projectCode: true, name: true } } }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }] }),
      prisma.membership.findMany({ where: { companyId: ctx.companyId, isActive: true, role: { not: "VIEWER" }, user: { isActive: true } }, select: { user: { select: { id: true, fullName: true } } } }),
      mayLink
        ? prisma.project.findMany({ where: { companyId: ctx.companyId, status: { notIn: ["COMPLETED", "CANCELLED"] }, ...(own ? own.project : ctx.allBranchesAccess ? {} : { branchId: { in: ctx.allowedBranchIds } }) }, select: { id: true, projectCode: true, name: true }, orderBy: { createdAt: "desc" } })
        : [],
    ]);
    return NextResponse.json({
      tasks: tasks.map((t) => ({ ...t, isMine: t.assignedUserId ? t.assignedUserId === ctx.userId : t.assignedTo?.toLowerCase() === ctx.userName.toLowerCase(), canEdit: !isViewer(ctx) && (seesAll(ctx) || t.createdById === ctx.userId), canDelete: !isViewer(ctx) && (canPerform(ctx.role, "projects", "delete") || t.createdById === ctx.userId) })),
      people: members.map((m) => m.user).sort((a, b) => a.fullName.localeCompare(b.fullName)),
      projects,
      me: ctx.userId,
      seesAll: seesAll(ctx),
      canCreate: !isViewer(ctx),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const taskInput = z.object({
  title: z.string().trim().min(2, "Write what has to be done").max(200),
  description: z.string().trim().max(2000).optional().nullable(),
  projectId: z.string().optional().nullable(),
  assignedUserId: z.string().optional().nullable(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"),
  dueDate: z.string().optional().nullable(),
});

/** Checks the project of a task, for people of another branch and for engineers of another project. */
async function refuseProject(ctx: TenantContext, projectId: string | null | undefined) {
  if (!projectId) return null;
  const elsewhere = await refuseOtherBranch(ctx, { projectId });
  if (elsewhere) return elsewhere;
  if (!ctx.isSystemAdmin && !canPerform(ctx.role, "projects", "view")) return refuse("Your role cannot link a task to a project");
  const own = await getOwnProjectScope(ctx);
  return (await prisma.project.count({ where: { id: projectId, companyId: ctx.companyId, ...own?.project } })) ? null : refuse("Project not found", 404);
}

async function postHandler(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  if (isViewer(ctx)) return refuse("Your role can only look at tasks");
  try {
    const data = taskInput.parse(await req.json());
    const wrongProject = await refuseProject(ctx, data.projectId);
    if (wrongProject) return wrongProject;
    const person = await findMember(ctx.companyId, data.assignedUserId || ctx.userId);
    if (!person) return refuse("Choose a person from this company", 400);
    const task = await prisma.task.create({
      data: {
        companyId: ctx.companyId,
        projectId: data.projectId || null,
        title: data.title,
        description: data.description || null,
        assignedTo: person.fullName,
        assignedUserId: person.id,
        createdById: ctx.userId,
        createdByName: ctx.userName,
        priority: data.priority,
        dueDate: data.dueDate ? new Date(data.dueDate) : null,
      },
    });
    await logAudit(ctx.companyId, ctx.userId, "CREATE", "Task", task.id, `Gave a task to ${person.fullName}: ${task.title}`);
    return NextResponse.json(task, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export const POST = logged(postHandler);

async function patchHandler(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  if (isViewer(ctx)) return refuse("Your role can only look at tasks");
  try {
    const body = await req.json();
    const existing = await prisma.task.findFirst({ where: { AND: [await visibleTasks(ctx)], id: String(body.id || ""), companyId: ctx.companyId } });
    if (!existing) return refuse("Task not found", 404);
    const status = body.status === undefined ? undefined : z.enum(["TODO", "IN_PROGRESS", "REVIEW", "DONE"]).parse(body.status);
    const { status: _status, id: _id, ...rest } = body;
    if (Object.keys(rest).length === 0) {
      await prisma.task.update({ where: { id: existing.id }, data: { status } });
      return NextResponse.json({ ok: true });
    }
    // The person who does the task reports how far it is. What the task says is up to the one who gave it.
    if (!seesAll(ctx) && existing.createdById !== ctx.userId) return refuse("Only the person who gave this task, or a manager, can change it");
    const data = taskInput.parse(rest);
    const wrongProject = await refuseProject(ctx, data.projectId);
    if (wrongProject) return wrongProject;
    const person = data.assignedUserId ? await findMember(ctx.companyId, data.assignedUserId) : null;
    if (data.assignedUserId && !person) return refuse("Choose a person from this company", 400);
    await prisma.task.update({
      where: { id: existing.id },
      data: {
        title: data.title,
        description: data.description || null,
        projectId: data.projectId || null,
        priority: data.priority,
        dueDate: data.dueDate ? new Date(data.dueDate) : null,
        status,
        ...(person ? { assignedTo: person.fullName, assignedUserId: person.id } : {}),
      },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export const PATCH = logged(patchHandler);

async function deleteHandler(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  if (isViewer(ctx)) return refuse("Your role can only look at tasks");
  try {
    const id = new URL(req.url).searchParams.get("id") || "";
    const existing = await prisma.task.findFirst({ where: { AND: [await visibleTasks(ctx)], id, companyId: ctx.companyId }, include: { project: { select: { branchId: true } } } });
    if (!existing) return refuse("Task not found", 404);
    if (existing.createdById !== ctx.userId && !ctx.isSystemAdmin && !canPerform(ctx.role, "projects", "delete")) return refuse("Only the person who gave this task, or an Admin, can delete it");
    await prisma.$transaction((tx) => deleteWithCopy(tx, ctx, { model: "Task", id, label: `Task: ${existing.title}`, branchId: existing.project?.branchId }));
    await logAudit(ctx.companyId, ctx.userId, "DELETE", "Task", id, `Deleted task ${existing.title}`);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export const DELETE = logged(deleteHandler);
