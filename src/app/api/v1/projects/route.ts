import { after, NextResponse } from "next/server";
import { logged } from "@/lib/auditLog";
import { z } from "zod";
import { prepareAssignments, sendAssignments } from "@/lib/assignmentEmail";
import { prisma } from "@/lib/prisma";
import { canAccessBranchRecord, getBranchFilter, logAudit, nextDocNumber, requireTenant, resolveBranchIdForWrite } from "@/lib/auth";
import { handleApiError, num, round2 } from "@/lib/api";
import { canApproveQuotation, canViewCosts, canPerform, canPrepareSchedule, canViewPrices, canViewSalaries } from "@/lib/permissions";
import { getOwnProjectScope, projectRights } from "@/lib/projectScope";
import { inspectionScope, latestScope, readScope } from "@/lib/jobScope";
import { isStandardScope } from "@/lib/quoteTemplates";
import { branchOfJob, canUseJob, drawingsInBranch, jobsInBranch, refuseOtherBranch } from "@/lib/branchScope";
import { deleteWithCopy } from "@/lib/recycleBin";
import { hideCosts, hidePrices } from "@/lib/redact";
import { billingStates, MONEY_INCLUDE, projectAdvanceProblem, projectTotals } from "@/lib/projectCosts";
import { projectNext, projectStage } from "@/lib/projectStage";
import { startProblem, validRange } from "@/lib/siteWork";
import { saveManpowerRequest } from "@/lib/manpower";
import { initiationText } from "@/lib/initiation";
import { durationDays, scheduleProblem } from "@/lib/schedule";
import { answerDate, dateWaitsFor, proposeDate } from "@/lib/visitDate";
import { handoverStage, visitStage } from "@/lib/handoverStage";
import { withPortfolio } from "@/lib/portfolio/record";
import { isPoReceived, isSupplierCopy, jobKey, PO_RECEIVED_WHERE } from "@/lib/clientPo";
import { deselectOthers, hasOtherReceivedPo, oneCardPerJob, otherHasWork, overallQuotes } from "@/lib/jobPo";

const ENGINEER_KEYS = ["projectEngineerId", "siteEngineerId", "technicalEngineerId"] as const;

/** Ensures every active Project Engineer / Engineer login has a linked Employee row so they appear in site/work-order dropdowns. */
async function ensureEngineerEmployees(companyId: string): Promise<void> {
  const members = await prisma.membership.findMany({
    where: { companyId, isActive: true, role: { in: ["PROJECT_ENGINEER", "ENGINEER"] }, user: { isActive: true } },
    include: { user: { select: { id: true, fullName: true, email: true, phone: true } } },
  });
  for (const m of members) {
    const extra = (m.extraAccess && typeof m.extraAccess === "object" && !Array.isArray(m.extraAccess)
      ? m.extraAccess
      : {}) as Record<string, unknown>;
    if (typeof extra.linkedEmployeeId === "string" && extra.linkedEmployeeId) continue;

    let emp = await prisma.employee.findFirst({
      where: {
        companyId,
        isActive: true,
        OR: [
          { email: m.user.email },
          { fullName: { equals: m.user.fullName, mode: "insensitive" } },
        ],
      },
      select: { id: true },
    });
    if (!emp) {
      const empCode = await nextDocNumber(companyId, "EMPLOYEE", "EMP-");
      emp = await prisma.employee.create({
        data: {
          companyId,
          empCode,
          fullName: m.user.fullName,
          designation: m.role === "PROJECT_ENGINEER" ? "PROJECT ENGINEER" : "ENGINEER",
          department: "Projects",
          email: m.user.email,
          phone: m.user.phone || "",
          isActive: true,
        },
        select: { id: true },
      });
    }
    await prisma.membership.update({
      where: { id: m.id },
      data: { extraAccess: { ...extra, linkedEmployeeId: emp.id } },
    });
  }
}

async function areActiveEmployees(companyId: string, ids: string[]): Promise<boolean> {
  const unique = [...new Set(ids)];
  return (await prisma.employee.count({ where: { companyId, isActive: true, id: { in: unique } } })) === unique.length;
}

/** What a Project Engineer may do here. Everything else in Projects stays with managers and admins. */
const ENGINEER_POST = ["drawing", "project_from_work_order"];
const ENGINEER_PATCH = ["site_visit_complete", "site_visit_date", "project_update", "drawing"];

/** Stops the whole job order when somebody of the team is busy, so nothing is half created. */
class TeamNotFree extends Error {}

const refuse = (error: string, status = 403) => NextResponse.json({ error }, { status });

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
    await ensureEngineerEmployees(companyId);
    const own = await getOwnProjectScope(ctx);
    const [projects, workOrders, siteVisits, handoverQuotes, drawings, clients, employees, waitingQuotes] = await Promise.all([
      prisma.project.findMany({
        where: { companyId, ...jobsInBranch(bf.where), ...(own ? { AND: [own.project] } : {}) },
        include: {
          ...MONEY_INCLUDE,
          attendances: { select: { labourCost: true, hoursWorked: true } },
          manpowerRequests: { select: { status: true } },
          invoices: { select: { grandTotal: true, paidAmount: true, status: true } },
          ...engineerNames,
          schedules: { where: { status: { not: "SUPERSEDED" } }, select: { version: true, status: true } },
          assignments: { include: { employee: { select: { fullName: true, designation: true } } } },
        },
        orderBy: { createdAt: "desc" },
      }),
      // Work orders made before branches were stored on them have no branch and stay visible, as they were.
      prisma.workOrder.findMany({ where: { companyId, ...jobsInBranch(bf.where), ...(own ? { AND: [own.workOrder] } : {}) }, include: { project: { select: { id: true, projectCode: true, name: true, clientName: true } }, siteVisits: { orderBy: { createdAt: "desc" } } }, orderBy: { createdAt: "desc" } }),
      prisma.siteVisit.findMany({ where: { companyId, ...jobsInBranch(bf.where), ...(own ? { workOrder: own.workOrder } : {}) }, include: { workOrder: { select: { iwoNo: true, clientName: true, siteLocation: true, projectId: true } } }, orderBy: { scheduledAt: "desc" } }),
      prisma.quotation.findMany({
        where: {
          companyId,
          ...(Object.keys(bf.where).length ? { AND: [{ OR: [{ branchId: null }, bf.where] }, PO_RECEIVED_WHERE] } : PO_RECEIVED_WHERE),
          ...(own ? { workOrders: { some: { status: { not: "CANCELLED" }, ...own.workOrder } } } : {}),
          // An older project can have a work order that isn't linked to its quotation. Its PO is not waiting any more.
          projects: { none: {} },
        },
        select: {
          id: true, quoteNo: true, companyName: true, projectName: true, subject: true, grandTotal: true, enquiryId: true, estimationId: true, clientPoNumber: true, clientPoDate: true, clientPoUrl: true, confirmedAt: true, scopeIncludes: true, scopeExcludes: true, paymentTerms: true, termsConditions: true,
          enquiry: { select: { location: true, address: true, scopeOfWorks: true, projectTitle: true, inspections: { where: { status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" }, take: 1, select: { status: true, findings: true, clientConfirmedScope: true } } } },
          estimation: { select: { notes: true, bor: { select: { notes: true } } } },
          workOrders: { where: { status: { not: "CANCELLED" } }, orderBy: { createdAt: "asc" }, take: 1, include: { siteVisits: { where: { status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" } } } },
        },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.drawing.findMany({ where: { companyId, ...drawingsInBranch(ctx), ...(own ? { project: own.project } : {}) }, include: { project: { select: { projectCode: true, name: true } }, enquiry: { select: { inquiryNo: true } } }, orderBy: { createdAt: "desc" } }),
      prisma.client.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      prisma.employee.findMany({ where: { companyId, isActive: true }, select: { id: true, fullName: true, designation: true }, orderBy: { fullName: "asc" } }),
      // Sent to the client, but the PO is not in or not verified yet. Engineers come in after the work order.
      own ? [] : prisma.quotation.findMany({
        where: { companyId, ...(Object.keys(bf.where).length ? { AND: [{ OR: [{ branchId: null }, bf.where] }] } : {}), clientStage: "SENT", poStatus: { in: ["NONE", "AWAITING_PO", "TO_VERIFY"] }, projects: { none: {} } },
        select: { id: true, quoteNo: true, companyName: true, projectName: true, subject: true, enquiryId: true, estimationId: true, approvalStatus: true, poStatus: true, sentAt: true, sentOffline: true, sentNote: true, clientPoNumber: true },
        orderBy: { updatedAt: "desc" },
      }),
    ]);

    const showPrices = canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);
    const showCosts = canViewCosts(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);
    const enrichedProjects = projects.map((p) => {
      const billed = round2(p.invoices.filter((i) => i.status !== "VOID").reduce((s, i) => s + num(i.grandTotal), 0));
      const collected = round2(p.invoices.filter((i) => i.status !== "VOID").reduce((s, i) => s + num(i.paidAmount), 0));
      // The rows behind the totals stay on the server. The money pages have them for people who may read them.
      const { quotation: _quotation, expenses: _expenses, purchaseBills: _bills, stockMovements: _stock, budgetRequests: _requests, billingStages: _stages, finishedActivities: _finished, invoices: _invoices, manpowerRequests, attendances, ...rest } = p;
      const state = { status: p.status, readinessChecked: Boolean(p.readinessConfirmedAt), schedules: p.schedules, hasPeople: manpowerRequests.some((r) => r.status === "CONFIRMED"), advanceMissing: Boolean(projectAdvanceProblem(p)) };
      return {
        ...rest,
        next: projectNext({ ...state, peopleAsked: manpowerRequests.some((r) => r.status === "PENDING"), can: { ...projectRights(ctx, p), confirmPeople: ctx.isSystemAdmin || canPerform(ctx.role, "workforce", "approve") } }),
        stage: projectStage({ ...state, owed: showPrices && (round2(billed - collected) > 0 || billingStates(p).some((s) => s.state !== "PAID")) }),
        attendances: showPay ? p.attendances : p.attendances.map((a) => ({ hoursWorked: a.hoursWorked })),
        schedules: p.schedules.filter((v) => v.status === "ACTIVE"),
        quotedValue: num(p.quotedValue),
        boqBudget: num(p.boqBudget),
        ...projectTotals(p),
        billed,
        collected,
      };
    });

    const handover = (await oneCardPerJob(companyId, handoverQuotes)).map(({ quote: { workOrders: orders, enquiryId: _enquiry, estimationId: _estimation, grandTotal: _total, estimation, enquiry, ...q }, choices }) => {
      const { inspections, ...site } = enquiry ?? { inspections: [] };
      return {
        ...q,
        enquiry: enquiry && site,
        // The scope for the work order: the quotation's own, or the one from the steps before it.
        jobScope: latestScope(isStandardScope(q.scopeIncludes) ? "" : q.scopeIncludes, readScope(estimation?.notes), readScope(estimation?.bor?.notes), inspectionScope(inspections[0]), enquiry?.scopeOfWorks, q.scopeIncludes),
        choices: choices.map((c) => ({ id: c.id, quoteNo: c.quoteNo, subject: c.subject, clientPoNumber: c.clientPoNumber, grandTotal: num(c.grandTotal) })),
        workOrder: orders[0] ?? null,
      };
    });

    const received = await prisma.quotation.findMany({ where: { companyId, AND: [PO_RECEIVED_WHERE] }, select: { id: true, enquiryId: true, estimationId: true, subject: true } });
    // A supplier's copy is never at the client, and gives way as soon as the overall quotation has a PO to verify.
    const overall = await overallQuotes(companyId, [...waitingQuotes, ...received].map((q) => q.estimationId));
    const overallWithPo = overall.filter((q) => q.poStatus === "TO_VERIFY");
    const receivedJobs = new Set(received.filter((q) => !isSupplierCopy(q, overallWithPo)).map(jobKey));
    const waitingJobs = new Map<string, (typeof waitingQuotes)[number][]>();
    for (const q of waitingQuotes) if (!receivedJobs.has(jobKey(q)) && !isSupplierCopy(q, overall)) waitingJobs.set(jobKey(q), [...(waitingJobs.get(jobKey(q)) ?? []), q]);
    const waiting = [...waitingJobs.values()].map((job) => {
      const { enquiryId: _enquiry, estimationId: _estimation, ...first } = job.find((q) => q.poStatus === "TO_VERIFY") ?? job[0];
      return { ...first, stage: handoverStage(first), otherQuotes: job.filter((q) => q.id !== first.id).map((q) => q.quoteNo) };
    });
    const stageOfProject = new Map(enrichedProjects.map((p) => [p.id, p.stage]));

    const priced = <T,>(value: T): T => (showPrices ? value : hidePrices(value));
    return NextResponse.json({
      showPrices,
      projects: showPrices && !showCosts ? hideCosts(enrichedProjects) : priced(enrichedProjects),
      handover: priced(handover.map((h) => ({ ...h, stage: handoverStage({ poNumber: h.clientPoNumber, workOrder: h.workOrder }) }))),
      waiting,
      canChoosePo: canApproveQuotation(ctx.role, ctx.isSystemAdmin),
      canCreateFromPo: canPerform(ctx.role, "projects", "approve"),
      workOrders: priced(workOrders.map(({ siteVisits: visits, ...w }) => ({ ...w, visitNo: visits.find((v) => v.status !== "CANCELLED")?.visitNo ?? null, stage: (w.projectId && stageOfProject.get(w.projectId)) || handoverStage({ workOrder: { status: w.status, siteVisits: visits } }) }))),
      siteVisits: siteVisits.map((v) => ({ ...v, stage: v.workOrder.projectId && v.status === "COMPLETED" ? "Visit verified" : visitStage(v) })),
      drawings,
      clients: own ? [] : clients,
      employees,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export const POST = logged(withPortfolio(postHandler));

async function postHandler(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "projects", action: "create" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const body = await req.json();
  const entity = String(body.entity || "");

  try {
    const elsewhere = await refuseOtherBranch(ctx, { projectId: body.projectId });
    if (elsewhere) return elsewhere;
    if (typeof body.enquiryId === "string" && body.enquiryId) {
      const enquiry = await prisma.enquiry.findFirst({ where: { id: body.enquiryId, companyId: ctx.companyId }, select: { branchId: true } });
      if (!enquiry) return refuse("Enquiry not found", 404);
      if (!canAccessBranchRecord(ctx, enquiry.branchId)) return refuse("Branch access denied");
    }
    const own = await getOwnProjectScope(ctx);
    if (own) {
      if (!ENGINEER_POST.includes(entity)) return refuse("A Project Engineer can add drawings and create the job order of their own work orders");
      if (entity === "project_from_work_order" && !(await prisma.workOrder.count({ where: { id: String(body.workOrderId || ""), companyId: ctx.companyId, projectEngineerId: ctx.extraAccess.linkedEmployeeId || "none", AND: [own.workOrder] } }))) {
        return refuse("The project engineer of this work order creates the job order");
      }
      const projectId = String(body.projectId || "");
      if (entity === "drawing" && (!projectId || body.enquiryId)) return refuse("Choose one of your projects for this drawing", 400);
      if (projectId && !(await prisma.project.count({ where: { id: projectId, companyId: ctx.companyId, ...own.project } }))) {
        return refuse("You can only work on your own projects");
      }
    }

    if (entity === "project") {
      return NextResponse.json(
        { error: "Direct project initiation is disabled. Follow: PO Received → Work Order → Site Visits → Project Craft." },
        { status: 400 },
      );
    }

    if (entity === "work_order") {
      return NextResponse.json(
        { error: "Direct work order creation is disabled. Start Work Order from Received POs." },
        { status: 400 },
      );
    }

    // First work order for a received client PO. The project does not exist yet.
    if (entity === "po_work_order") {
      const data = z.object({
        quotationId: z.string().min(1),
        assignedTo: z.string().optional(),
        engineerName: z.string().optional(),
        clientName: z.string().optional(),
        projectDetails: z.string().optional(),
        clientPoNumber: z.string().optional(),
        clientPoUrl: z.string().optional(),
        poDate: z.string().optional(),
        commenceDate: z.string().optional(),
        completionDate: z.string().optional(),
        siteLocation: z.string().optional(),
        paymentTerm: z.string().optional(),
        scopeOfWorks: z.string().trim().min(2, "Scope of works is required"),
        exclusions: z.string().optional(),
        terms: z.string().optional(),
        termsFileUrl: z.string().optional(),
        workLines: z.string().optional(),
      }).parse(body);

      const quote = await prisma.quotation.findFirst({ where: { id: data.quotationId, companyId: ctx.companyId } });
      if (!quote) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canUseJob(ctx, quote.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (isPoReceived(quote) && !quote.clientPoNumber) return NextResponse.json({ error: "Submit the client's PO in CRM & Sales, PO, before creating a work order" }, { status: 409 });
      if (!isPoReceived(quote)) return NextResponse.json({ error: quote.poStatus === "TO_VERIFY" ? "The Manager still has to verify the client's purchase order" : "Record the client's purchase order before creating a work order" }, { status: 409 });
      if (await otherHasWork(quote)) return NextResponse.json({ error: "Work already started on another quotation of this job. One job has one PO." }, { status: 409 });
      if (await hasOtherReceivedPo(quote)) return NextResponse.json({ error: "This job has more than one received PO. Choose the real one first." }, { status: 409 });

      const branchId = await branchOfJob(ctx, quote.branchId);
      const iwoNo = await nextDocNumber(ctx.companyId, "WORK_ORDER", "IWO-");
      const wo = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`handover:${quote.id}`}))`;
        const already = await tx.workOrder.findFirst({ where: { quotationId: quote.id, status: { not: "CANCELLED" } } });
        const project = await tx.project.findFirst({ where: { quotationId: quote.id } });
        if (already || project) return null;
        return tx.workOrder.create({
          data: {
            companyId: ctx.companyId,
            branchId,
            iwoNo,
            quotationId: quote.id,
            clientName: data.clientName || quote.companyName,
            clientPoNumber: data.clientPoNumber || quote.clientPoNumber,
            clientPoUrl: data.clientPoUrl || quote.clientPoUrl || null,
            poDate: data.poDate ? new Date(data.poDate) : quote.clientPoDate,
            assignedTo: data.assignedTo || null,
            engineerName: data.engineerName || null,
            projectDetails: data.projectDetails || quote.projectName || quote.subject || null,
            commenceDate: data.commenceDate ? new Date(data.commenceDate) : null,
            completionDate: data.completionDate ? new Date(data.completionDate) : null,
            siteLocation: data.siteLocation || null,
            paymentTerm: data.paymentTerm || null,
            scopeOfWorks: data.scopeOfWorks,
            exclusions: data.exclusions || null,
            terms: data.terms || null,
            termsFileUrl: data.termsFileUrl || null,
            workLines: data.workLines || null,
            status: "DRAFT",
          },
        });
      });
      if (!wo) return NextResponse.json({ error: "This purchase order already has its first work order" }, { status: 409 });
      await deselectOthers(quote);
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "WorkOrder", wo.id, `Issued first work order ${wo.iwoNo} for ${quote.quoteNo}`);
      return NextResponse.json(canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess) ? wo : hidePrices(wo), { status: 201 });
    }

    if (entity === "site_visit") {
      const data = z.object({
        workOrderId: z.string().min(1),
        visitorName: z.string().trim().min(2, "Choose who will visit the site"),
        scheduledAt: z.string().min(4, "Choose a visit date"),
        notes: z.string().optional(),
        projectEngineerId: z.string().optional(),
        siteEngineerId: z.string().optional(),
        technicalEngineerId: z.string().optional(),
      }).parse(body);

      const wo = await prisma.workOrder.findFirst({ where: { id: data.workOrderId, companyId: ctx.companyId } });
      if (!wo) return NextResponse.json({ error: "Work order not found" }, { status: 404 });
      if (wo.branchId && !canAccessBranchRecord(ctx, wo.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const open = await prisma.siteVisit.findFirst({ where: { workOrderId: wo.id, status: { in: ["SCHEDULED", "SUBMITTED"] } } });
      if (open) return NextResponse.json({ error: `Site visit ${open.visitNo} is already scheduled for this work order` }, { status: 409 });

      // The first visit starts the handover: the three engineers are named and everyone gets their documents.
      const engineers = ENGINEER_KEYS.map((key) => data[key] || wo[key]);
      const handover = !wo.handedOverAt || ENGINEER_KEYS.some((key, i) => wo[key] !== engineers[i]);
      if (handover) {
        if (!canPerform(ctx.role, "projects", "approve")) return refuse(`Your role (${ctx.role}) cannot assign engineers to a work order`);
        if (!engineers.every((id): id is string => Boolean(id))) return refuse("Choose the project, site and technical engineer", 400);
        if (!(await areActiveEmployees(ctx.companyId, engineers))) return refuse("One of the chosen engineers is not an active employee", 400);
        const [projectEngineerId, siteEngineerId, technicalEngineerId] = engineers;
        const lead = await prisma.employee.findUniqueOrThrow({ where: { id: projectEngineerId }, select: { fullName: true } });
        await prisma.workOrder.update({
          where: { id: wo.id },
          data: {
            projectEngineerId,
            siteEngineerId,
            technicalEngineerId,
            engineerName: lead.fullName,
            handedOverAt: wo.handedOverAt ?? new Date(),
            status: ["DRAFT", "OPEN", "PREPARED", "VERIFIED"].includes(wo.status) ? "ISSUED" : undefined,
          },
        });
        await logAudit(ctx.companyId, ctx.userId, "UPDATE", "WorkOrder", wo.id, `Assigned engineers to ${wo.iwoNo} and shared its documents`);
      }

      const visitNo = await nextDocNumber(ctx.companyId, "SITE_VISIT", "SV-");
      const visit = await prisma.siteVisit.create({
        data: {
          companyId: ctx.companyId,
          branchId: await branchOfJob(ctx, wo.branchId),
          visitNo,
          workOrderId: wo.id,
          visitorName: data.visitorName,
          ...proposeDate({}, "OFFICE", ctx.userName, new Date(data.scheduledAt)),
          notes: data.notes || null,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "SiteVisit", visit.id, `Scheduled site visit ${visit.visitNo} for ${wo.iwoNo}`);
      if (!handover) return NextResponse.json(visit, { status: 201 });
      const emails = await prepareAssignments(ctx, wo.id, wo.handedOverAt ? ENGINEER_KEYS.map((key) => wo[key]) : []);
      after(() => sendAssignments(emails.ids));
      return NextResponse.json({ ...visit, emailed: emails.ids.length, noAddress: emails.noAddress }, { status: 201 });
    }

    if (entity === "project_from_work_order") {
      if (!own && !canPerform(ctx.role, "projects", "approve")) {
        return NextResponse.json({ error: `Your role (${ctx.role}) cannot create a job order` }, { status: 403 });
      }
      const data = z.object({
        workOrderId: z.string().min(1),
        name: z.string().trim().min(2, "Project name is required"),
        jobType: z.enum(["PROJECT", "JOBCARD", "AMC"]).default("PROJECT"),
        siteLocation: z.string().optional(),
        scopeOfWorks: z.string().trim().max(10000).optional(),
        startDate: z.string().optional(),
        dueDate: z.string().optional(),
        materials: z.string().trim().max(3000).optional(),
        /** The project initiation: what the engineer checked before the project starts. */
        initiation: z.object({
          materialsChecked: z.literal(true),
          labourChecked: z.literal(true),
          scheduleChecked: z.literal(true),
          materials: z.array(z.object({ name: z.string().trim().min(1).max(300), qty: z.number(), unit: z.string().max(40), supply: z.enum(["STOCK", "BUY", "CLIENT"]) })).max(500),
          activities: z.array(z.object({ code: z.string().trim().min(1).max(40), phase: z.string().trim().max(120).default(""), name: z.string().trim().max(300), startDate: z.string(), finishDate: z.string() })).max(300),
        }).optional(),
        team: z.array(z.string().min(1)).max(200).default([]),
        teamFrom: z.string().optional(),
        teamTo: z.string().optional(),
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
      if (!canUseJob(ctx, quote.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (!isPoReceived(quote)) return NextResponse.json({ error: "The client's purchase order is no longer marked as received" }, { status: 409 });
      if (!wo.siteVisits[0]?.readyToStart) {
        return NextResponse.json({ error: "Complete a site visit that confirms the site is ready before creating the project" }, { status: 409 });
      }

      // The Branch Admin chose the engineers. The project engineer sets up the job, not who leads it.
      if (own && ENGINEER_KEYS.some((key) => data[key] !== wo[key])) return refuse("Ask the Branch Admin to change the engineers");
      const check = data.initiation;
      if (own && !check) return refuse("Check the materials, labour and schedule first", 400);
      const planProblem = check && scheduleProblem(check.activities);
      if (planProblem) return refuse(planProblem, 400);
      const teamDates = [data.teamFrom || "", data.teamTo || ""] as const;
      if (data.team.length && !validRange(...teamDates)) return refuse("Choose the first and last day of the team", 400);

      const roles = [
        [data.projectEngineerId, "Project Engineer"],
        [data.siteEngineerId, "Site Engineer"],
        [data.technicalEngineerId, "Technical Engineer"],
      ] as const;
      const engineerIds = [...new Set(roles.map(([id]) => id))];
      if (!(await areActiveEmployees(ctx.companyId, engineerIds))) return NextResponse.json({ error: "One of the chosen engineers is not an active employee" }, { status: 400 });

      const branchId = await branchOfJob(ctx, quote.branchId, wo.branchId);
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
            branchId,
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
            ...(check ? { readinessConfirmedAt: new Date(), readinessConfirmedBy: ctx.userName } : {}),
            assignments: {
              create: engineerIds.map((employeeId) => ({
                companyId: ctx.companyId,
                employeeId,
                roleOnJob: roles.filter(([id]) => id === employeeId).map(([, role]) => role).join(", "),
              })),
            },
          },
        });
        await tx.workOrder.update({
          where: { id: wo.id },
          data: { projectId: created.id, projectEngineerId: data.projectEngineerId, siteEngineerId: data.siteEngineerId, technicalEngineerId: data.technicalEngineerId, ...(data.scopeOfWorks ? { scopeOfWorks: data.scopeOfWorks } : {}) },
        });
        await tx.quotation.update({ where: { id: quote.id }, data: { clientId: client.id, clientStage: "CONFIRMED", confirmedAt: quote.confirmedAt ?? new Date() } });
        if (quote.enquiryId) await tx.enquiry.update({ where: { id: quote.enquiryId }, data: { status: "CONVERTED", clientId: client.id } });
        if (data.team.length) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`manpower:${ctx.companyId}`}))`;
          const asked = await saveManpowerRequest(tx, ctx, { projectId: created.id, employeeIds: data.team, startDate: teamDates[0], finishDate: teamDates[1], note: data.materials && `Materials and equipment: ${data.materials}` });
          if ("error" in asked) throw new TeamNotFree(asked.error);
        }
        if (check) {
          const team = data.team.length ? await tx.employee.findMany({ where: { id: { in: data.team }, companyId: ctx.companyId }, select: { fullName: true, designation: true } }) : [];
          await tx.approvalHistory.create({
            data: {
              companyId: ctx.companyId, branchId, entityType: "INITIATION", entityId: created.id, stage: "ENGINEER_CHECK", decision: "APPROVED",
              approverId: ctx.userId, approverName: ctx.userName, approverRole: ctx.role,
              comments: initiationText({ materials: check.materials, otherMaterials: data.materials, labour: team.map((t) => `${t.fullName}, ${t.designation}`) }),
            },
          });
          // The engineer's schedule goes to the Branch Admin first. One made by the Branch Admin goes to the Manager.
          await tx.projectSchedule.create({
            data: {
              companyId: ctx.companyId, projectId: created.id, version: 1, status: canPrepareSchedule(ctx.role, ctx.isSystemAdmin) ? "PENDING_APPROVAL" : "PENDING_REVIEW",
              preparedById: ctx.userId, preparedByName: ctx.userName, submittedAt: new Date(),
              items: { create: check.activities.map((a) => ({ projectId: created.id, phase: a.phase || "General", activityCode: a.code, activityName: a.name, startDate: new Date(a.startDate), finishDate: new Date(a.finishDate), durationDays: durationDays(a), isInvoiceMilestone: false })) },
            },
          });
        }
        return created;
      });
      if (!project) return NextResponse.json({ error: "A project already exists for this purchase order" }, { status: 409 });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Project", project.id, `Created job order ${project.projectCode} from ${quote.quoteNo} and ${wo.iwoNo}${data.materials ? `. Materials and equipment: ${data.materials}` : ""}`);
      // Most engineers were told at the site visit already; this reaches the ones who were changed since.
      const emails = await prepareAssignments(ctx, wo.id, ENGINEER_KEYS.map((key) => wo[key]));
      after(() => sendAssignments(emails.ids));
      return NextResponse.json({ ...(canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess) ? project : hidePrices(project)), emailed: emails.ids.length, noAddress: emails.noAddress }, { status: 201 });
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
    if (err instanceof TeamNotFree) return refuse(err.message, 409);
    return handleApiError(err);
  }
}

export const PATCH = logged(withPortfolio(patchHandler));

async function patchHandler(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "projects", action: "edit" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const body = await req.json();
  const entity = String(body.entity || "");
  const id = String(body.id || "");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  try {
    const elsewhere = await refuseOtherBranch(ctx, { entity, id });
    if (elsewhere) return elsewhere;
    const own = await getOwnProjectScope(ctx);
    if (own) {
      if (!ENGINEER_PATCH.includes(entity)) return refuse("A Project Engineer can update progress, site visits and drawings only");
      const base = { id, companyId: ctx.companyId };
      const mine =
        entity === "project_update"
          ? await prisma.project.count({ where: { ...base, ...own.project } })
          : entity === "site_visit_complete" || entity === "site_visit_date"
            ? await prisma.siteVisit.count({ where: { ...base, workOrder: own.workOrder } })
            : await prisma.drawing.count({ where: { ...base, project: own.project } });
      if (!mine) return refuse("You can only work on your own projects");
      if (entity === "project_update" && Object.keys(body).some((key) => !["entity", "id", "progressPct"].includes(key))) {
        return refuse("A Project Engineer can only change a project's progress");
      }
    }

    if (entity === "project" || entity === "project_update") {
      const existing = await prisma.project.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Project not found" }, { status: 404 });
      if (!canUseJob(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const data: Record<string, unknown> = {};
      if (body.name) data.name = String(body.name);
      if (body.jobType) data.jobType = String(body.jobType);
      if (body.clientName) data.clientName = String(body.clientName);
      if (body.siteLocation !== undefined) data.siteLocation = String(body.siteLocation || "");
      if (canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess)) {
        if (body.quotedValue !== undefined) data.quotedValue = num(body.quotedValue);
        if (body.boqBudget !== undefined && canViewCosts(ctx.role, ctx.isSystemAdmin, ctx.extraAccess)) data.boqBudget = num(body.boqBudget);
      }
      for (const key of ENGINEER_KEYS) {
        if (body[key] === undefined) continue;
        const employeeId = String(body[key] || "");
        if (employeeId && !(await prisma.employee.count({ where: { id: employeeId, companyId: ctx.companyId } }))) {
          return NextResponse.json({ error: "Engineer not found" }, { status: 400 });
        }
        data[key] = employeeId || null;
      }
      const reason = String(body.reason || "").trim();
      if (body.status) data.status = String(body.status);
      if (data.status !== existing.status && ["ON_HOLD", "CANCELLED"].includes(String(data.status)) && reason.length < 3) return refuse("Write the reason", 400);
      if (["OPEN", "ON_HOLD"].includes(existing.status) && ["IN_PROGRESS", "COMPLETED"].includes(String(data.status))) {
        const [schedules, people, money] = await Promise.all([
          prisma.projectSchedule.count({ where: { projectId: existing.id, status: "ACTIVE" } }),
          prisma.manpowerRequest.count({ where: { projectId: existing.id, status: "CONFIRMED" } }),
          prisma.project.findUniqueOrThrow({ where: { id: existing.id }, include: MONEY_INCLUDE }),
        ]);
        const problem = startProblem({ hasSchedule: schedules > 0, hasPeople: people > 0, advance: projectAdvanceProblem(money) });
        if (problem) return refuse(problem, 409);
      }
      if (body.progressPct !== undefined && Number(body.progressPct) !== existing.progressPct && (await prisma.projectSchedule.count({ where: { projectId: existing.id, status: "ACTIVE" } }))) {
        return refuse("The progress of this project comes from its daily reports", 409);
      }
      if (body.progressPct !== undefined) data.progressPct = Math.min(100, Math.max(0, Number(body.progressPct)));
      await prisma.project.update({ where: { id: existing.id }, data });
      // The work order follows its project, so nobody has to set it as well.
      if (data.status === "IN_PROGRESS" || data.status === "COMPLETED") await prisma.workOrder.updateMany({ where: { projectId: existing.id, status: { not: "CANCELLED" } }, data: { status: data.status } });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Project", id, data.status && data.status !== existing.status ? `${existing.projectCode}: ${existing.status} to ${data.status}${reason ? `. ${reason}` : ""}` : `Updated project ${existing.projectCode}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "site_visit_date") {
      const existing = await prisma.siteVisit.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return refuse("Site visit not found", 404);
      if (existing.branchId && !canAccessBranchRecord(ctx, existing.branchId)) return refuse("Branch access denied");
      if (!own && !canPerform(ctx.role, "projects", "approve")) return refuse("Only the engineer or a Branch Admin answers this date");
      if (existing.status !== "SCHEDULED") return refuse("This visit has already been done", 409);
      const answer = answerDate(existing, own ? "VISITOR" : "OFFICE", ctx.userName, { accept: body.accept === true, date: body.date ? String(body.date) : undefined, reason: body.reason ? String(body.reason) : undefined });
      if ("error" in answer) return refuse(answer.error, 409);
      await prisma.siteVisit.update({ where: { id: existing.id }, data: answer.data });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "SiteVisit", existing.id, `${body.accept === true ? "Accepted the date" : `Asked for ${String(body.date).slice(0, 10)}`} for ${existing.visitNo}`);
      return NextResponse.json({ ok: true });
    }

    // The Branch Admin checks the engineer's visit report. Only then can the job order be created.
    if (entity === "site_visit_verify") {
      if (!canPerform(ctx.role, "projects", "approve")) return refuse(`Your role (${ctx.role}) cannot verify a visit report`);
      const existing = await prisma.siteVisit.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return refuse("Site visit not found", 404);
      if (existing.branchId && !canAccessBranchRecord(ctx, existing.branchId)) return refuse("Branch access denied");
      if (existing.status !== "SUBMITTED") return refuse("This visit report is not waiting to be verified", 409);
      const reason = String(body.reason || "").trim();
      if (body.approve !== true && reason.length < 3) return refuse("Write what has to change", 400);
      await prisma.siteVisit.update({
        where: { id: existing.id },
        data: body.approve === true ? { status: "COMPLETED", verifiedBy: ctx.userName, verifiedAt: new Date(), returnReason: null } : { status: "SCHEDULED", dateStatus: "AGREED", dateWith: null, returnReason: reason },
      });
      await logAudit(ctx.companyId, ctx.userId, body.approve === true ? "APPROVE" : "REJECT", "SiteVisit", existing.id, `${body.approve === true ? "Verified" : "Sent back"} the visit report ${existing.visitNo}${reason ? `: ${reason}` : ""}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "site_visit" || entity === "site_visit_complete") {
      const existing = await prisma.siteVisit.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Site visit not found" }, { status: 404 });
      if (existing.branchId && !canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (existing.status !== "SCHEDULED" && !(existing.status === "SUBMITTED" && entity === "site_visit")) return NextResponse.json({ error: "This site visit is already closed" }, { status: 409 });

      if (entity === "site_visit_complete") {
        const data = z.object({
          visitedAt: z.string().min(4, "Visit date is required"),
          siteConditions: z.string().optional(),
          measurements: z.string().optional(),
          findings: z.string().trim().min(2, "Write what was found on site"),
          scopeOfWorks: z.string().trim().max(5000).optional(),
          files: z.array(z.object({ name: z.string().max(300), url: z.string().max(1000).startsWith("/api/v1/files?key="), kind: z.enum(["photo", "video", "voice", "document"]) })).max(40).optional(),
          readyToStart: z.boolean(),
        }).parse(body);
        const verifies = !own && canPerform(ctx.role, "projects", "approve");
        if (!verifies && dateWaitsFor(existing)) return refuse(dateWaitsFor(existing) === "VISITOR" ? "Accept the visit date first" : "The office still has to answer your date", 409);
        await prisma.siteVisit.update({
          where: { id: existing.id },
          data: {
            visitedAt: new Date(data.visitedAt),
            siteConditions: data.siteConditions || null,
            measurements: data.measurements || null,
            findings: data.findings,
            readyToStart: data.readyToStart,
            scopeOfWorks: data.scopeOfWorks || null,
            files: data.files ?? undefined,
            recordedBy: ctx.userName,
            submittedBy: ctx.userName,
            submittedAt: new Date(),
            returnReason: null,
            ...(verifies ? { status: "COMPLETED", dateStatus: "AGREED", dateWith: null, verifiedBy: ctx.userName, verifiedAt: new Date() } : { status: "SUBMITTED" }),
          },
        });
        await logAudit(ctx.companyId, ctx.userId, "UPDATE", "SiteVisit", existing.id, `${verifies ? "Completed" : "Submitted the report of"} site visit ${existing.visitNo}: ${data.readyToStart ? "ready to start" : "not ready"}`);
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
          ...(data.scheduledAt ? proposeDate(existing, own ? "VISITOR" : "OFFICE", ctx.userName, new Date(data.scheduledAt)) : {}),
          notes: data.notes,
          status: data.status,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "SiteVisit", existing.id, `${data.status ? "Cancelled" : "Updated"} site visit ${existing.visitNo}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "work_order" || entity === "work_order_status") {
      const existing = await prisma.workOrder.findFirst({ where: { id, companyId: ctx.companyId }, select: { branchId: true, projectId: true, iwoNo: true, status: true } });
      if (!existing) return NextResponse.json({ error: "Work order not found" }, { status: 404 });
      if (existing.branchId && !canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const data: Record<string, unknown> = {};
      if (body.clientPoNumber !== undefined) data.clientPoNumber = String(body.clientPoNumber || "");
      if (body.assignedTo !== undefined) data.assignedTo = String(body.assignedTo || "");
      if (body.scopeOfWorks !== undefined) data.scopeOfWorks = String(body.scopeOfWorks || "");
      // Its status follows the site visit and the project. Only cancelling is somebody's own decision.
      if (body.status && body.status !== existing.status) {
        if (body.status !== "CANCELLED") return refuse("The status of a work order follows its site visit and project by itself", 409);
        if (existing.projectId) return refuse("This work order already has a project. Cancel the project instead.", 409);
        if (String(body.reason || "").trim().length < 3) return refuse("Write the reason", 400);
        data.status = "CANCELLED";
        await logAudit(ctx.companyId, ctx.userId, "UPDATE", "WorkOrder", id, `Cancelled ${existing.iwoNo}: ${String(body.reason).trim()}`);
      }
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

export const DELETE = logged(withPortfolio(deleteHandler));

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
      await prisma.$transaction((tx) => deleteWithCopy(tx, ctx, { model: "Project", id: existing.id, label: `Project ${existing.projectCode}, ${existing.name}`, branchId: existing.branchId }), { timeout: 30_000 });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Project", id, `Deleted project ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "work_order") {
      const existing = await prisma.workOrder.findFirst({ where: { id, companyId: ctx.companyId }, select: { branchId: true, iwoNo: true, clientName: true } });
      if (!existing) return NextResponse.json({ error: "Work order not found" }, { status: 404 });
      if (existing.branchId && !canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await prisma.$transaction((tx) => deleteWithCopy(tx, ctx, { model: "WorkOrder", id, label: `Work order ${existing.iwoNo}${existing.clientName ? `, ${existing.clientName}` : ""}`, branchId: existing.branchId }));
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "WorkOrder", id, `Deleted work order ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "drawing") {
      const elsewhere = await refuseOtherBranch(ctx, { entity, id });
      if (elsewhere) return elsewhere;
      const drawing = await prisma.drawing.findFirst({ where: { id, companyId: ctx.companyId }, include: { project: { select: { branchId: true } }, enquiry: { select: { branchId: true } } } });
      if (!drawing) return NextResponse.json({ error: "Drawing not found" }, { status: 404 });
      await prisma.$transaction((tx) => deleteWithCopy(tx, ctx, { model: "Drawing", id, label: `Drawing ${drawing.label}`, branchId: drawing.project?.branchId ?? drawing.enquiry?.branchId }));
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unsupported delete entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}
