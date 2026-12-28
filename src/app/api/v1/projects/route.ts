import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { canAccessBranchRecord, getBranchFilter, logAudit, nextDocNumber, requireTenant, resolveBranchIdForWrite } from "@/lib/auth";
import { handleApiError, num, round2 } from "@/lib/api";
import { canPerform, canViewSalaries } from "@/lib/permissions";
import { shortHash } from "@/lib/portfolio/chain";
import { withPortfolio } from "@/lib/portfolio/record";
import { isPoReceived, PO_RECEIVED_WHERE } from "@/lib/portfolio/sync";

const engineerNames = {
  projectEngineer: { select: { fullName: true } },
  siteEngineer: { select: { fullName: true } },
  technicalEngineer: { select: { fullName: true } },
} as const;

export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "projects", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const { companyId } = ctx;
  const showPay = canViewSalaries(ctx.role, ctx.isSystemAdmin);
  const bf = getBranchFilter(ctx, new URL(req.url).searchParams.get("branchId"));
  if ("error" in bf) return bf.error;

  try {
    const [projects, workOrders, siteVisits, handoverQuotes, drawings, tasks, clients, employees] = await Promise.all([
      prisma.project.findMany({
        where: { companyId, ...bf.where },
        include: {
          scheduleItems: { orderBy: { startDate: "asc" } },
          expenses: { select: { totalAmount: true } },
          purchaseBills: { select: { totalAmount: true } },
          attendances: { select: { labourCost: true, hoursWorked: true } },
          stockMovements: { where: { movementType: "ISSUE_TO_PROJECT" }, select: { qty: true, unitCost: true } },
          invoices: { select: { grandTotal: true, paidAmount: true, status: true } },
          ...engineerNames,
          assignments: { include: { employee: { select: { fullName: true, designation: true } } } },
        },
        orderBy: { createdAt: "desc" },
      }),
      // Work orders made before branches were stored on them have no branch and stay visible, as they were.
      prisma.workOrder.findMany({ where: { companyId, OR: [{ branchId: null }, bf.where] }, include: { project: { select: { projectCode: true, name: true, clientName: true } } }, orderBy: { createdAt: "desc" } }),
      prisma.siteVisit.findMany({ where: { companyId, ...bf.where }, include: { workOrder: { select: { iwoNo: true, clientName: true, siteLocation: true, projectId: true } } }, orderBy: { scheduledAt: "desc" } }),
      prisma.quotation.findMany({
        where: { companyId, ...bf.where, ...PO_RECEIVED_WHERE, projects: { none: {} } },
        select: {
          id: true, quoteNo: true, companyName: true, projectName: true, subject: true, enquiryId: true, clientPoNumber: true, clientPoDate: true, confirmedAt: true, scopeIncludes: true, scopeExcludes: true, paymentTerms: true,
          enquiry: { select: { location: true, address: true, scopeOfWorks: true, projectTitle: true } },
          workOrders: { where: { status: { not: "CANCELLED" } }, orderBy: { createdAt: "asc" }, take: 1, include: { siteVisits: { where: { status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" } } } },
        },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.drawing.findMany({ where: { companyId }, include: { project: { select: { projectCode: true, name: true } }, enquiry: { select: { inquiryNo: true } } }, orderBy: { createdAt: "desc" } }),
      prisma.task.findMany({ where: { companyId }, include: { project: { select: { projectCode: true, name: true } } }, orderBy: { createdAt: "desc" } }),
      prisma.client.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      prisma.employee.findMany({ where: { companyId, isActive: true }, select: { id: true, fullName: true, designation: true }, orderBy: { fullName: "asc" } }),
    ]);

    const enrichedProjects = projects.map((p) => {
      const materialCost = p.stockMovements.reduce((s, m) => s + num(m.qty) * num(m.unitCost), 0);
      const purchaseBillCost = p.purchaseBills.reduce((s, b) => s + num(b.totalAmount), 0);
      const expenseCost = p.expenses.reduce((s, e) => s + num(e.totalAmount), 0);
      const labourCost = p.attendances.reduce((s, a) => s + num(a.labourCost), 0);
      const actualSpent = round2(materialCost + purchaseBillCost + expenseCost + labourCost);
      const billed = round2(p.invoices.filter((i) => i.status !== "VOID").reduce((s, i) => s + num(i.grandTotal), 0));
      const collected = round2(p.invoices.filter((i) => i.status !== "VOID").reduce((s, i) => s + num(i.paidAmount), 0));
      return {
        ...p,
        attendances: showPay ? p.attendances : p.attendances.map((a) => ({ hoursWorked: a.hoursWorked })),
        quotedValue: num(p.quotedValue),
        boqBudget: num(p.boqBudget),
        actualSpent,
        variance: round2(num(p.boqBudget) - actualSpent),
        costBreakdown: { materialCost, purchaseBillCost, expenseCost, labourCost },
        billed,
        collected,
      };
    });

    const portfolios = await prisma.dealPortfolio.findMany({
      where: {
        companyId,
        OR: [
          { enquiryId: { in: handoverQuotes.map((q) => q.enquiryId).filter((x): x is string => Boolean(x)) } },
          { quotationId: { in: handoverQuotes.map((q) => q.id) } },
        ],
      },
      select: { enquiryId: true, quotationId: true, genesisHash: true },
    });
    const handover = handoverQuotes.map(({ workOrders: orders, enquiryId, ...q }) => {
      const portfolio = portfolios.find((p) => (enquiryId ? p.enquiryId === enquiryId : p.quotationId === q.id));
      return { ...q, workOrder: orders[0] ?? null, portfolioHash: portfolio ? shortHash(portfolio.genesisHash) : null };
    });

    return NextResponse.json({ projects: enrichedProjects, handover, canCreateFromPo: canPerform(ctx.role, "projects", "approve"), workOrders, siteVisits, drawings, tasks, clients, employees });
  } catch (err) {
    return handleApiError(err);
  }
}

export const POST = withPortfolio(postHandler);

async function postHandler(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "projects", action: "create" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const body = await req.json();
  const entity = String(body.entity || "");

  try {
    if (entity === "project") {
      const data = z.object({
        name: z.string().min(2),
        jobType: z.enum(["PROJECT", "JOBCARD", "AMC"]).default("PROJECT"),
        clientId: z.string().optional().or(z.literal("")),
        clientName: z.string().min(2),
        siteLocation: z.string().optional(),
        quotedValue: z.coerce.number().min(0).default(0),
        boqBudget: z.coerce.number().min(0).default(0),
        startDate: z.string().optional(),
        dueDate: z.string().optional(),
      }).parse(body);

      const projectCode = await nextDocNumber(ctx.companyId, "PROJECT", "PRJ-");
      const resolvedBranch = resolveBranchIdForWrite(ctx, body.branchId || null);
      if ("error" in resolvedBranch) return resolvedBranch.error;
      const project = await prisma.project.create({
        data: {
          companyId: ctx.companyId,
          branchId: resolvedBranch.branchId,
          projectCode,
          name: data.name,
          jobType: data.jobType,
          clientId: data.clientId || null,
          clientName: data.clientName,
          siteLocation: data.siteLocation || null,
          quotedValue: data.quotedValue,
          boqBudget: data.boqBudget,
          startDate: data.startDate ? new Date(data.startDate) : null,
          dueDate: data.dueDate ? new Date(data.dueDate) : null,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Project", project.id, `Created ${project.jobType} ${project.projectCode}`);
      return NextResponse.json(project, { status: 201 });
    }

    if (entity === "schedule") {
      const data = z.object({
        projectId: z.string().min(1),
        phase: z.string().min(2),
        activityName: z.string().min(2),
        durationDays: z.coerce.number().int().min(1).default(1),
        startDate: z.string().optional(),
        finishDate: z.string().optional(),
        isInvoiceMilestone: z.boolean().optional().default(false),
      }).parse(body);

      const proj = await prisma.project.findFirst({ where: { id: data.projectId, companyId: ctx.companyId } });
      if (!proj) return NextResponse.json({ error: "Project not found" }, { status: 404 });

      const item = await prisma.projectScheduleItem.create({
        data: {
          projectId: proj.id,
          phase: data.phase,
          activityName: data.activityName,
          durationDays: data.durationDays,
          startDate: data.startDate ? new Date(data.startDate) : null,
          finishDate: data.finishDate ? new Date(data.finishDate) : null,
          isInvoiceMilestone: data.isInvoiceMilestone,
        },
      });
      return NextResponse.json(item, { status: 201 });
    }

    if (entity === "work_order") {
      const data = z.object({
        projectId: z.string().min(1),
        assignedTo: z.string().optional(),
        clientPoNumber: z.string().optional(),
        commenceDate: z.string().optional(),
        completionDate: z.string().optional(),
        siteLocation: z.string().optional(),
        paymentTerm: z.string().optional(),
        scopeOfWorks: z.string().optional(),
        exclusions: z.string().optional(),
      }).parse(body);

      const proj = await prisma.project.findFirst({ where: { id: data.projectId, companyId: ctx.companyId } });
      if (!proj) return NextResponse.json({ error: "Project not found" }, { status: 404 });

      const iwoNo = await nextDocNumber(ctx.companyId, "WORK_ORDER", "IWO-");
      const wo = await prisma.workOrder.create({
        data: {
          companyId: ctx.companyId,
          iwoNo,
          projectId: proj.id,
          assignedTo: data.assignedTo || null,
          clientPoNumber: data.clientPoNumber || null,
          commenceDate: data.commenceDate ? new Date(data.commenceDate) : null,
          completionDate: data.completionDate ? new Date(data.completionDate) : null,
          siteLocation: data.siteLocation || proj.siteLocation || null,
          paymentTerm: data.paymentTerm || null,
          scopeOfWorks: data.scopeOfWorks || null,
          exclusions: data.exclusions || null,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "WorkOrder", wo.id, `Issued work order ${wo.iwoNo}`);
      return NextResponse.json(wo, { status: 201 });
    }

    // First work order for a received client PO. The project does not exist yet.
    if (entity === "po_work_order") {
      const data = z.object({
        quotationId: z.string().min(1),
        assignedTo: z.string().optional(),
        commenceDate: z.string().optional(),
        completionDate: z.string().optional(),
        siteLocation: z.string().optional(),
        paymentTerm: z.string().optional(),
        scopeOfWorks: z.string().trim().min(2, "Scope of works is required"),
        exclusions: z.string().optional(),
      }).parse(body);

      const quote = await prisma.quotation.findFirst({ where: { id: data.quotationId, companyId: ctx.companyId } });
      if (!quote) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, quote.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (!isPoReceived(quote)) return NextResponse.json({ error: "Record the client's purchase order before creating a work order" }, { status: 409 });

      const iwoNo = await nextDocNumber(ctx.companyId, "WORK_ORDER", "IWO-");
      const wo = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`handover:${quote.id}`}))`;
        const already = await tx.workOrder.findFirst({ where: { quotationId: quote.id, status: { not: "CANCELLED" } } });
        const project = await tx.project.findFirst({ where: { quotationId: quote.id } });
        if (already || project) return null;
        return tx.workOrder.create({
          data: {
            companyId: ctx.companyId,
            branchId: quote.branchId,
            iwoNo,
            quotationId: quote.id,
            clientName: quote.companyName,
            clientPoNumber: quote.clientPoNumber,
            poDate: quote.clientPoDate,
            assignedTo: data.assignedTo || null,
            commenceDate: data.commenceDate ? new Date(data.commenceDate) : null,
            completionDate: data.completionDate ? new Date(data.completionDate) : null,
            siteLocation: data.siteLocation || null,
            paymentTerm: data.paymentTerm || null,
            scopeOfWorks: data.scopeOfWorks,
            exclusions: data.exclusions || null,
            status: "ISSUED",
          },
        });
      });
      if (!wo) return NextResponse.json({ error: "This purchase order already has its first work order" }, { status: 409 });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "WorkOrder", wo.id, `Issued first work order ${wo.iwoNo} for ${quote.quoteNo}`);
      return NextResponse.json(wo, { status: 201 });
    }

    if (entity === "site_visit") {
      const data = z.object({
        workOrderId: z.string().min(1),
        visitorName: z.string().trim().min(2, "Choose who will visit the site"),
        scheduledAt: z.string().min(4, "Choose a visit date"),
        notes: z.string().optional(),
      }).parse(body);

      const wo = await prisma.workOrder.findFirst({ where: { id: data.workOrderId, companyId: ctx.companyId } });
      if (!wo) return NextResponse.json({ error: "Work order not found" }, { status: 404 });
      if (wo.branchId && !canAccessBranchRecord(ctx, wo.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const open = await prisma.siteVisit.findFirst({ where: { workOrderId: wo.id, status: "SCHEDULED" } });
      if (open) return NextResponse.json({ error: `Site visit ${open.visitNo} is already scheduled for this work order` }, { status: 409 });

      const visitNo = await nextDocNumber(ctx.companyId, "SITE_VISIT", "SV-");
      const visit = await prisma.siteVisit.create({
        data: {
          companyId: ctx.companyId,
          branchId: wo.branchId,
          visitNo,
          workOrderId: wo.id,
          visitorName: data.visitorName,
          scheduledAt: new Date(data.scheduledAt),
          notes: data.notes || null,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "SiteVisit", visit.id, `Scheduled site visit ${visit.visitNo} for ${wo.iwoNo}`);
      return NextResponse.json(visit, { status: 201 });
    }

    if (entity === "project_from_work_order") {
      if (!canPerform(ctx.role, "projects", "approve")) {
        return NextResponse.json({ error: `Your role (${ctx.role}) cannot create a project from a purchase order` }, { status: 403 });
      }
      const data = z.object({
        workOrderId: z.string().min(1),
        name: z.string().trim().min(2, "Project name is required"),
        jobType: z.enum(["PROJECT", "JOBCARD", "AMC"]).default("PROJECT"),
        siteLocation: z.string().optional(),
        startDate: z.string().optional(),
        dueDate: z.string().optional(),
        projectEngineerId: z.string().min(1, "Choose a project engineer"),
        siteEngineerId: z.string().min(1, "Choose a site engineer"),
        technicalEngineerId: z.string().min(1, "Choose a technical engineer"),
      }).parse(body);

      const wo = await prisma.workOrder.findFirst({
        where: { id: data.workOrderId, companyId: ctx.companyId },
        include: { quotation: { include: { enquiry: true, estimation: { select: { grandTotal: true } } } }, siteVisits: { where: { status: "COMPLETED" }, orderBy: [{ visitedAt: "desc" }, { updatedAt: "desc" }], take: 1 } },
      });
      const quote = wo?.quotation;
      if (!wo || !quote) return NextResponse.json({ error: "Work order not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, quote.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (!isPoReceived(quote)) return NextResponse.json({ error: "The client's purchase order is no longer marked as received" }, { status: 409 });
      if (!wo.siteVisits[0]?.readyToStart) {
        return NextResponse.json({ error: "Complete a site visit that confirms the site is ready before creating the project" }, { status: 409 });
      }

      const roles = [
        [data.projectEngineerId, "Project Engineer"],
        [data.siteEngineerId, "Site Engineer"],
        [data.technicalEngineerId, "Technical Engineer"],
      ] as const;
      const engineerIds = [...new Set(roles.map(([id]) => id))];
      const found = await prisma.employee.count({ where: { companyId: ctx.companyId, isActive: true, id: { in: engineerIds } } });
      if (found !== engineerIds.length) return NextResponse.json({ error: "One of the chosen engineers is not an active employee" }, { status: 400 });

      const projectCode = await nextDocNumber(ctx.companyId, "PROJECT", "PRJ-");
      const project = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`handover:${quote.id}`}))`;
        if (await tx.project.findFirst({ where: { quotationId: quote.id } })) return null;

        const client =
          (quote.clientId && { id: quote.clientId }) ||
          (await tx.client.findFirst({ where: { companyId: ctx.companyId, name: quote.companyName }, select: { id: true } })) ||
          (await tx.client.create({
            data: {
              companyId: ctx.companyId,
              name: quote.companyName,
              phone: quote.enquiry?.pocMobile || "N/A",
              email: quote.enquiry?.pocEmail || null,
              location: quote.enquiry?.location || null,
              address: quote.enquiry?.address || null,
              createdByName: ctx.userName,
            },
            select: { id: true },
          }));

        const created = await tx.project.create({
          data: {
            companyId: ctx.companyId,
            branchId: quote.branchId,
            projectCode,
            name: data.name,
            jobType: data.jobType,
            clientId: client.id,
            quotationId: quote.id,
            clientName: quote.companyName,
            siteLocation: data.siteLocation || wo.siteLocation,
            startDate: data.startDate ? new Date(data.startDate) : wo.commenceDate,
            dueDate: data.dueDate ? new Date(data.dueDate) : wo.completionDate,
            quotedValue: quote.grandTotal,
            boqBudget: quote.estimation?.grandTotal ?? quote.subtotal,
            projectEngineerId: data.projectEngineerId,
            siteEngineerId: data.siteEngineerId,
            technicalEngineerId: data.technicalEngineerId,
            assignments: {
              create: engineerIds.map((employeeId) => ({
                companyId: ctx.companyId,
                employeeId,
                roleOnJob: roles.filter(([id]) => id === employeeId).map(([, role]) => role).join(", "),
              })),
            },
          },
        });
        await tx.workOrder.update({ where: { id: wo.id }, data: { projectId: created.id } });
        await tx.quotation.update({ where: { id: quote.id }, data: { clientId: client.id, clientStage: "CONFIRMED", confirmedAt: quote.confirmedAt ?? new Date() } });
        if (quote.enquiryId) await tx.enquiry.update({ where: { id: quote.enquiryId }, data: { status: "CONVERTED", clientId: client.id } });
        return created;
      });
      if (!project) return NextResponse.json({ error: "A project already exists for this purchase order" }, { status: 409 });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Project", project.id, `Created ${project.projectCode} from ${quote.quoteNo} and ${wo.iwoNo}`);
      return NextResponse.json(project, { status: 201 });
    }

    if (entity === "drawing") {
      const data = z.object({
        projectId: z.string().optional().or(z.literal("")),
        enquiryId: z.string().optional().or(z.literal("")),
        label: z.string().min(2),
        url: z.string().min(4),
        version: z.string().default("v1"),
      }).parse(body);

      const drawing = await prisma.drawing.create({
        data: {
          companyId: ctx.companyId,
          projectId: data.projectId || null,
          enquiryId: data.enquiryId || null,
          label: data.label,
          url: data.url,
          version: data.version,
          addedBy: ctx.userName,
        },
      });
      return NextResponse.json(drawing, { status: 201 });
    }

    if (entity === "task") {
      const data = z.object({
        projectId: z.string().optional().or(z.literal("")),
        title: z.string().min(2),
        description: z.string().optional(),
        assignedTo: z.string().optional(),
        priority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"),
        dueDate: z.string().optional(),
      }).parse(body);

      const task = await prisma.task.create({
        data: {
          companyId: ctx.companyId,
          projectId: data.projectId || null,
          title: data.title,
          description: data.description || null,
          assignedTo: data.assignedTo || ctx.userName,
          priority: data.priority,
          dueDate: data.dueDate ? new Date(data.dueDate) : null,
        },
      });
      return NextResponse.json(task, { status: 201 });
    }

    if (entity === "assign") {
      const data = z.object({
        projectId: z.string().min(1),
        employeeId: z.string().min(1),
        roleOnJob: z.string().optional(),
      }).parse(body);

      const proj = await prisma.project.findFirst({ where: { id: data.projectId, companyId: ctx.companyId } });
      const emp = await prisma.employee.findFirst({ where: { id: data.employeeId, companyId: ctx.companyId } });
      if (!proj || !emp) return NextResponse.json({ error: "Project or Employee not found" }, { status: 404 });

      const assignment = await prisma.projectAssignment.upsert({
        where: { projectId_employeeId: { projectId: proj.id, employeeId: emp.id } },
        create: { companyId: ctx.companyId, projectId: proj.id, employeeId: emp.id, roleOnJob: data.roleOnJob || emp.designation },
        update: { roleOnJob: data.roleOnJob || emp.designation },
      });
      return NextResponse.json(assignment, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}

export const PATCH = withPortfolio(patchHandler);

async function patchHandler(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "projects", action: "edit" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const body = await req.json();
  const entity = String(body.entity || "");
  const id = String(body.id || "");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  try {
    if (entity === "project" || entity === "project_update") {
      const existing = await prisma.project.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Project not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const data: Record<string, unknown> = {};
      if (body.name) data.name = String(body.name);
      if (body.jobType) data.jobType = String(body.jobType);
      if (body.clientName) data.clientName = String(body.clientName);
      if (body.siteLocation !== undefined) data.siteLocation = String(body.siteLocation || "");
      if (body.quotedValue !== undefined) data.quotedValue = num(body.quotedValue);
      if (body.boqBudget !== undefined) data.boqBudget = num(body.boqBudget);
      for (const key of ["projectEngineerId", "siteEngineerId", "technicalEngineerId"] as const) {
        if (body[key] === undefined) continue;
        const employeeId = String(body[key] || "");
        if (employeeId && !(await prisma.employee.count({ where: { id: employeeId, companyId: ctx.companyId } }))) {
          return NextResponse.json({ error: "Engineer not found" }, { status: 400 });
        }
        data[key] = employeeId || null;
      }
      if (body.status) data.status = String(body.status);
      if (body.progressPct !== undefined) data.progressPct = Math.min(100, Math.max(0, Number(body.progressPct)));
      await prisma.project.update({ where: { id: existing.id }, data });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Project", id, `Updated project ${id}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "task" || entity === "task_status") {
      const data: Record<string, unknown> = {};
      if (body.title) data.title = String(body.title);
      if (body.assignedTo !== undefined) data.assignedTo = String(body.assignedTo || "");
      if (body.priority) data.priority = String(body.priority);
      if (body.dueDate !== undefined) data.dueDate = body.dueDate ? new Date(body.dueDate) : null;
      if (body.status) data.status = String(body.status);
      const updated = await prisma.task.updateMany({ where: { id, companyId: ctx.companyId }, data });
      if (updated.count === 0) return NextResponse.json({ error: "Task not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (entity === "site_visit" || entity === "site_visit_complete") {
      const existing = await prisma.siteVisit.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Site visit not found" }, { status: 404 });
      if (existing.branchId && !canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (existing.status !== "SCHEDULED") return NextResponse.json({ error: "This site visit is already closed" }, { status: 409 });

      if (entity === "site_visit_complete") {
        const data = z.object({
          visitedAt: z.string().min(4, "Visit date is required"),
          siteConditions: z.string().optional(),
          measurements: z.string().optional(),
          findings: z.string().trim().min(2, "Write what was found on site"),
          readyToStart: z.boolean(),
        }).parse(body);
        await prisma.siteVisit.update({
          where: { id: existing.id },
          data: {
            visitedAt: new Date(data.visitedAt),
            siteConditions: data.siteConditions || null,
            measurements: data.measurements || null,
            findings: data.findings,
            readyToStart: data.readyToStart,
            recordedBy: ctx.userName,
            status: "COMPLETED",
          },
        });
        await logAudit(ctx.companyId, ctx.userId, "UPDATE", "SiteVisit", existing.id, `Completed site visit ${existing.visitNo}: ${data.readyToStart ? "ready to start" : "not ready"}`);
        return NextResponse.json({ ok: true });
      }

      const data = z.object({
        visitorName: z.string().trim().min(2).optional(),
        scheduledAt: z.string().min(4).optional(),
        notes: z.string().optional(),
        status: z.literal("CANCELLED").optional(),
      }).parse(body);
      await prisma.siteVisit.update({
        where: { id: existing.id },
        data: {
          visitorName: data.visitorName,
          scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : undefined,
          notes: data.notes,
          status: data.status,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "SiteVisit", existing.id, `${data.status ? "Cancelled" : "Updated"} site visit ${existing.visitNo}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "work_order" || entity === "work_order_status") {
      const existing = await prisma.workOrder.findFirst({ where: { id, companyId: ctx.companyId }, select: { branchId: true } });
      if (!existing) return NextResponse.json({ error: "Work order not found" }, { status: 404 });
      if (existing.branchId && !canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const data: Record<string, unknown> = {};
      if (body.clientPoNumber !== undefined) data.clientPoNumber = String(body.clientPoNumber || "");
      if (body.assignedTo !== undefined) data.assignedTo = String(body.assignedTo || "");
      if (body.scopeOfWorks !== undefined) data.scopeOfWorks = String(body.scopeOfWorks || "");
      if (body.status) data.status = String(body.status);
      const updated = await prisma.workOrder.updateMany({ where: { id, companyId: ctx.companyId }, data });
      if (updated.count === 0) return NextResponse.json({ error: "Work order not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (entity === "drawing") {
      const updated = await prisma.drawing.updateMany({
        where: { id, companyId: ctx.companyId },
        data: {
          label: body.label ? String(body.label) : undefined,
          url: body.url ? String(body.url) : undefined,
          version: body.version ? String(body.version) : undefined,
        },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Drawing not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unsupported patch entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}

export const DELETE = withPortfolio(deleteHandler);

async function deleteHandler(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "projects", action: "delete" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const url = new URL(req.url);
  const entity = url.searchParams.get("entity") || "";
  const id = url.searchParams.get("id") || "";
  if (!entity || !id) return NextResponse.json({ error: "entity and id are required" }, { status: 400 });

  try {
    if (entity === "project") {
      const existing = await prisma.project.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Project not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await prisma.project.delete({ where: { id: existing.id } });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Project", id, `Deleted project ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "work_order") {
      const existing = await prisma.workOrder.findFirst({ where: { id, companyId: ctx.companyId }, select: { branchId: true } });
      if (!existing) return NextResponse.json({ error: "Work order not found" }, { status: 404 });
      if (existing.branchId && !canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await prisma.workOrder.delete({ where: { id } });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "WorkOrder", id, `Deleted work order ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "drawing") {
      const del = await prisma.drawing.deleteMany({ where: { id, companyId: ctx.companyId } });
      if (del.count === 0) return NextResponse.json({ error: "Drawing not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }
    if (entity === "task") {
      const del = await prisma.task.deleteMany({ where: { id, companyId: ctx.companyId } });
      if (del.count === 0) return NextResponse.json({ error: "Task not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unsupported delete entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}
