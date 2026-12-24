import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
import { z } from "zod";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canAccessBranchRecord, getBranchFilter, logAudit, nextDocNumber, requireTenant, resolveBranchIdForWrite } from "@/lib/auth";
import { canApproveEstimationStage, canApproveQuotation } from "@/lib/permissions";
import { handleApiError, num, round2 } from "@/lib/api";
import { computeEnquiryMissingFields, maybeAutoSyncLeads, syncLeadsFromImap, testImapConnection } from "@/lib/imapLeads";

export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "crm", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const { companyId } = ctx;

  const url = new URL(req.url);
  const requestedBranchId = url.searchParams.get("branchId");
  const portfolioEnquiryId = url.searchParams.get("enquiryId");
  const bf = getBranchFilter(ctx, requestedBranchId);
  if ("error" in bf) return bf.error;

  try {
    if (portfolioEnquiryId) {
      const enquiry = await prisma.enquiry.findFirst({
        where: { id: portfolioEnquiryId, companyId, ...bf.where },
        include: {
          client: true,
          branch: true,
          lead: true,
          clarifications: { orderBy: { sentAt: "desc" } },
          inspections: { orderBy: { scheduledAt: "desc" } },
          boqs: { include: { lines: true }, orderBy: { createdAt: "desc" } },
          estimations: { include: { lines: true }, orderBy: { createdAt: "desc" } },
          quotations: { include: { lines: true }, orderBy: { createdAt: "desc" } },
          activities: { orderBy: { dueDate: "asc" } },
          drawings: { orderBy: { createdAt: "desc" } },
        },
      });
      if (!enquiry) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });

      const entityIds = [
        enquiry.id,
        ...enquiry.inspections.map((i) => i.id),
        ...enquiry.boqs.map((b) => b.id),
        ...enquiry.estimations.map((e) => e.id),
        ...enquiry.quotations.map((q) => q.id),
      ];

      const [transitions, approvals] = await Promise.all([
        prisma.workflowTransitionLog.findMany({
          where: { companyId, entityId: { in: entityIds } },
          orderBy: { changedAt: "desc" },
        }),
        prisma.approvalHistory.findMany({
          where: { companyId, entityId: { in: entityIds } },
          orderBy: { decidedAt: "desc" },
        }),
      ]);

      const timeline = [
        {
          id: `enq-created-${enquiry.id}`,
          title: `Enquiry Created (${enquiry.clientType === "EXISTING_CLIENT" ? "Existing Client" : "New Lead"})`,
          detail: enquiry.status.replace(/_/g, " "),
          actor: enquiry.loggedByName || "System",
          at: enquiry.createdAt,
          category: "ENQUIRY",
        },
        ...(enquiry.finalizedAt
          ? [{ id: `enq-fin-${enquiry.id}`, title: "Enquiry Finalized & Locked", detail: enquiry.inquiryNo, actor: enquiry.finalizedBy || "Branch Admin", at: enquiry.finalizedAt, category: "ENQUIRY" }]
          : []),
        ...enquiry.clarifications.map((c) => ({
          id: `clar-${c.id}`,
          title: c.status === "RESOLVED" ? "Clarification Resolved" : "Clarification Asked",
          detail: c.status === "RESOLVED" ? `${c.question} → ${c.answer}` : c.question,
          actor: c.resolvedBy || enquiry.loggedByName || "Branch Admin",
          at: c.resolvedAt || c.sentAt,
          category: "CLARIFICATION",
        })),
        ...enquiry.inspections.flatMap((i) => {
          const evs = [{ id: `insp-${i.id}`, title: "Inspection Scheduled", detail: `Inspector: ${i.inspectorName}`, actor: enquiry.loggedByName || "Branch Admin", at: i.createdAt, category: "INSPECTION" }];
          if (i.reportSentAt) evs.push({ id: `insp-rep-${i.id}`, title: "Inspection Report Sent", detail: i.reportPdfName || "Report PDF", actor: enquiry.loggedByName || "Branch Admin", at: i.reportSentAt, category: "INSPECTION" });
          if (i.clientConfirmedAt) evs.push({ id: `insp-conf-${i.id}`, title: "Client Scope Confirmed", detail: i.clientConfirmMethod || "Email", actor: i.verifiedBy || "Branch Admin", at: i.clientConfirmedAt, category: "INSPECTION" });
          return evs;
        }),
        ...enquiry.boqs.map((b) => ({
          id: `boq-${b.id}`,
          title: `${b.docType} Created — ${b.boqNo}`,
          detail: b.status,
          actor: enquiry.loggedByName || "Branch Admin",
          at: b.createdAt,
          category: "BOQ",
        })),
        ...enquiry.estimations.map((e) => ({
          id: `est-${e.id}`,
          title: `Estimation Created — ${e.estNo} (v${e.version})`,
          detail: `${e.status} · Floor ${Number(e.commercialFloor || e.grandTotal).toLocaleString()}`,
          actor: enquiry.loggedByName || "Branch Admin",
          at: e.createdAt,
          category: "ESTIMATION",
        })),
        ...enquiry.quotations.flatMap((qt) => {
          const evs = [{ id: `qtn-${qt.id}`, title: `Quotation Generated — ${qt.quoteNo}`, detail: `${qt.formatType} · ${qt.approvalStatus}`, actor: enquiry.loggedByName || "Branch Admin", at: qt.createdAt, category: "QUOTATION" }];
          if (qt.sentAt) evs.push({ id: `qtn-sent-${qt.id}`, title: `Quotation Sent — ${qt.quoteNo}`, detail: qt.clientStage, actor: enquiry.loggedByName || "Branch Admin", at: qt.sentAt, category: "QUOTATION" });
          return evs;
        }),
        ...approvals.map((a) => ({
          id: `app-${a.id}`,
          title: `${a.entityType} ${a.decision.replace(/_/g, " ")} (${a.stage})`,
          detail: a.rejectionReason || a.comments || `Rev ${a.revision}`,
          actor: a.approverName,
          at: a.decidedAt,
          category: "APPROVAL",
        })),
        ...transitions.map((t) => ({
          id: `tr-${t.id}`,
          title: `${t.entityType} → ${t.toStage.replace(/_/g, " ")}`,
          detail: t.comments || t.reason || (t.fromStage ? `From ${t.fromStage}` : "Created"),
          actor: t.changedBy,
          at: t.changedAt,
          category: "TRANSITION",
        })),
      ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

      return NextResponse.json({ enquiry, timeline });
    }

    await maybeAutoSyncLeads(companyId);
    const [clients, leads, mailConfig, enquiries, activities, inspections, estimations, boqs, quotations, services, gradeCategories, invoices, branches, memberships] =
      await Promise.all([
        prisma.client.findMany({ where: { companyId, isActive: true }, include: { gradeCategory: true }, orderBy: { createdAt: "desc" } }),
        prisma.lead.findMany({ where: { companyId }, include: { enquiry: { select: { id: true, inquiryNo: true } } }, orderBy: { receivedAt: "desc" } }),
        prisma.mailIntegrationConfig.findUnique({
          where: { companyId },
          select: { id: true, provider: true, host: true, port: true, secure: true, username: true, mailbox: true, syncIntervalMin: true, autoSyncEnabled: true, lastSyncAt: true, lastSyncStatus: true, lastSyncError: true },
        }),
        prisma.enquiry.findMany({ where: { companyId, ...bf.where }, include: { client: { select: { name: true } }, branch: { select: { id: true, name: true, code: true } }, clarifications: { orderBy: { sentAt: "desc" } } }, orderBy: { createdAt: "desc" } }),
        prisma.activity.findMany({ where: { companyId }, include: { client: { select: { name: true } }, enquiry: { select: { inquiryNo: true } } }, orderBy: { dueDate: "asc" } }),
        prisma.siteInspection.findMany({ where: { companyId, ...bf.where }, include: { enquiry: { select: { inquiryNo: true, companyName: true, scopeOfWorks: true } } }, orderBy: { scheduledAt: "desc" } }),
        prisma.estimation.findMany({ where: { companyId, ...bf.where }, include: { enquiry: { select: { inquiryNo: true, inspections: { select: { id: true, status: true, inspectorName: true }, take: 1 } } }, lines: true, quotations: { select: { id: true, quoteNo: true } } }, orderBy: { createdAt: "desc" } }),
        prisma.boq.findMany({ where: { companyId, ...bf.where }, include: { lines: true, enquiry: { select: { inquiryNo: true } }, quotation: { select: { quoteNo: true } } }, orderBy: { createdAt: "desc" } }),
        prisma.quotation.findMany({ where: { companyId, ...bf.where }, include: { lines: true, enquiry: { select: { inquiryNo: true } }, estimation: { select: { estNo: true } } }, orderBy: { createdAt: "desc" } }),
        prisma.serviceItem.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } }),
        prisma.gradeCategory.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } }),
        prisma.invoice.findMany({ where: { companyId, status: { not: "VOID" } }, select: { clientId: true, grandTotal: true, paidAmount: true } }),
        prisma.branch.findMany({ where: { companyId, isActive: true, ...(ctx.allBranchesAccess ? {} : { id: { in: ctx.allowedBranchIds } }) }, orderBy: { isDefault: "desc" } }),
        prisma.membership.findMany({ where: { companyId, isActive: true }, include: { user: { select: { id: true, fullName: true, email: true } } }, orderBy: { createdAt: "asc" } }),
      ]);

    const clientsWithExposure = clients.map((c) => {
      const unpaid = invoices
        .filter((i) => i.clientId === c.id)
        .reduce((s, i) => s + Math.max(0, num(i.grandTotal) - num(i.paidAmount)), 0);
      return {
        ...c,
        creditLimit: num(c.creditLimit),
        oldBalance: num(c.oldBalance),
        currentExposure: round2(num(c.oldBalance) + unpaid),
      };
    });

    const users = memberships.map((m) => ({
      id: m.user.id,
      fullName: m.user.fullName,
      email: m.user.email,
      role: m.role,
    }));

    return NextResponse.json({
      clients: clientsWithExposure,
      leads,
      mailConfig,
      enquiries,
      activities,
      inspections,
      estimations,
      boqs,
      quotations,
      services,
      gradeCategories,
      branches,
      users,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "crm", action: "create" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const body = await req.json();
  const entity = String(body.entity || "");

  if (ctx.role === Role.SITE_INSPECTOR && !["inspection", "activity"].includes(entity)) {
    return NextResponse.json({ error: "Site Inspector can only create inspections and follow-up activities" }, { status: 403 });
  }

  try {
    if (entity === "mail_config_save") {
      const data = z.object({
        provider: z.enum(["GMAIL", "OUTLOOK", "ZOHO", "CUSTOM"]).default("GMAIL"),
        host: z.string().min(3),
        port: z.coerce.number().int().min(1).max(65535).default(993),
        secure: z.boolean().default(true),
        username: z.string().min(3),
        password: z.string().optional(),
        mailbox: z.string().default("INBOX"),
        syncIntervalMin: z.coerce.number().int().min(5).max(1440).default(60),
        autoSyncEnabled: z.boolean().default(true),
      }).parse(body);

      const existingCfg = await prisma.mailIntegrationConfig.findUnique({ where: { companyId: ctx.companyId } });
      const resolvedPassword = data.password?.trim() ? data.password : existingCfg?.password;
      if (!resolvedPassword) {
        return NextResponse.json({ error: "App password / credential is required" }, { status: 400 });
      }
      const cfg = await prisma.mailIntegrationConfig.upsert({
        where: { companyId: ctx.companyId },
        create: {
          companyId: ctx.companyId,
          provider: data.provider,
          host: data.host,
          port: data.port,
          secure: data.secure,
          username: data.username,
          password: resolvedPassword,
          mailbox: data.mailbox,
          syncIntervalMin: data.syncIntervalMin,
          autoSyncEnabled: data.autoSyncEnabled,
        },
        update: {
          provider: data.provider,
          host: data.host,
          port: data.port,
          secure: data.secure,
          username: data.username,
          password: resolvedPassword,
          mailbox: data.mailbox,
          syncIntervalMin: data.syncIntervalMin,
          autoSyncEnabled: data.autoSyncEnabled,
        },
        select: { id: true, provider: true, host: true, port: true, secure: true, username: true, mailbox: true, syncIntervalMin: true, autoSyncEnabled: true },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "MailIntegrationConfig", cfg.id, `Updated IMAP settings (${cfg.host})`);
      return NextResponse.json(cfg);
    }

    if (entity === "mail_config_test") {
      const data = z.object({
        host: z.string().min(3),
        port: z.coerce.number().int().default(993),
        secure: z.boolean().default(true),
        username: z.string().min(3),
        password: z.string().optional(),
        mailbox: z.string().default("INBOX"),
      }).parse(body);
      const existingCfg = await prisma.mailIntegrationConfig.findUnique({ where: { companyId: ctx.companyId } });
      const pass = data.password?.trim() ? data.password : existingCfg?.password || "";
      if (!pass) return NextResponse.json({ ok: false, error: "Password is required to test connection" }, { status: 400 });
      const res = await testImapConnection({ ...data, password: pass });
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }

    if (entity === "leads_sync") {
      const res = await syncLeadsFromImap(ctx.companyId);
      return NextResponse.json(res, { status: res.error && res.imported === 0 ? 400 : 200 });
    }

    if (entity === "lead") {
      const data = z.object({
        companyName: z.string().optional(),
        pocName: z.string().optional(),
        pocMobile: z.string().optional(),
        pocEmail: z.string().email().optional().or(z.literal("")),
        location: z.string().optional(),
        subject: z.string().optional(),
        scopeOfWorks: z.string().optional(),
      }).parse(body);
      const missingFields = computeEnquiryMissingFields(data);
      const leadNo = await nextDocNumber(ctx.companyId, "LEAD", "LEAD-");
      const lead = await prisma.lead.create({
        data: {
          companyId: ctx.companyId,
          leadNo,
          source: "MANUAL",
          companyName: data.companyName || null,
          pocName: data.pocName || null,
          pocMobile: data.pocMobile || null,
          pocEmail: data.pocEmail || null,
          location: data.location || null,
          subject: data.subject || null,
          scopeOfWorks: data.scopeOfWorks || null,
          missingFields,
          status: "NEW",
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Lead", lead.id, `Created manual lead ${lead.leadNo}`);
      return NextResponse.json(lead, { status: 201 });
    }

    if (entity === "lead_confirm_to_enquiry") {
      const leadId = String(body.leadId || "");
      const lead = await prisma.lead.findFirst({ where: { id: leadId, companyId: ctx.companyId } });
      if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
      if (lead.enquiryId) return NextResponse.json({ error: "Lead already moved to an enquiry" }, { status: 409 });

      const missingFields = computeEnquiryMissingFields({
        companyName: lead.companyName,
        pocName: lead.pocName,
        pocMobile: lead.pocMobile,
        scopeOfWorks: lead.scopeOfWorks,
        location: lead.location,
      });

      const resolvedBranch = resolveBranchIdForWrite(ctx, lead.branchId || null);
      if ("error" in resolvedBranch) return resolvedBranch.error;

      const inquiryNo = await nextDocNumber(ctx.companyId, "ENQUIRY", "INQ-");
      const enq = await prisma.enquiry.create({
        data: {
          companyId: ctx.companyId,
          branchId: resolvedBranch.branchId,
          inquiryNo,
          clientType: "NEW_LEAD",
          companyName: lead.companyName?.trim() || lead.senderName?.trim() || "Pending Company",
          pocName: lead.pocName?.trim() || lead.senderName?.trim() || "Pending POC",
          pocMobile: lead.pocMobile?.trim() || "TBD",
          pocEmail: lead.pocEmail || lead.senderEmail || null,
          location: lead.location || null,
          scopeOfWorks: lead.scopeOfWorks?.trim() || lead.subject?.trim() || "TBD — clarify scope with client",
          attachmentNames: lead.attachmentNames || null,
          leadSource: lead.source === "EMAIL" ? "Email" : "Manual",
          missingFields,
          status: missingFields ? "CLARIFICATION_REQUIRED" : "RECEIVED",
          loggedByName: ctx.userName,
        },
      });

      await prisma.lead.update({
        where: { id: lead.id },
        data: {
          status: "CONFIRMED",
          enquiryId: enq.id,
          missingFields,
          reviewedBy: ctx.userName,
          reviewedAt: new Date(),
        },
      });
      await prisma.workflowTransitionLog.create({
        data: {
          companyId: ctx.companyId,
          branchId: enq.branchId,
          entityType: "ENQUIRY",
          entityId: enq.id,
          fromStage: "LEAD",
          toStage: enq.status,
          changedById: ctx.userId,
          changedBy: ctx.userName,
          comments: `Confirmed from ${lead.leadNo}`,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CONVERT", "Lead", lead.id, `Confirmed ${lead.leadNo} → ${enq.inquiryNo}`);
      return NextResponse.json({ enquiry: enq, missingFields }, { status: 201 });
    }

    if (entity === "client") {
      const data = z.object({
        name: z.string().min(2),
        trnNumber: z.string().optional(),
        phone: z.string().min(3),
        altPhone: z.string().optional(),
        email: z.string().email().optional().or(z.literal("")),
        address: z.string().optional(),
        location: z.string().optional(),
        gradeCategoryId: z.string().optional().or(z.literal("")),
        creditLimit: z.coerce.number().min(0).default(0),
        creditDays: z.coerce.number().int().min(0).default(30),
        oldBalance: z.coerce.number().min(0).default(0),
        registrationDate: z.string().optional(),
        createdByName: z.string().optional(),
      }).parse(body);

      const client = await prisma.client.create({
        data: {
          companyId: ctx.companyId,
          name: data.name,
          trnNumber: data.trnNumber || null,
          phone: data.phone,
          altPhone: data.altPhone || null,
          email: data.email || null,
          address: data.address || null,
          location: data.location || null,
          gradeCategoryId: data.gradeCategoryId || null,
          creditLimit: data.creditLimit,
          creditDays: data.creditDays,
          oldBalance: data.oldBalance,
          registrationDate: data.registrationDate ? new Date(data.registrationDate) : new Date(),
          createdByName: data.createdByName || ctx.userName,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Client", client.id, `Created client ${client.name}`);
      return NextResponse.json(client, { status: 201 });
    }

    if (entity === "enquiry") {
      const data = z.object({
        clientType: z.enum(["NEW_LEAD", "EXISTING_CLIENT"]).default("NEW_LEAD"),
        clientId: z.string().optional().or(z.literal("")),
        companyName: z.string().min(2),
        projectTitle: z.string().optional(),
        pocName: z.string().min(2),
        pocMobile: z.string().min(3),
        pocEmail: z.string().email().optional().or(z.literal("")),
        sitePersonName: z.string().optional(),
        siteContactNo: z.string().optional(),
        siteEmail: z.string().email().optional().or(z.literal("")),
        location: z.string().optional(),
        address: z.string().optional(),
        mapUrl: z.string().optional(),
        scopeOfWorks: z.string().min(3),
        referenceDrawingNo: z.string().optional(),
        deadlineDate: z.string().optional(),
        inspectionRequired: z.boolean().default(true),
        deferredReason: z.string().optional(),
        leadSource: z.string().optional(),
        inspectionDate: z.string().optional(),
        attachmentNames: z.string().optional(),
        loggedByName: z.string().optional(),
        remarks: z.string().optional(),
        branchId: z.string().optional().or(z.literal("")),
      }).parse(body);

      const resolvedBranch = resolveBranchIdForWrite(ctx, data.branchId || null);
      if ("error" in resolvedBranch) return resolvedBranch.error;

      const inquiryNo = await nextDocNumber(ctx.companyId, "ENQUIRY", "INQ-");
      const enq = await prisma.enquiry.create({
        data: {
          companyId: ctx.companyId,
          branchId: resolvedBranch.branchId,
          inquiryNo,
          clientType: data.clientType,
          clientId: data.clientId || null,
          companyName: data.companyName,
          projectTitle: data.projectTitle || null,
          pocName: data.pocName,
          pocMobile: data.pocMobile,
          pocEmail: data.pocEmail || null,
          sitePersonName: data.sitePersonName || null,
          siteContactNo: data.siteContactNo || null,
          siteEmail: data.siteEmail || null,
          location: data.location || null,
          address: data.address || null,
          mapUrl: data.mapUrl || null,
          scopeOfWorks: data.scopeOfWorks,
          referenceDrawingNo: data.referenceDrawingNo || null,
          deadlineDate: data.deadlineDate ? new Date(data.deadlineDate) : null,
          inspectionRequired: data.inspectionRequired,
          deferredReason: data.inspectionRequired ? null : data.deferredReason || null,
          leadSource: data.leadSource || null,
          inspectionDate: data.inspectionDate ? new Date(data.inspectionDate) : null,
          attachmentNames: data.attachmentNames || null,
          remarks: data.remarks || null,
          loggedByName: data.loggedByName || ctx.userName,
        },
      });
      await prisma.workflowTransitionLog.create({
        data: {
          companyId: ctx.companyId,
          branchId: enq.branchId,
          entityType: "ENQUIRY",
          entityId: enq.id,
          fromStage: null,
          toStage: enq.status,
          changedById: ctx.userId,
          changedBy: ctx.userName,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Enquiry", enq.id, `Created enquiry ${enq.inquiryNo} — ${enq.companyName}`);
      return NextResponse.json(enq, { status: 201 });
    }

    if (entity === "enquiry_clarification") {
      const data = z.object({
        enquiryId: z.string().min(1),
        question: z.string().min(3),
        recipient: z.string().optional(),
        channel: z.enum(["EMAIL", "PHONE"]).default("EMAIL"),
      }).parse(body);

      const enq = await prisma.enquiry.findFirst({ where: { id: data.enquiryId, companyId: ctx.companyId } });
      if (!enq) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });

      const clar = await prisma.enquiryClarification.create({
        data: {
          companyId: ctx.companyId,
          enquiryId: enq.id,
          question: data.question,
          recipient: data.recipient || enq.pocEmail || enq.pocName,
          channel: data.channel,
          status: "OPEN",
        },
      });
      if (!enq.isFinalized) {
        await prisma.enquiry.update({ where: { id: enq.id }, data: { status: "CLARIFICATION_REQUIRED" } });
      }
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "EnquiryClarification", clar.id, `Asked client on ${enq.inquiryNo}`);
      return NextResponse.json(clar, { status: 201 });
    }

    if (entity === "activity") {
      const data = z.object({
        kind: z.enum(["FOLLOW_UP", "REMINDER", "CALLBACK", "AMC"]).default("FOLLOW_UP"),
        title: z.string().min(2),
        notes: z.string().optional(),
        dueDate: z.string().min(4),
        assignedTo: z.string().optional(),
        clientId: z.string().optional().or(z.literal("")),
        enquiryId: z.string().optional().or(z.literal("")),
      }).parse(body);

      const activity = await prisma.activity.create({
        data: {
          companyId: ctx.companyId,
          kind: data.kind,
          title: data.title,
          notes: data.notes || null,
          dueDate: new Date(data.dueDate),
          assignedTo: data.assignedTo || ctx.userName,
          clientId: data.clientId || null,
          enquiryId: data.enquiryId || null,
        },
      });
      return NextResponse.json(activity, { status: 201 });
    }

    if (entity === "inspection") {
      const data = z.object({
        enquiryId: z.string().min(1),
        inspectorName: z.string().min(2),
        scheduledAt: z.string().min(4),
        actualDate: z.string().optional(),
        measurements: z.string().optional(),
        siteConditions: z.string().optional(),
        requirements: z.string().optional(),
        voiceNotesTranscript: z.string().optional(),
        rescheduleReason: z.string().optional(),
        attachmentNames: z.string().optional(),
        notes: z.string().optional(),
        findings: z.string().optional(),
      }).parse(body);

      const enq = await prisma.enquiry.findFirst({ where: { id: data.enquiryId, companyId: ctx.companyId } });
      if (!enq) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, enq.branchId)) {
        return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      }

      const insp = await prisma.siteInspection.create({
        data: {
          companyId: ctx.companyId,
          branchId: enq.branchId,
          enquiryId: enq.id,
          inspectorName: data.inspectorName,
          scheduledAt: new Date(data.scheduledAt),
          actualDate: data.actualDate ? new Date(data.actualDate) : null,
          measurements: data.measurements || null,
          siteConditions: data.siteConditions || null,
          requirements: data.requirements || null,
          voiceNotesTranscript: data.voiceNotesTranscript || null,
          rescheduleReason: data.rescheduleReason || null,
          attachmentNames: data.attachmentNames || null,
          notes: data.notes || null,
          findings: data.findings || null,
          status: data.findings ? "REPORT_CREATED" : "SCHEDULED",
        },
      });
      await prisma.enquiry.update({ where: { id: enq.id }, data: { status: "INSPECTION_SCHEDULED" } });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "SiteInspection", insp.id, `Scheduled site inspection for ${enq.inquiryNo}`);
      return NextResponse.json(insp, { status: 201 });
    }

    if (entity === "estimation") {
      const data = z.object({
        enquiryId: z.string().min(1),
        projectDurationValue: z.coerce.number().int().min(0).optional(),
        projectDurationUnit: z.enum(["DAYS", "MONTHS"]).default("DAYS"),
        currency: z.string().min(2).max(10).default(ctx.currency || "AED"),
        scopeSummary: z.string().optional(),
        assumptions: z.string().optional(),
        purchaseTotal: z.coerce.number().min(0).default(0),
        labourTotal: z.coerce.number().min(0).default(0),
        overheadTotal: z.coerce.number().min(0).default(0),
        miscTotal: z.coerce.number().min(0).default(0),
        profitMarkupPct: z.coerce.number().min(0).max(500).default(35),
        provisionRatePct: z.coerce.number().min(0).max(100).default(9),
        commissionPct: z.coerce.number().min(0).max(100).default(0),
        negotiationMode: z.enum(["NONE", "ADD", "SUBTRACT", "DISCOUNT_PCT"]).default("NONE"),
        negotiationValue: z.coerce.number().min(0).default(0),
        proposedQuoteValue: z.coerce.number().min(0).optional(),
        notes: z.string().optional(),
        lines: z.array(z.object({
          head: z.string().default("PURCHASE"),
          description: z.string().min(1),
          unit: z.string().default("LOT"),
          duration: z.string().optional(),
          qty: z.coerce.number().min(0).default(1),
          unitCost: z.coerce.number().min(0).default(0),
        })).optional(),
      }).parse(body);

      const enq = await prisma.enquiry.findFirst({
        where: { id: data.enquiryId, companyId: ctx.companyId },
        include: { inspections: true },
      });
      if (!enq) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, enq.branchId)) {
        return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      }
      if (!enq.isFinalized && ["RECEIVED", "CLARIFICATION_REQUIRED"].includes(enq.status)) {
        return NextResponse.json({ error: "Enquiry must be finalized before creating an estimation" }, { status: 409 });
      }
      if (enq.inspectionRequired && !enq.inspections.some((i) => i.status === "VERIFIED")) {
        return NextResponse.json({ error: "Site inspection report & client scope confirmation must be verified before estimation (or mark inspection as No / Deferred)" }, { status: 409 });
      }

      const lineSumByHead = (data.lines || []).reduce(
        (acc, l) => {
          const dur = l.duration && !Number.isNaN(Number(l.duration)) && Number(l.duration) > 0 ? Number(l.duration) : 1;
          const amt = round2(l.qty * dur * l.unitCost);
          if (["PURCHASE", "MATERIAL", "FINISHING", "TRANSPORTATION", "FREIGHT", "TRANSIT", "CUSTOM_CHARGES", "IMPORT_DUTY_TAX", "CIVIL"].includes(l.head)) acc.purchase += amt;
          else if (l.head === "LABOUR") acc.labour += amt;
          else if (["OVERHEAD", "RENTAL", "INSURANCE_CHARGE", "TRANSIT_INSURANCE"].includes(l.head)) acc.overhead += amt;
          else acc.misc += amt;
          return acc;
        },
        { purchase: 0, labour: 0, overhead: 0, misc: 0 },
      );
      const purchaseTotal = data.lines?.length ? round2(lineSumByHead.purchase) : data.purchaseTotal;
      const labourTotal = data.lines?.length ? round2(lineSumByHead.labour) : data.labourTotal;
      const overheadTotal = data.lines?.length ? round2(lineSumByHead.overhead) : data.overheadTotal;
      const miscTotal = data.lines?.length ? round2(lineSumByHead.misc) : data.miscTotal;

      const grandTotal = round2(purchaseTotal + labourTotal + overheadTotal + miscTotal);
      const estimatedProfit = round2((grandTotal * data.profitMarkupPct) / 100);
      const internalProvision = round2((estimatedProfit * data.provisionRatePct) / 100);
      const commissionAmt = round2((grandTotal * data.commissionPct) / 100);
      const commercialFloor = round2(grandTotal + estimatedProfit + internalProvision + commissionAmt);
      const proposedQuoteValue = data.proposedQuoteValue !== undefined && data.proposedQuoteValue > 0 ? round2(data.proposedQuoteValue) : commercialFloor;
      const negotiableBuffer = round2(proposedQuoteValue - commercialFloor);

      const estNo = await nextDocNumber(ctx.companyId, "ESTIMATION", "EST-");
      const est = await prisma.estimation.create({
        data: {
          companyId: ctx.companyId,
          branchId: enq.branchId,
          estNo,
          enquiryId: enq.id,
          companyName: enq.companyName,
          projectDurationValue: data.projectDurationValue ?? null,
          projectDurationUnit: data.projectDurationUnit,
          currency: data.currency,
          scopeSummary: data.scopeSummary || null,
          assumptions: data.assumptions || null,
          purchaseTotal,
          labourTotal,
          overheadTotal,
          miscTotal,
          grandTotal,
          profitMarkupPct: data.profitMarkupPct,
          provisionRatePct: data.provisionRatePct,
          commissionPct: data.commissionPct,
          negotiationMode: data.negotiationMode,
          negotiationValue: data.negotiationValue,
          estimatedProfit,
          internalProvision,
          commercialFloor,
          proposedQuoteValue,
          negotiableBuffer,
          status: "SUBMITTED",
          notes: data.notes || null,
          ...(data.lines?.length
            ? {
                lines: {
                  create: data.lines.map((l) => ({
                    head: l.head,
                    description: l.description,
                    unit: l.unit,
                    duration: l.duration || null,
                    qty: l.qty,
                    unitCost: l.unitCost,
                    totalCost: round2(l.qty * l.unitCost),
                  })),
                },
              }
            : {}),
        },
      });
      await prisma.enquiry.update({ where: { id: enq.id }, data: { status: "ESTIMATED" } });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Estimation", est.id, `Created estimation ${est.estNo} (${ctx.currency} ${grandTotal})`);
      return NextResponse.json(est, { status: 201 });
    }

    if (entity === "boq") {
      const data = z.object({
        docType: z.enum(["BOQ", "POQ"]).default("BOQ"),
        companyName: z.string().min(2),
        enquiryId: z.string().optional().or(z.literal("")),
        estimationId: z.string().optional().or(z.literal("")),
        quotationId: z.string().optional().or(z.literal("")),
        selectedScopeOption: z.string().optional(),
        workPackage: z.string().optional(),
        purchaseAmt: z.coerce.number().min(0).default(0),
        labourAmt: z.coerce.number().min(0).default(0),
        otherAmt: z.coerce.number().min(0).default(0),
        assumptions: z.string().optional(),
        exclusions: z.string().optional(),
        remarks: z.string().optional(),
        status: z.enum(["DRAFT", "OPEN", "SUBMITTED", "APPROVED", "LOCKED"]).optional(),
        lines: z.array(z.object({
          service: z.string().min(1),
          head: z.string().default("MATERIAL"),
          unit: z.string().default("LOT"),
          qty: z.coerce.number().min(0).default(1),
          unitPrice: z.coerce.number().min(0).default(0),
          totalAmount: z.coerce.number().min(0).optional(),
          poNumber: z.string().optional(),
          poDate: z.string().optional(),
        })).optional(),
      }).parse(body);

      const grandTotal = round2(data.purchaseAmt + data.labourAmt + data.otherAmt);
      const boqNo = await nextDocNumber(ctx.companyId, data.docType, `${data.docType}-`);
      const resolvedBranch = resolveBranchIdForWrite(ctx, body.branchId || null);
      if ("error" in resolvedBranch) return resolvedBranch.error;
      const boq = await prisma.boq.create({
        data: {
          companyId: ctx.companyId,
          branchId: resolvedBranch.branchId,
          boqNo,
          docType: data.docType,
          companyName: data.companyName,
          enquiryId: data.enquiryId || null,
          estimationId: data.estimationId || null,
          quotationId: data.quotationId || null,
          selectedScopeOption: data.selectedScopeOption || null,
          workPackage: data.workPackage || null,
          purchaseAmt: data.purchaseAmt,
          labourAmt: data.labourAmt,
          otherAmt: data.otherAmt,
          grandTotal,
          assumptions: data.assumptions || null,
          exclusions: data.exclusions || null,
          remarks: data.remarks || null,
          status: data.status || "OPEN",
          ...(data.lines?.length
            ? {
                lines: {
                  create: data.lines.map((l) => ({
                    service: l.service,
                    head: l.head,
                    unit: l.unit,
                    qty: l.qty,
                    unitPrice: l.unitPrice,
                    totalAmount: l.totalAmount !== undefined ? round2(l.totalAmount) : round2(l.qty * l.unitPrice),
                    poNumber: l.poNumber || null,
                    poDate: l.poDate ? new Date(l.poDate) : null,
                  })),
                },
              }
            : {}),
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", data.docType, boq.id, `Created ${data.docType} ${boq.boqNo}`);
      return NextResponse.json(boq, { status: 201 });
    }

    if (entity === "quotation") {
      const data = z.object({
        companyName: z.string().min(2),
        subject: z.string().optional(),
        projectName: z.string().optional(),
        formatType: z.enum(["CONCISE", "DETAILED"]).default("CONCISE"),
        clientId: z.string().optional().or(z.literal("")),
        enquiryId: z.string().optional().or(z.literal("")),
        estimationId: z.string().optional().or(z.literal("")),
        subtotal: z.coerce.number().min(0),
        discountAmount: z.coerce.number().min(0).default(0),
        taxRate: z.coerce.number().min(0).max(50).optional(),
        validityDays: z.coerce.number().int().min(1).default(30),
        clientPoNumber: z.string().optional(),
        clientPoDate: z.string().optional(),
        clientPoUrl: z.string().optional(),
        scopeIncludes: z.string().optional(),
        scopeExcludes: z.string().optional(),
        refDrawings: z.string().optional(),
        paymentTerms: z.string().optional(),
        termsConditions: z.string().optional(),
        deliveryAssumptions: z.string().optional(),
        remarks: z.string().optional(),
        lines: z.array(z.object({
          description: z.string().min(1),
          duration: z.string().optional(),
          unit: z.string().default("LOT"),
          qty: z.coerce.number().min(0).default(1),
          unitPrice: z.coerce.number().min(0).default(0),
        })).optional(),
      }).parse(body);

      if (data.estimationId) {
        const est = await prisma.estimation.findFirst({ where: { id: data.estimationId, companyId: ctx.companyId } });
        if (!est) return NextResponse.json({ error: "Linked estimation not found" }, { status: 404 });
        if (est.status !== "APPROVED") {
          return NextResponse.json({ error: "Linked estimation must be approved by both Manager and GM before creating a quotation" }, { status: 409 });
        }
      }

      const netTotal = Math.max(0, round2(data.subtotal - data.discountAmount));
      const taxRate = data.taxRate ?? ctx.defaultTaxRate;
      const taxAmount = round2((netTotal * taxRate) / 100);
      const grandTotal = round2(netTotal + taxAmount);
      const quoteNo = await nextDocNumber(ctx.companyId, "QUOTATION", "QTN-");
      const resolvedBranch = resolveBranchIdForWrite(ctx, body.branchId || null);
      if ("error" in resolvedBranch) return resolvedBranch.error;

      const quote = await prisma.quotation.create({
        data: {
          companyId: ctx.companyId,
          branchId: resolvedBranch.branchId,
          quoteNo,
          companyName: data.companyName,
          subject: data.subject || null,
          projectName: data.projectName || null,
          formatType: data.formatType,
          clientId: data.clientId || null,
          enquiryId: data.enquiryId || null,
          estimationId: data.estimationId || null,
          subtotal: data.subtotal,
          discountAmount: data.discountAmount,
          taxRate,
          taxAmount,
          grandTotal,
          validityDays: data.validityDays,
          clientPoNumber: data.clientPoNumber || null,
          clientPoDate: data.clientPoDate ? new Date(data.clientPoDate) : null,
          clientPoUrl: data.clientPoUrl || null,
          approvalStatus: "PENDING",
          clientStage: "OPEN",
          scopeIncludes: data.scopeIncludes || null,
          scopeExcludes: data.scopeExcludes || null,
          refDrawings: data.refDrawings || null,
          paymentTerms: data.paymentTerms || null,
          termsConditions: data.termsConditions || null,
          deliveryAssumptions: data.deliveryAssumptions || null,
          remarks: data.remarks || null,
          ...(data.lines?.length
            ? {
                lines: {
                  create: data.lines.map((l) => ({
                    description: l.description,
                    duration: l.duration || null,
                    unit: l.unit,
                    qty: l.qty,
                    unitPrice: l.unitPrice,
                    totalAmount: round2(l.qty * l.unitPrice),
                  })),
                },
              }
            : {}),
        },
      });
      if (data.enquiryId) {
        await prisma.enquiry.updateMany({ where: { id: data.enquiryId, companyId: ctx.companyId }, data: { status: "QUOTED" } });
      }
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Quotation", quote.id, `Created quotation ${quote.quoteNo} (${ctx.currency} ${grandTotal})`);
      return NextResponse.json(quote, { status: 201 });
    }

    if (entity === "estimation_revise") {
      const sourceId = String(body.estimationId || "");
      const src = await prisma.estimation.findFirst({ where: { id: sourceId, companyId: ctx.companyId }, include: { lines: true } });
      if (!src) return NextResponse.json({ error: "Estimation not found" }, { status: 404 });
      const estNo = await nextDocNumber(ctx.companyId, "ESTIMATION", "EST-");
      const rev = await prisma.estimation.create({
        data: {
          companyId: ctx.companyId,
          branchId: src.branchId,
          estNo,
          enquiryId: src.enquiryId,
          companyName: src.companyName,
          version: src.version + 1,
          projectDurationValue: src.projectDurationValue,
          projectDurationUnit: src.projectDurationUnit,
          currency: src.currency,
          scopeSummary: src.scopeSummary,
          assumptions: src.assumptions,
          purchaseTotal: src.purchaseTotal,
          labourTotal: src.labourTotal,
          overheadTotal: src.overheadTotal,
          miscTotal: src.miscTotal,
          grandTotal: src.grandTotal,
          profitMarkupPct: src.profitMarkupPct,
          provisionRatePct: src.provisionRatePct,
          commissionPct: src.commissionPct,
          negotiationMode: src.negotiationMode,
          negotiationValue: src.negotiationValue,
          estimatedProfit: src.estimatedProfit,
          internalProvision: src.internalProvision,
          commercialFloor: src.commercialFloor,
          proposedQuoteValue: src.proposedQuoteValue,
          negotiableBuffer: src.negotiableBuffer,
          status: "SUBMITTED",
          notes: src.notes,
          ...(src.lines.length
            ? {
                lines: {
                  create: src.lines.map((l) => ({
                    head: l.head,
                    description: l.description,
                    unit: l.unit,
                    duration: l.duration,
                    qty: l.qty,
                    unitCost: l.unitCost,
                    totalCost: l.totalCost,
                  })),
                },
              }
            : {}),
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "REVISE", "Estimation", rev.id, `Revised ${src.estNo} → ${rev.estNo} (v${rev.version})`);
      return NextResponse.json(rev, { status: 201 });
    }

    if (entity === "quotation_revise") {
      const sourceId = String(body.quotationId || "");
      const src = await prisma.quotation.findFirst({ where: { id: sourceId, companyId: ctx.companyId }, include: { lines: true } });
      if (!src) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      const quoteNo = await nextDocNumber(ctx.companyId, "QUOTATION", "QTN-");
      const rev = await prisma.quotation.create({
        data: {
          companyId: ctx.companyId,
          branchId: src.branchId,
          quoteNo,
          revision: src.revision + 1,
          companyName: src.companyName,
          subject: src.subject,
          projectName: src.projectName,
          formatType: src.formatType,
          clientId: src.clientId,
          enquiryId: src.enquiryId,
          estimationId: src.estimationId,
          subtotal: src.subtotal,
          discountAmount: src.discountAmount,
          taxRate: src.taxRate,
          taxAmount: src.taxAmount,
          grandTotal: src.grandTotal,
          validityDays: src.validityDays,
          approvalStatus: "PENDING",
          clientStage: "OPEN",
          scopeIncludes: src.scopeIncludes,
          scopeExcludes: src.scopeExcludes,
          refDrawings: src.refDrawings,
          paymentTerms: src.paymentTerms,
          termsConditions: src.termsConditions,
          deliveryAssumptions: src.deliveryAssumptions,
          remarks: src.remarks,
          ...(src.lines.length
            ? {
                lines: {
                  create: src.lines.map((l) => ({
                    description: l.description,
                    duration: l.duration,
                    unit: l.unit,
                    qty: l.qty,
                    unitPrice: l.unitPrice,
                    totalAmount: l.totalAmount,
                  })),
                },
              }
            : {}),
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "REVISE", "Quotation", rev.id, `Revised ${src.quoteNo} → ${rev.quoteNo} (Rev ${rev.revision})`);
      return NextResponse.json(rev, { status: 201 });
    }

    if (entity === "convert_quote_to_project") {
      const appCheck = await requireTenant(req, undefined, { module: "crm", action: "approve" });
      if ("error" in appCheck) return appCheck.error;

      const data = z.object({
        quotationId: z.string().min(1),
        clientPoNumber: z.string().optional(),
      }).parse(body);

      const quote = await prisma.quotation.findFirst({
        where: { id: data.quotationId, companyId: ctx.companyId },
        include: { enquiry: true, estimation: true },
      });
      if (!quote) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, quote.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });

      let clientId = quote.clientId;
      if (!clientId) {
        const existingClient = await prisma.client.findFirst({
          where: { companyId: ctx.companyId, name: quote.companyName },
        });
        if (existingClient) {
          clientId = existingClient.id;
        } else {
          const newClient = await prisma.client.create({
            data: {
              companyId: ctx.companyId,
              name: quote.companyName,
              phone: quote.enquiry?.pocMobile || "N/A",
              email: quote.enquiry?.pocEmail || null,
              location: quote.enquiry?.location || null,
              address: quote.enquiry?.address || null,
              createdByName: ctx.userName,
            },
          });
          clientId = newClient.id;
        }
      }

      const projectCode = await nextDocNumber(ctx.companyId, "PROJECT", "PRJ-");
      const iwoNo = await nextDocNumber(ctx.companyId, "WORK_ORDER", "IWO-");

      const project = await prisma.project.create({
        data: {
          companyId: ctx.companyId,
          branchId: quote.branchId,
          projectCode,
          name: `${quote.companyName} — ${quote.quoteNo}`,
          jobType: "PROJECT",
          clientId,
          quotationId: quote.id,
          clientName: quote.companyName,
          siteLocation: quote.enquiry?.location || null,
          startDate: new Date(),
          quotedValue: quote.grandTotal,
          boqBudget: quote.estimation?.grandTotal ?? quote.subtotal,
          status: "OPEN",
        },
      });

      const workOrder = await prisma.workOrder.create({
        data: {
          companyId: ctx.companyId,
          iwoNo,
          projectId: project.id,
          clientPoNumber: data.clientPoNumber || quote.clientPoNumber || null,
          poDate: new Date(),
          commenceDate: new Date(),
          siteLocation: quote.enquiry?.location || null,
          paymentTerm: quote.paymentTerms || null,
          scopeOfWorks: quote.scopeIncludes || quote.enquiry?.scopeOfWorks || null,
          exclusions: quote.scopeExcludes || null,
          status: "OPEN",
        },
      });

      await prisma.quotation.update({
        where: { id: quote.id },
        data: {
          clientId,
          approvalStatus: "APPROVED",
          clientStage: "CONFIRMED",
          clientPoNumber: data.clientPoNumber || quote.clientPoNumber || null,
          confirmedAt: new Date(),
        },
      });
      if (quote.enquiryId) {
        await prisma.enquiry.updateMany({ where: { id: quote.enquiryId, companyId: ctx.companyId }, data: { status: "CONVERTED", clientId } });
      }
      await logAudit(ctx.companyId, ctx.userId, "CONVERT", "Project", project.id, `Converted ${quote.quoteNo} → ${project.projectCode} & ${workOrder.iwoNo}`);
      return NextResponse.json({ project, workOrder }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  const body = await req.json();
  const entity = String(body.entity || "");
  const id = String(body.id || "");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const needsApprove = entity === "estimation_approve" || entity === "estimation_reject" || (entity === "inspection_update" && body.status === "VERIFIED") || entity === "inspection_confirm_scope" || (entity === "quotation_status" && Boolean(body.approvalStatus));
  const auth = await requireTenant(req, undefined, { module: "crm", action: needsApprove ? "approve" : "edit" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;

  if (ctx.role === Role.SITE_INSPECTOR && !["inspection", "inspection_update", "activity", "activity_toggle"].includes(entity)) {
    return NextResponse.json({ error: "Site Inspector can only update inspections and follow-up activities" }, { status: 403 });
  }

  try {
    if (entity === "mail_config_save") {
      const data = z.object({
        provider: z.enum(["GMAIL", "OUTLOOK", "ZOHO", "CUSTOM"]).default("GMAIL"),
        host: z.string().min(3),
        port: z.coerce.number().int().min(1).max(65535).default(993),
        secure: z.boolean().default(true),
        username: z.string().min(3),
        password: z.string().optional(),
        mailbox: z.string().default("INBOX"),
        syncIntervalMin: z.coerce.number().int().min(5).max(1440).default(60),
        autoSyncEnabled: z.boolean().default(true),
      }).parse(body);

      const existingCfg = await prisma.mailIntegrationConfig.findUnique({ where: { companyId: ctx.companyId } });
      const resolvedPassword = data.password?.trim() ? data.password : existingCfg?.password;
      if (!resolvedPassword) {
        return NextResponse.json({ error: "App password / credential is required" }, { status: 400 });
      }
      const cfg = await prisma.mailIntegrationConfig.upsert({
        where: { companyId: ctx.companyId },
        create: {
          companyId: ctx.companyId,
          provider: data.provider,
          host: data.host,
          port: data.port,
          secure: data.secure,
          username: data.username,
          password: resolvedPassword,
          mailbox: data.mailbox,
          syncIntervalMin: data.syncIntervalMin,
          autoSyncEnabled: data.autoSyncEnabled,
        },
        update: {
          provider: data.provider,
          host: data.host,
          port: data.port,
          secure: data.secure,
          username: data.username,
          password: resolvedPassword,
          mailbox: data.mailbox,
          syncIntervalMin: data.syncIntervalMin,
          autoSyncEnabled: data.autoSyncEnabled,
        },
        select: { id: true, provider: true, host: true, port: true, secure: true, username: true, mailbox: true, syncIntervalMin: true, autoSyncEnabled: true },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "MailIntegrationConfig", cfg.id, `Updated IMAP settings (${cfg.host})`);
      return NextResponse.json(cfg);
    }

    if (entity === "mail_config_test") {
      const data = z.object({
        host: z.string().min(3),
        port: z.coerce.number().int().default(993),
        secure: z.boolean().default(true),
        username: z.string().min(3),
        password: z.string().optional(),
        mailbox: z.string().default("INBOX"),
      }).parse(body);
      const existingCfg = await prisma.mailIntegrationConfig.findUnique({ where: { companyId: ctx.companyId } });
      const pass = data.password?.trim() ? data.password : existingCfg?.password || "";
      if (!pass) return NextResponse.json({ ok: false, error: "Password is required to test connection" }, { status: 400 });
      const res = await testImapConnection({ ...data, password: pass });
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }

    if (entity === "leads_sync") {
      const res = await syncLeadsFromImap(ctx.companyId);
      return NextResponse.json(res, { status: res.error && res.imported === 0 ? 400 : 200 });
    }

    if (entity === "lead") {
      const data = z.object({
        companyName: z.string().optional(),
        pocName: z.string().optional(),
        pocMobile: z.string().optional(),
        pocEmail: z.string().email().optional().or(z.literal("")),
        location: z.string().optional(),
        subject: z.string().optional(),
        scopeOfWorks: z.string().optional(),
      }).parse(body);
      const missingFields = computeEnquiryMissingFields(data);
      const leadNo = await nextDocNumber(ctx.companyId, "LEAD", "LEAD-");
      const lead = await prisma.lead.create({
        data: {
          companyId: ctx.companyId,
          leadNo,
          source: "MANUAL",
          companyName: data.companyName || null,
          pocName: data.pocName || null,
          pocMobile: data.pocMobile || null,
          pocEmail: data.pocEmail || null,
          location: data.location || null,
          subject: data.subject || null,
          scopeOfWorks: data.scopeOfWorks || null,
          missingFields,
          status: "NEW",
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Lead", lead.id, `Created manual lead ${lead.leadNo}`);
      return NextResponse.json(lead, { status: 201 });
    }

    if (entity === "lead_confirm_to_enquiry") {
      const leadId = String(body.leadId || "");
      const lead = await prisma.lead.findFirst({ where: { id: leadId, companyId: ctx.companyId } });
      if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
      if (lead.enquiryId) return NextResponse.json({ error: "Lead already moved to an enquiry" }, { status: 409 });

      const missingFields = computeEnquiryMissingFields({
        companyName: lead.companyName,
        pocName: lead.pocName,
        pocMobile: lead.pocMobile,
        scopeOfWorks: lead.scopeOfWorks,
        location: lead.location,
      });

      const resolvedBranch = resolveBranchIdForWrite(ctx, lead.branchId || null);
      if ("error" in resolvedBranch) return resolvedBranch.error;

      const inquiryNo = await nextDocNumber(ctx.companyId, "ENQUIRY", "INQ-");
      const enq = await prisma.enquiry.create({
        data: {
          companyId: ctx.companyId,
          branchId: resolvedBranch.branchId,
          inquiryNo,
          clientType: "NEW_LEAD",
          companyName: lead.companyName?.trim() || lead.senderName?.trim() || "Pending Company",
          pocName: lead.pocName?.trim() || lead.senderName?.trim() || "Pending POC",
          pocMobile: lead.pocMobile?.trim() || "TBD",
          pocEmail: lead.pocEmail || lead.senderEmail || null,
          location: lead.location || null,
          scopeOfWorks: lead.scopeOfWorks?.trim() || lead.subject?.trim() || "TBD — clarify scope with client",
          attachmentNames: lead.attachmentNames || null,
          leadSource: lead.source === "EMAIL" ? "Email" : "Manual",
          missingFields,
          status: missingFields ? "CLARIFICATION_REQUIRED" : "RECEIVED",
          loggedByName: ctx.userName,
        },
      });

      await prisma.lead.update({
        where: { id: lead.id },
        data: {
          status: "CONFIRMED",
          enquiryId: enq.id,
          missingFields,
          reviewedBy: ctx.userName,
          reviewedAt: new Date(),
        },
      });
      await prisma.workflowTransitionLog.create({
        data: {
          companyId: ctx.companyId,
          branchId: enq.branchId,
          entityType: "ENQUIRY",
          entityId: enq.id,
          fromStage: "LEAD",
          toStage: enq.status,
          changedById: ctx.userId,
          changedBy: ctx.userName,
          comments: `Confirmed from ${lead.leadNo}`,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CONVERT", "Lead", lead.id, `Confirmed ${lead.leadNo} → ${enq.inquiryNo}`);
      return NextResponse.json({ enquiry: enq, missingFields }, { status: 201 });
    }

    if (entity === "client") {
      const data = z.object({
        name: z.string().min(2).optional(),
        trnNumber: z.string().optional().nullable(),
        phone: z.string().min(3).optional(),
        altPhone: z.string().optional().nullable(),
        email: z.string().email().optional().or(z.literal("")).nullable(),
        location: z.string().optional().nullable(),
        address: z.string().optional().nullable(),
        gradeCategoryId: z.string().optional().or(z.literal("")).nullable(),
        creditLimit: z.coerce.number().min(0).optional(),
        creditDays: z.coerce.number().int().min(0).optional(),
        oldBalance: z.coerce.number().min(0).optional(),
        registrationDate: z.string().optional().or(z.literal("")).nullable(),
        createdByName: z.string().optional().nullable(),
      }).parse(body);
      const updated = await prisma.client.updateMany({
        where: { id, companyId: ctx.companyId },
        data: {
          ...data,
          email: data.email === "" ? null : data.email,
          gradeCategoryId: data.gradeCategoryId === "" ? null : data.gradeCategoryId,
          registrationDate: data.registrationDate === "" ? null : data.registrationDate ? new Date(data.registrationDate) : undefined,
        },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Client not found" }, { status: 404 });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Client", id, `Updated client ${data.name || id}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "enquiry") {
      const existing = await prisma.enquiry.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (existing.isFinalized) {
        return NextResponse.json({ error: "Finalized enquiry is locked and read-only. Create a controlled revision/addendum if changes are needed." }, { status: 409 });
      }
      const data = z.object({
        clientType: z.enum(["NEW_LEAD", "EXISTING_CLIENT"]).optional(),
        clientId: z.string().optional().or(z.literal("")).nullable(),
        companyName: z.string().min(2).optional(),
        projectTitle: z.string().optional().nullable(),
        pocName: z.string().min(2).optional(),
        pocMobile: z.string().min(3).optional(),
        pocEmail: z.string().email().optional().or(z.literal("")).nullable(),
        sitePersonName: z.string().optional().nullable(),
        siteContactNo: z.string().optional().nullable(),
        siteEmail: z.string().email().optional().or(z.literal("")).nullable(),
        location: z.string().optional().nullable(),
        address: z.string().optional().nullable(),
        mapUrl: z.string().optional().nullable(),
        scopeOfWorks: z.string().min(3).optional(),
        referenceDrawingNo: z.string().optional().nullable(),
        deadlineDate: z.string().optional().or(z.literal("")).nullable(),
        inspectionRequired: z.boolean().optional(),
        deferredReason: z.string().optional().nullable(),
        inspectionDate: z.string().optional().or(z.literal("")).nullable(),
        leadSource: z.string().optional().nullable(),
        attachmentNames: z.string().optional().nullable(),
        loggedByName: z.string().optional().nullable(),
        remarks: z.string().optional().nullable(),
        status: z.string().optional(),
      }).parse(body);
      const missingFields = computeEnquiryMissingFields({
        companyName: data.companyName ?? existing.companyName,
        pocName: data.pocName ?? existing.pocName,
        pocMobile: data.pocMobile ?? existing.pocMobile,
        scopeOfWorks: data.scopeOfWorks ?? existing.scopeOfWorks,
        location: data.location !== undefined ? data.location : existing.location,
      });
      await prisma.enquiry.update({
        where: { id: existing.id },
        data: {
          ...data,
          missingFields,
          clientId: data.clientId === "" ? null : data.clientId,
          pocEmail: data.pocEmail === "" ? null : data.pocEmail,
          siteEmail: data.siteEmail === "" ? null : data.siteEmail,
          deadlineDate: data.deadlineDate === "" ? null : data.deadlineDate ? new Date(data.deadlineDate) : undefined,
          inspectionDate: data.inspectionDate === "" ? null : data.inspectionDate ? new Date(data.inspectionDate) : undefined,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Enquiry", id, `Updated enquiry ${data.companyName || id}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "lead_status") {
      const existing = await prisma.lead.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
      const nextStatus = z.enum(["NEW", "CONFIRMED", "HOLD", "CLOSED"]).parse(body.status);
      await prisma.lead.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          holdReason: nextStatus === "HOLD" ? (body.reason ? String(body.reason) : existing.holdReason) : existing.holdReason,
          closeReason: nextStatus === "CLOSED" ? (body.reason ? String(body.reason) : existing.closeReason) : existing.closeReason,
          reviewedBy: ctx.userName,
          reviewedAt: new Date(),
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Lead", existing.id, `Lead ${existing.leadNo} → ${nextStatus}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "enquiry_clarification_resolve") {
      const data = z.object({
        answer: z.string().min(1),
        channel: z.enum(["EMAIL", "PHONE"]).default("EMAIL"),
        evidence: z.string().optional(),
      }).parse(body);
      const clar = await prisma.enquiryClarification.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!clar) return NextResponse.json({ error: "Clarification not found" }, { status: 404 });
      await prisma.enquiryClarification.update({
        where: { id: clar.id },
        data: {
          status: "RESOLVED",
          answer: data.answer,
          channel: data.channel,
          evidence: data.evidence || null,
          resolvedBy: ctx.userName,
          resolvedAt: new Date(),
        },
      });
      return NextResponse.json({ ok: true });
    }

    if (entity === "enquiry_finalize") {
      const existing = await prisma.enquiry.findFirst({
        where: { id, companyId: ctx.companyId },
        include: { clarifications: true },
      });
      if (!existing) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (existing.clarifications.some((c) => c.status === "OPEN")) {
        return NextResponse.json({ error: "Cannot finalize while unresolved client clarifications remain open" }, { status: 409 });
      }
      await prisma.enquiry.update({
        where: { id: existing.id },
        data: {
          isFinalized: true,
          finalizedBy: ctx.userName,
          finalizedAt: new Date(),
          status: "FINALIZED",
        },
      });
      await prisma.workflowTransitionLog.create({
        data: {
          companyId: ctx.companyId,
          branchId: existing.branchId,
          entityType: "ENQUIRY",
          entityId: existing.id,
          fromStage: existing.status,
          toStage: "FINALIZED",
          changedById: ctx.userId,
          changedBy: ctx.userName,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "FINALIZE", "Enquiry", existing.id, `Finalized & locked enquiry ${existing.inquiryNo}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "inspection_decision") {
      const existing = await prisma.enquiry.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      const required = Boolean(body.inspectionRequired);
      const deferredReason = body.deferredReason ? String(body.deferredReason) : null;
      await prisma.enquiry.update({
        where: { id: existing.id },
        data: {
          inspectionRequired: required,
          deferredReason: required ? null : deferredReason,
          status: required ? "INSPECTION_SCHEDULED" : "FINALIZED",
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Enquiry", existing.id, `Inspection required: ${required ? "YES" : "NO"}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "enquiry_link_client") {
      const existing = await prisma.enquiry.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      const clientId = String(body.clientId || "");
      const client = await prisma.client.findFirst({ where: { id: clientId, companyId: ctx.companyId } });
      if (!client) return NextResponse.json({ error: "Client not found" }, { status: 404 });
      await prisma.enquiry.update({
        where: { id: existing.id },
        data: { clientId: client.id, clientType: "EXISTING_CLIENT", companyName: client.name },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Enquiry", existing.id, `Linked ${existing.inquiryNo} to client ${client.name}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "enquiry_status") {
      const existing = await prisma.enquiry.findFirst({
        where: { id, companyId: ctx.companyId },
        include: { inspections: true, boqs: true, estimations: true, quotations: true },
      });
      if (!existing) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const nextStatus = String(body.status);
      await prisma.enquiry.update({ where: { id: existing.id }, data: { status: nextStatus } });

      // Auto-create downstream panel records when advancing status
      if (nextStatus === "INSPECTION_SCHEDULED" && existing.inspections.length === 0) {
        await prisma.siteInspection.create({
          data: {
            companyId: ctx.companyId,
            branchId: existing.branchId,
            enquiryId: existing.id,
            inspectorName: ctx.userName,
            scheduledAt: existing.inspectionDate || new Date(Date.now() + 86400_000),
            status: "SCHEDULED",
          },
        });
      }
      if (nextStatus === "INSPECTION_COMPLETED") {
        if (existing.inspections.length === 0) {
          await prisma.siteInspection.create({
            data: {
              companyId: ctx.companyId,
              branchId: existing.branchId,
              enquiryId: existing.id,
              inspectorName: ctx.userName,
              scheduledAt: existing.inspectionDate || new Date(),
              actualDate: new Date(),
              status: "VERIFIED",
              verifiedBy: ctx.userName,
              verifiedAt: new Date(),
            },
          });
        } else {
          await prisma.siteInspection.updateMany({
            where: { enquiryId: existing.id, status: { not: "VERIFIED" } },
            data: { status: "VERIFIED", verifiedBy: ctx.userName, verifiedAt: new Date() },
          });
        }
      }
      if (nextStatus === "ESTIMATED" && existing.estimations.length === 0) {
        const estNo = await nextDocNumber(ctx.companyId, "ESTIMATION", "EST-");
        await prisma.estimation.create({
          data: {
            companyId: ctx.companyId,
            branchId: existing.branchId,
            estNo,
            enquiryId: existing.id,
            companyName: existing.companyName,
            currency: ctx.currency || "AED",
            scopeSummary: existing.scopeOfWorks,
            status: "DRAFT",
          },
        });
      }
      if (nextStatus === "QUOTED" && existing.quotations.length === 0) {
        const latestEst = existing.estimations[0];
        const subtotal = latestEst ? num(latestEst.proposedQuoteValue || latestEst.grandTotal) : 0;
        const taxRate = ctx.defaultTaxRate;
        const taxAmount = round2((subtotal * taxRate) / 100);
        const quoteNo = await nextDocNumber(ctx.companyId, "QUOTATION", "QTN-");
        await prisma.quotation.create({
          data: {
            companyId: ctx.companyId,
            branchId: existing.branchId,
            quoteNo,
            companyName: existing.companyName,
            subject: existing.projectTitle || existing.scopeOfWorks.slice(0, 80),
            enquiryId: existing.id,
            estimationId: latestEst?.id || null,
            subtotal,
            taxRate,
            taxAmount,
            grandTotal: round2(subtotal + taxAmount),
            approvalStatus: "DRAFT",
            clientStage: "OPEN",
            scopeIncludes: existing.scopeOfWorks,
          },
        });
      }

      await prisma.workflowTransitionLog.create({
        data: {
          companyId: ctx.companyId,
          branchId: existing.branchId,
          entityType: "ENQUIRY",
          entityId: existing.id,
          fromStage: existing.status,
          toStage: nextStatus,
          changedById: ctx.userId,
          changedBy: ctx.userName,
          reason: body.reason ? String(body.reason) : null,
        },
      });
      return NextResponse.json({ ok: true });
    }

    if (entity === "enquiry_clarification") {
      const data = z.object({
        enquiryId: z.string().min(1),
        question: z.string().min(3),
        recipient: z.string().optional(),
        channel: z.enum(["EMAIL", "PHONE"]).default("EMAIL"),
      }).parse(body);

      const enq = await prisma.enquiry.findFirst({ where: { id: data.enquiryId, companyId: ctx.companyId } });
      if (!enq) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });

      const clar = await prisma.enquiryClarification.create({
        data: {
          companyId: ctx.companyId,
          enquiryId: enq.id,
          question: data.question,
          recipient: data.recipient || enq.pocEmail || enq.pocName,
          channel: data.channel,
          status: "OPEN",
        },
      });
      if (!enq.isFinalized) {
        await prisma.enquiry.update({ where: { id: enq.id }, data: { status: "CLARIFICATION_REQUIRED" } });
      }
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "EnquiryClarification", clar.id, `Asked client on ${enq.inquiryNo}`);
      return NextResponse.json(clar, { status: 201 });
    }

    if (entity === "activity") {
      const data = z.object({
        kind: z.enum(["FOLLOW_UP", "REMINDER", "CALLBACK", "AMC"]).optional(),
        title: z.string().min(2).optional(),
        notes: z.string().optional().nullable(),
        dueDate: z.string().optional(),
        assignedTo: z.string().optional().nullable(),
        clientId: z.string().optional().or(z.literal("")).nullable(),
        enquiryId: z.string().optional().or(z.literal("")).nullable(),
      }).parse(body);
      const updated = await prisma.activity.updateMany({
        where: { id, companyId: ctx.companyId },
        data: {
          ...data,
          clientId: data.clientId === "" ? null : data.clientId,
          enquiryId: data.enquiryId === "" ? null : data.enquiryId,
          dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
        },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Follow-up not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (entity === "activity_toggle") {
      const existing = await prisma.activity.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Activity not found" }, { status: 404 });
      const nextStatus = existing.status === "DONE" ? "OPEN" : "DONE";
      await prisma.activity.update({
        where: { id: existing.id },
        data: { status: nextStatus, completedAt: nextStatus === "DONE" ? new Date() : null },
      });
      return NextResponse.json({ ok: true, status: nextStatus });
    }

    if (entity === "inspection_report_send") {
      const existing = await prisma.siteInspection.findFirst({ where: { id, companyId: ctx.companyId }, include: { enquiry: true } });
      if (!existing) return NextResponse.json({ error: "Inspection not found" }, { status: 404 });
      const subject = `${existing.enquiry.inquiryNo} — Site Inspection Report`;
      await prisma.siteInspection.update({
        where: { id: existing.id },
        data: {
          reportPdfName: body.reportPdfName ? String(body.reportPdfName) : existing.reportPdfName || "inspection-report.pdf",
          reportEmailSubject: subject,
          reportSentAt: new Date(),
          status: existing.status === "VERIFIED" ? "VERIFIED" : "REPORT_CREATED",
        },
      });
      if (existing.status !== "VERIFIED") {
        await prisma.enquiry.update({ where: { id: existing.enquiryId }, data: { status: "INSPECTION_COMPLETED" } });
      }
      await logAudit(ctx.companyId, ctx.userId, "SEND", "SiteInspection", existing.id, `Sent inspection report for ${existing.enquiry.inquiryNo}`);
      return NextResponse.json({ ok: true, subject });
    }

    if (entity === "inspection_confirm_scope") {
      const existing = await prisma.siteInspection.findFirst({ where: { id, companyId: ctx.companyId }, include: { enquiry: true } });
      if (!existing) return NextResponse.json({ error: "Inspection not found" }, { status: 404 });
      const confirmedScope = String(body.clientConfirmedScope || "").trim();
      if (!confirmedScope) return NextResponse.json({ error: "Confirmed scope is required" }, { status: 400 });
      const reportName = body.reportPdfName ? String(body.reportPdfName) : existing.reportPdfName || `${existing.enquiry?.inquiryNo || "inspection"}-report.pdf`;
      await prisma.siteInspection.update({
        where: { id: existing.id },
        data: {
          reportPdfName: reportName,
          reportEmailSubject: existing.reportEmailSubject || `${existing.enquiry?.inquiryNo || "Enquiry"} — Site Inspection Report`,
          reportSentAt: existing.reportSentAt || new Date(),
          clientConfirmedScope: confirmedScope,
          clientConfirmMethod: body.clientConfirmMethod ? String(body.clientConfirmMethod) : "Email",
          clientConfirmNotes: body.clientConfirmNotes ? String(body.clientConfirmNotes) : null,
          clientConfirmedAt: new Date(),
          status: "VERIFIED",
          verifiedBy: ctx.userName,
          verifiedAt: new Date(),
        },
      });
      // Auto-create first-time draft Estimation if none exists yet for this enquiry and move Enquiry to ESTIMATED
      const [parentEnq, existingEst] = await Promise.all([
        prisma.enquiry.findUnique({ where: { id: existing.enquiryId } }),
        prisma.estimation.findFirst({ where: { enquiryId: existing.enquiryId, companyId: ctx.companyId }, include: { lines: true } }),
      ]);
      let targetEst: any = existingEst;
      if (parentEnq && !existingEst) {
        const estNo = await nextDocNumber(ctx.companyId, "ESTIMATION", "EST-");
        targetEst = await prisma.estimation.create({
          data: {
            companyId: ctx.companyId,
            branchId: parentEnq.branchId,
            estNo,
            enquiryId: parentEnq.id,
            companyName: parentEnq.companyName,
            currency: ctx.currency || "AED",
            scopeSummary: confirmedScope,
            status: "DRAFT",
          },
          include: { lines: true },
        });
      }
      await prisma.enquiry.update({ where: { id: existing.enquiryId }, data: { status: "ESTIMATED" } });
      await logAudit(ctx.companyId, ctx.userId, "VERIFY", "SiteInspection", existing.id, `Verified inspection & moved ${existing.enquiry?.inquiryNo || existing.enquiryId} to Estimation`);
      return NextResponse.json({ ok: true, status: "VERIFIED", estimation: targetEst });
    }

    if (entity === "inspection" || entity === "inspection_update") {
      const existing = await prisma.siteInspection.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Inspection not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });

      let nextStatus = body.status ? String(body.status) : existing.status;
      if (nextStatus === "AUTO") {
        if (body.reportPdfName || existing.reportPdfName) nextStatus = "REPORT_CREATED";
        else if (body.attachmentNames || existing.attachmentNames || body.findings || existing.findings) nextStatus = "COMPLETED";
        else nextStatus = existing.status;
      }

      await prisma.siteInspection.update({
        where: { id: existing.id },
        data: {
          inspectorName: body.inspectorName ? String(body.inspectorName) : undefined,
          scheduledAt: body.scheduledAt ? new Date(body.scheduledAt) : undefined,
          actualDate: body.actualDate ? new Date(body.actualDate) : nextStatus === "VERIFIED" || nextStatus === "COMPLETED" ? new Date() : undefined,
          status: nextStatus,
          measurements: body.measurements !== undefined ? String(body.measurements || "") || null : undefined,
          siteConditions: body.siteConditions !== undefined ? String(body.siteConditions || "") || null : undefined,
          requirements: body.requirements !== undefined ? String(body.requirements || "") || null : undefined,
          voiceNotesTranscript: body.voiceNotesTranscript !== undefined ? String(body.voiceNotesTranscript || "") || null : undefined,
          rescheduleReason: body.rescheduleReason !== undefined ? String(body.rescheduleReason || "") || null : undefined,
          attachmentNames: body.attachmentNames !== undefined ? String(body.attachmentNames || "") || null : undefined,
          reportPdfName: body.reportPdfName !== undefined ? String(body.reportPdfName || "") || null : undefined,
          notes: body.notes !== undefined ? String(body.notes || "") || null : undefined,
          findings: body.findings !== undefined ? String(body.findings) : undefined,
          verifiedBy: nextStatus === "VERIFIED" ? ctx.userName : undefined,
          verifiedAt: nextStatus === "VERIFIED" ? new Date() : undefined,
        },
      });

      let targetEst: any = null;
      if (["SCHEDULED", "ACCEPTED", "IN_PROGRESS"].includes(nextStatus)) {
        await prisma.enquiry.update({ where: { id: existing.enquiryId }, data: { status: "INSPECTION_SCHEDULED" } });
      } else if (["COMPLETED", "REPORT_CREATED"].includes(nextStatus)) {
        await prisma.enquiry.update({ where: { id: existing.enquiryId }, data: { status: "INSPECTION_COMPLETED" } });
      } else if (nextStatus === "VERIFIED") {
        const [parentEnq, existingEst] = await Promise.all([
          prisma.enquiry.findUnique({ where: { id: existing.enquiryId } }),
          prisma.estimation.findFirst({ where: { enquiryId: existing.enquiryId, companyId: ctx.companyId }, include: { lines: true } }),
        ]);
        targetEst = existingEst;
        if (parentEnq && !existingEst) {
          const estNo = await nextDocNumber(ctx.companyId, "ESTIMATION", "EST-");
          targetEst = await prisma.estimation.create({
            data: {
              companyId: ctx.companyId,
              branchId: parentEnq.branchId,
              estNo,
              enquiryId: parentEnq.id,
              companyName: parentEnq.companyName,
              currency: ctx.currency || "AED",
              scopeSummary: body.findings ? String(body.findings) : existing.findings || parentEnq.scopeOfWorks,
              status: "DRAFT",
            },
            include: { lines: true },
          });
        }
        await prisma.enquiry.update({ where: { id: existing.enquiryId }, data: { status: "ESTIMATED" } });
      }
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "SiteInspection", existing.id, `Updated inspection status → ${nextStatus}`);
      return NextResponse.json({ ok: true, status: nextStatus, ...(targetEst ? { estimation: targetEst } : {}) });
    }

    if (entity === "estimation") {
      const existing = await prisma.estimation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Estimation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const incomingLines = Array.isArray(body.lines) ? body.lines : null;
      const lineSumByHead = (incomingLines || []).reduce(
        (acc: { purchase: number; labour: number; overhead: number; misc: number }, l: any) => {
          const qty = num(l.qty || 1);
          const dur = l.duration && !Number.isNaN(Number(l.duration)) && Number(l.duration) > 0 ? Number(l.duration) : 1;
          const amt = round2(qty * dur * num(l.unitCost));
          if (["PURCHASE", "MATERIAL", "FINISHING", "TRANSPORTATION", "FREIGHT", "TRANSIT", "CUSTOM_CHARGES", "IMPORT_DUTY_TAX", "CIVIL"].includes(String(l.head))) acc.purchase += amt;
          else if (String(l.head) === "LABOUR") acc.labour += amt;
          else if (["OVERHEAD", "RENTAL", "INSURANCE_CHARGE", "TRANSIT_INSURANCE"].includes(String(l.head))) acc.overhead += amt;
          else acc.misc += amt;
          return acc;
        },
        { purchase: 0, labour: 0, overhead: 0, misc: 0 },
      );
      const p = incomingLines && incomingLines.length > 0 ? round2(lineSumByHead.purchase) : num(body.purchaseTotal);
      const l = incomingLines && incomingLines.length > 0 ? round2(lineSumByHead.labour) : num(body.labourTotal);
      const o = incomingLines && incomingLines.length > 0 ? round2(lineSumByHead.overhead) : num(body.overheadTotal);
      const m = incomingLines && incomingLines.length > 0 ? round2(lineSumByHead.misc) : num(body.miscTotal);
      const grandTotal = round2(p + l + o + m);
      const markupPct = body.profitMarkupPct !== undefined ? num(body.profitMarkupPct) : num(existing.profitMarkupPct);
      const provPct = body.provisionRatePct !== undefined ? num(body.provisionRatePct) : num(existing.provisionRatePct);
      const commPct = body.commissionPct !== undefined ? num(body.commissionPct) : num(existing.commissionPct);
      const estimatedProfit = round2((grandTotal * markupPct) / 100);
      const internalProvision = round2((estimatedProfit * provPct) / 100);
      const commissionAmt = round2((grandTotal * commPct) / 100);
      const commercialFloor = round2(grandTotal + estimatedProfit + internalProvision + commissionAmt);
      const proposedQuoteValue = body.proposedQuoteValue !== undefined && num(body.proposedQuoteValue) > 0 ? round2(num(body.proposedQuoteValue)) : commercialFloor;
      const negotiableBuffer = round2(proposedQuoteValue - commercialFloor);
      if (incomingLines) {
        await prisma.estimationLine.deleteMany({ where: { estimationId: existing.id } });
      }
      await prisma.estimation.update({
        where: { id: existing.id },
        data: {
          estNo: body.estNo ? String(body.estNo).trim() : existing.estNo,
          version: existing.status === "DRAFT" ? existing.version : existing.version + 1,
          status: existing.status === "DRAFT" ? "DRAFT" : "SUBMITTED",
          ...(existing.status !== "DRAFT"
            ? {
                managerApprovedBy: null,
                managerApprovedAt: null,
                gmApprovedBy: null,
                gmApprovedAt: null,
                approvedBy: null,
                approvedAt: null,
              }
            : {}),
          projectDurationValue: body.projectDurationValue !== undefined ? (body.projectDurationValue ? Number(body.projectDurationValue) : null) : existing.projectDurationValue,
          projectDurationUnit: body.projectDurationUnit ? String(body.projectDurationUnit) : existing.projectDurationUnit,
          currency: body.currency ? String(body.currency) : existing.currency,
          scopeSummary: body.scopeSummary !== undefined ? String(body.scopeSummary || "") || null : existing.scopeSummary,
          assumptions: body.assumptions !== undefined ? String(body.assumptions || "") || null : existing.assumptions,
          purchaseTotal: p,
          labourTotal: l,
          overheadTotal: o,
          miscTotal: m,
          grandTotal,
          profitMarkupPct: markupPct,
          provisionRatePct: provPct,
          commissionPct: body.commissionPct !== undefined ? num(body.commissionPct) : existing.commissionPct,
          negotiationMode: body.negotiationMode ? String(body.negotiationMode) : existing.negotiationMode,
          negotiationValue: body.negotiationValue !== undefined ? num(body.negotiationValue) : existing.negotiationValue,
          estimatedProfit,
          internalProvision,
          commercialFloor,
          proposedQuoteValue,
          negotiableBuffer,
          notes: body.notes !== undefined ? String(body.notes) : undefined,
          ...(incomingLines && incomingLines.length > 0
            ? {
                lines: {
                  create: incomingLines.map((ln: any) => {
                    const qty = num(ln.qty || 1);
                    const dur = ln.duration && !Number.isNaN(Number(ln.duration)) && Number(ln.duration) > 0 ? Number(ln.duration) : 1;
                    const unitCost = num(ln.unitCost);
                    return {
                      head: String(ln.head || "PURCHASE"),
                      description: String(ln.description || "Item"),
                      unit: String(ln.unit || "LOT"),
                      duration: ln.duration ? String(ln.duration) : null,
                      qty,
                      unitCost,
                      totalCost: round2(qty * dur * unitCost),
                    };
                  }),
                },
              }
            : {}),
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Estimation", id, `Updated estimation ${id}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "estimation_renumber") {
      const existing = await prisma.estimation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Estimation not found" }, { status: 404 });
      const estNo = String(body.estNo || "").trim();
      if (estNo.length < 2) return NextResponse.json({ error: "Valid estimation number is required" }, { status: 400 });
      await prisma.estimation.update({ where: { id: existing.id }, data: { estNo } });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Estimation", existing.id, `Renumbered ${existing.estNo} → ${estNo}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "estimation_submit") {
      const existing = await prisma.estimation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Estimation not found" }, { status: 404 });
      await prisma.estimation.update({
        where: { id: existing.id },
        data: { status: "SUBMITTED" },
      });
      await prisma.workflowTransitionLog.create({
        data: {
          companyId: ctx.companyId,
          branchId: existing.branchId,
          entityType: "ESTIMATION",
          entityId: existing.id,
          fromStage: existing.status,
          toStage: "SUBMITTED",
          changedById: ctx.userId,
          changedBy: ctx.userName,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "SUBMIT", "Estimation", existing.id, `Submitted estimation ${existing.estNo} for approval`);
      return NextResponse.json({ ok: true, status: "SUBMITTED" });
    }

    if (entity === "estimation_approve") {
      const existing = await prisma.estimation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Estimation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });

      const stage = body.stage === "GENERAL_MANAGER" ? "GENERAL_MANAGER" : "MANAGER";
      if (!canApproveEstimationStage(ctx.role, stage, ctx.isSystemAdmin)) {
        return NextResponse.json({ error: `Role ${ctx.role} cannot approve estimation stage ${stage}` }, { status: 403 });
      }
      if (stage === "GENERAL_MANAGER" && existing.status !== "MANAGER_APPROVED" && !ctx.isSystemAdmin) {
        return NextResponse.json({ error: "Manager approval is required before GM approval" }, { status: 409 });
      }
      if (stage === "MANAGER" && num(existing.proposedQuoteValue) > 0 && num(existing.proposedQuoteValue) < num(existing.commercialFloor) && !ctx.isSystemAdmin) {
        return NextResponse.json({ error: `Quote value (${num(existing.proposedQuoteValue)}) is below Commercial Floor (${num(existing.commercialFloor)}). GM exception approval required.` }, { status: 409 });
      }

      const nextStatus = stage === "MANAGER" ? "MANAGER_APPROVED" : "APPROVED";
      await prisma.estimation.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          ...(stage === "MANAGER"
            ? { managerApprovedBy: ctx.userName, managerApprovedAt: new Date() }
            : { gmApprovedBy: ctx.userName, gmApprovedAt: new Date(), approvedBy: ctx.userName, approvedAt: new Date() }),
        },
      });
      await prisma.approvalHistory.create({
        data: {
          companyId: ctx.companyId,
          branchId: existing.branchId,
          entityType: "ESTIMATION",
          entityId: existing.id,
          revision: existing.version,
          stage,
          decision: "APPROVED",
          approverId: ctx.userId,
          approverName: ctx.userName,
          approverRole: ctx.role,
          comments: body.comments ? String(body.comments) : null,
        },
      });
      if (nextStatus === "APPROVED") {
        const existingQuote = await prisma.quotation.findFirst({ where: { estimationId: existing.id, companyId: ctx.companyId } });
        if (!existingQuote) {
          const subtotal = num(existing.proposedQuoteValue || existing.grandTotal);
          const taxRate = ctx.defaultTaxRate;
          const taxAmount = round2((subtotal * taxRate) / 100);
          const quoteNo = await nextDocNumber(ctx.companyId, "QUOTATION", "QTN-");
          await prisma.quotation.create({
            data: {
              companyId: ctx.companyId,
              branchId: existing.branchId,
              quoteNo,
              companyName: existing.companyName,
              subject: existing.scopeSummary || `${existing.companyName} — Offer`,
              enquiryId: existing.enquiryId,
              estimationId: existing.id,
              subtotal,
              taxRate,
              taxAmount,
              grandTotal: round2(subtotal + taxAmount),
              approvalStatus: "PENDING",
              clientStage: "OPEN",
              scopeIncludes: existing.scopeSummary || null,
            },
          });
        }
      }
      await logAudit(ctx.companyId, ctx.userId, "APPROVE", "Estimation", id, `Approved estimation ${id} (${stage})`);
      return NextResponse.json({ ok: true, status: nextStatus });
    }

    if (entity === "estimation_reject") {
      const existing = await prisma.estimation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Estimation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const reason = String(body.rejectionReason || "").trim();
      if (reason.length < 2) return NextResponse.json({ error: "Mandatory rejection / return reason is required" }, { status: 400 });
      const stage = body.stage === "GENERAL_MANAGER" ? "GENERAL_MANAGER" : "MANAGER";
      if (!canApproveEstimationStage(ctx.role, stage, ctx.isSystemAdmin)) {
        return NextResponse.json({ error: `Role ${ctx.role} cannot reject estimation stage ${stage}` }, { status: 403 });
      }
      await prisma.estimation.update({
        where: { id: existing.id },
        data: {
          status: "REVISED",
          rejectionReason: reason,
          managerApprovedBy: null,
          managerApprovedAt: null,
          gmApprovedBy: null,
          gmApprovedAt: null,
          approvedBy: null,
          approvedAt: null,
        },
      });
      await prisma.approvalHistory.create({
        data: {
          companyId: ctx.companyId,
          branchId: existing.branchId,
          entityType: "ESTIMATION",
          entityId: existing.id,
          revision: existing.version,
          stage,
          decision: "REVISION_REQUESTED",
          approverId: ctx.userId,
          approverName: ctx.userName,
          approverRole: ctx.role,
          rejectionReason: reason,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "REJECT", "Estimation", id, `Returned estimation ${id} (${stage}): ${reason}`);
      return NextResponse.json({ ok: true, status: "REVISED" });
    }

    if (entity === "boq") {
      const existing = await prisma.boq.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "BOQ/POQ not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const p = num(body.purchaseAmt);
      const l = num(body.labourAmt);
      const o = num(body.otherAmt);
      const incomingLines = Array.isArray(body.lines) ? body.lines : null;
      if (incomingLines) {
        await prisma.boqLine.deleteMany({ where: { boqId: existing.id } });
      }
      await prisma.boq.update({
        where: { id: existing.id },
        data: {
          docType: body.docType === "POQ" ? "POQ" : body.docType === "BOQ" ? "BOQ" : undefined,
          companyName: body.companyName ? String(body.companyName) : undefined,
          enquiryId: body.enquiryId !== undefined ? (body.enquiryId || null) : existing.enquiryId,
          estimationId: body.estimationId !== undefined ? (body.estimationId || null) : existing.estimationId,
          quotationId: body.quotationId !== undefined ? (body.quotationId || null) : existing.quotationId,
          selectedScopeOption: body.selectedScopeOption !== undefined ? String(body.selectedScopeOption || "") || null : existing.selectedScopeOption,
          workPackage: body.workPackage !== undefined ? String(body.workPackage || "") || null : existing.workPackage,
          purchaseAmt: p,
          labourAmt: l,
          otherAmt: o,
          grandTotal: round2(p + l + o),
          status: body.status ? String(body.status) : undefined,
          assumptions: body.assumptions !== undefined ? String(body.assumptions || "") || null : existing.assumptions,
          exclusions: body.exclusions !== undefined ? String(body.exclusions || "") || null : existing.exclusions,
          remarks: body.remarks !== undefined ? String(body.remarks) : undefined,
          ...(incomingLines && incomingLines.length > 0
            ? {
                lines: {
                  create: incomingLines.map((ln: any) => ({
                    service: String(ln.service || "Item"),
                    head: String(ln.head || "MATERIAL"),
                    unit: String(ln.unit || "LOT"),
                    qty: num(ln.qty || 1),
                    unitPrice: num(ln.unitPrice),
                    totalAmount: ln.totalAmount !== undefined ? round2(num(ln.totalAmount)) : round2(num(ln.qty || 1) * num(ln.unitPrice)),
                    poNumber: ln.poNumber ? String(ln.poNumber) : null,
                    poDate: ln.poDate ? new Date(ln.poDate) : null,
                  })),
                },
              }
            : {}),
        },
      });
      return NextResponse.json({ ok: true });
    }

    if (entity === "boq_status") {
      const existing = await prisma.boq.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "BOQ/POQ not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await prisma.boq.update({
        where: { id: existing.id },
        data: { status: String(body.status) },
      });
      return NextResponse.json({ ok: true });
    }

    if (entity === "quotation") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const subtotal = body.subtotal !== undefined ? num(body.subtotal) : num(existing.subtotal);
      const discountAmount = body.discountAmount !== undefined ? num(body.discountAmount) : num(existing.discountAmount);
      const netTotal = Math.max(0, round2(subtotal - discountAmount));
      const taxRate = body.taxRate !== undefined ? num(body.taxRate) : num(existing.taxRate);
      const taxAmount = round2((netTotal * taxRate) / 100);
      await prisma.quotation.update({
        where: { id: existing.id },
        data: {
          companyName: body.companyName ? String(body.companyName) : existing.companyName,
          subject: body.subject !== undefined ? String(body.subject || "") || null : existing.subject,
          projectName: body.projectName !== undefined ? String(body.projectName || "") || null : existing.projectName,
          formatType: body.formatType === "DETAILED" ? "DETAILED" : body.formatType === "CONCISE" ? "CONCISE" : existing.formatType,
          subtotal,
          discountAmount,
          taxRate,
          taxAmount,
          grandTotal: round2(netTotal + taxAmount),
          validityDays: body.validityDays !== undefined ? Number(body.validityDays) || 30 : existing.validityDays,
          scopeIncludes: body.scopeIncludes !== undefined ? String(body.scopeIncludes) : existing.scopeIncludes,
          scopeExcludes: body.scopeExcludes !== undefined ? String(body.scopeExcludes || "") || null : existing.scopeExcludes,
          refDrawings: body.refDrawings !== undefined ? String(body.refDrawings || "") || null : existing.refDrawings,
          paymentTerms: body.paymentTerms !== undefined ? String(body.paymentTerms) : existing.paymentTerms,
          termsConditions: body.termsConditions !== undefined ? String(body.termsConditions || "") || null : existing.termsConditions,
          deliveryAssumptions: body.deliveryAssumptions !== undefined ? String(body.deliveryAssumptions || "") || null : existing.deliveryAssumptions,
          remarks: body.remarks !== undefined ? String(body.remarks || "") || null : existing.remarks,
          clientPoNumber: body.clientPoNumber !== undefined ? String(body.clientPoNumber) : existing.clientPoNumber,
          clientPoDate: body.clientPoDate ? new Date(body.clientPoDate) : body.clientPoDate === "" ? null : existing.clientPoDate,
          clientPoUrl: body.clientPoUrl !== undefined ? String(body.clientPoUrl || "") || null : existing.clientPoUrl,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Quotation", existing.id, `Updated quotation ${existing.quoteNo}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "quotation_po") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      await prisma.quotation.update({
        where: { id: existing.id },
        data: {
          clientPoNumber: body.clientPoNumber ? String(body.clientPoNumber) : existing.clientPoNumber,
          clientPoDate: body.clientPoDate ? new Date(body.clientPoDate) : existing.clientPoDate,
          clientPoUrl: body.clientPoUrl ? String(body.clientPoUrl) : existing.clientPoUrl,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Quotation", existing.id, `Updated PO on ${existing.quoteNo}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "quotation_send") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (existing.approvalStatus !== "APPROVED") {
        return NextResponse.json({ error: "Quotation must be approved by Manager or GM before sending to client" }, { status: 409 });
      }
      await prisma.quotation.update({
        where: { id: existing.id },
        data: { clientStage: "SENT", sentAt: new Date() },
      });
      if (existing.enquiryId) {
        await prisma.enquiry.updateMany({ where: { id: existing.enquiryId, companyId: ctx.companyId }, data: { status: "QUOTED" } });
      }
      await logAudit(ctx.companyId, ctx.userId, "SEND", "Quotation", existing.id, `Sent quotation ${existing.quoteNo} to client`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "quotation_status") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });

      const data: Record<string, unknown> = {};
      if (body.approvalStatus) {
        if (!canApproveQuotation(ctx.role, ctx.isSystemAdmin)) {
          return NextResponse.json({ error: `Role ${ctx.role} cannot change quotation approval status` }, { status: 403 });
        }
        data.approvalStatus = String(body.approvalStatus);
        if (body.approvalStatus === "APPROVED") {
          data.approvedBy = ctx.userName;
          data.approvedByRole = ctx.role;
          data.approvedAt = new Date();
        }
      }
      if (body.clientStage) {
        data.clientStage = String(body.clientStage);
        if (body.clientStage === "SENT") data.sentAt = new Date();
        if (body.clientStage === "CONFIRMED") data.confirmedAt = new Date();
      }
      if (body.clientPoNumber !== undefined) data.clientPoNumber = String(body.clientPoNumber);
      await prisma.quotation.update({ where: { id: existing.id }, data });
      if (body.approvalStatus) {
        await prisma.approvalHistory.create({
          data: {
            companyId: ctx.companyId,
            branchId: existing.branchId,
            entityType: "QUOTATION",
            entityId: existing.id,
            revision: existing.revision,
            stage: "QUOTATION_APPROVAL",
            decision: String(body.approvalStatus),
            approverId: ctx.userId,
            approverName: ctx.userName,
            approverRole: ctx.role,
            comments: body.comments ? String(body.comments) : null,
          },
        });
      }
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unsupported patch entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "crm", action: "delete" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const url = new URL(req.url);
  const entity = url.searchParams.get("entity") || "";
  const id = url.searchParams.get("id") || "";
  if (!entity || !id) return NextResponse.json({ error: "entity and id are required" }, { status: 400 });

  try {
    if (entity === "lead") {
      const del = await prisma.lead.deleteMany({ where: { id, companyId: ctx.companyId } });
      if (del.count === 0) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Lead", id, `Deleted lead ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "client") {
      // Soft-archive to preserve invoice/project history
      const updated = await prisma.client.updateMany({ where: { id, companyId: ctx.companyId }, data: { isActive: false } });
      if (updated.count === 0) return NextResponse.json({ error: "Client not found" }, { status: 404 });
      await logAudit(ctx.companyId, ctx.userId, "ARCHIVE", "Client", id, `Archived client ${id}`);
      return NextResponse.json({ ok: true, mode: "archived" });
    }
    if (entity === "enquiry") {
      const existing = await prisma.enquiry.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (existing.isFinalized) {
        return NextResponse.json({ error: "Finalized enquiry is locked and read-only. Create a controlled revision/addendum if changes are needed." }, { status: 409 });
      }
      await prisma.enquiry.delete({ where: { id: existing.id } });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Enquiry", id, `Deleted enquiry ${id}`);
      return NextResponse.json({ ok: true, mode: "deleted" });
    }
    if (entity === "inspection") {
      const existing = await prisma.siteInspection.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Inspection not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await prisma.siteInspection.delete({ where: { id: existing.id } });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "SiteInspection", id, `Deleted inspection ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "estimation") {
      const existing = await prisma.estimation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Estimation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await prisma.estimation.delete({ where: { id: existing.id } });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Estimation", id, `Deleted estimation ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "boq") {
      const existing = await prisma.boq.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "BOQ/POQ not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await prisma.boq.delete({ where: { id: existing.id } });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "BOQ", id, `Deleted BOQ/POQ ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "quotation") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await prisma.quotation.delete({ where: { id: existing.id } });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Quotation", id, `Deleted quotation ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "activity") {
      const del = await prisma.activity.deleteMany({ where: { id, companyId: ctx.companyId } });
      if (del.count === 0) return NextResponse.json({ error: "Follow-up not found" }, { status: 404 });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Activity", id, `Deleted follow-up ${id}`);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unsupported delete entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}
