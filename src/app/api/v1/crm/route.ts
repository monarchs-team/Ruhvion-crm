import { sellingRates } from "@/lib/quotePricing";
import { NextResponse } from "next/server";
import { logged } from "@/lib/auditLog";

export const dynamic = "force-dynamic";
import { z } from "zod";
import { Enquiry, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canAccessBranchRecord, getBranchFilter, logAudit, nextDocNumber, requireTenant, resolveBranchIdForWrite, TenantContext } from "@/lib/auth";
import { approvesBothStages, canApproveEstimationStage, canApproveQuotation, canPerform, canViewDirectory, canViewUserList, canViewPrices, isFullAccessApprover, needsApprovalReason, normalizeExtraAccess } from "@/lib/permissions";
import { followUpsInBranch } from "@/lib/branchScope";
import { getOwnInspections, isMyInspection, mayReadList, panelsOf, refuseOtherPanel, refuseOtherRecords } from "@/lib/crmAccess";
import { deleteWithCopy, type BinModel } from "@/lib/recycleBin";
import { hidePrices } from "@/lib/redact";
import { handleApiError, num, round2 } from "@/lib/api";
import { withPortfolio } from "@/lib/portfolio/record";
import { hasClientPo, isOverallQuote, isPoReceived, isSupplierCopy, keepOverallName, poDetailsChanged } from "@/lib/clientPo";
import { borLineMissing } from "@/lib/borState";
import { withLeadFiles } from "@/lib/leadFiles";
import { isBelowFloor } from "@/lib/approvals";
import {
  cancelFollowUps, closeFollowUp, findFollowUpRecord, findMember, FOLLOW_UP_STAGES, FollowUpStage, followUpTitle, isFollowUpStage,
  closeOpenFollowUps, openFollowUp, refuseUntilFollowedUp, refuseWhileFollowUpOpen,
} from "@/lib/followUps";
import { markQuotationSent } from "@/lib/quotationSent";
import { missingForInspection } from "@/lib/enquiryReady";
import { canVisitSites, crmJobsOf, isVisitingJob } from "@/lib/nameLists";
import { computeEnquiryMissingFields, maybeAutoSyncLeads, syncLeadsFromImap, testImapConnection } from "@/lib/imapLeads";
import { borStep } from "@/lib/borState";
import { estimationTitle, followTitle, inspectionScope, latestScope, quotationScope, readScope, scopeText, shortTitle, withoutScope, withScope } from "@/lib/jobScope";
import { DEFAULT_QUOTE_TEMPLATES } from "@/lib/quoteTemplates";
import { answerDate, dateWaitsFor, proposeDate } from "@/lib/visitDate";
import { deselectOthers, otherHasWork, overallQuotes, refuseSecondPo, reselectOthers, supplierCopyProblem } from "@/lib/jobPo";

/** Records that carry amounts. People who cannot see prices cannot change them either. */
const PRICED_ENTITIES = new Set([
  "bor", "boq", "boq_status",
  "estimation", "estimation_revise", "estimation_renumber", "estimation_submit",
  "quotation", "quotation_revise", "quotation_send", "quotation_status", "quote_template",
  "po_receive", "po_verify", "po_choose", "po_revise", "client_old_balance_adjust",
]);

function refusePricedEntity(ctx: TenantContext, entity: string) {
  if (!PRICED_ENTITIES.has(entity) || canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess)) return null;
  return NextResponse.json({ error: `Your role (${ctx.role}) cannot work with estimations, quotations or purchase orders` }, { status: 403 });
}

const decisionNote = (body: any) => String(body.comments || body.rejectionReason || "").trim();

/** Some roles have to write why they approve, see needsApprovalReason. */
function refuseWithoutReason(ctx: TenantContext, body: any) {
  if (!needsApprovalReason(ctx.role, ctx.isSystemAdmin) || decisionNote(body).length >= 3) return null;
  return NextResponse.json({ error: "Write a reason. It is kept on record.", needsReason: true }, { status: 400 });
}

function recordApproval(
  ctx: TenantContext,
  record: { branchId: string | null; entityType: "ESTIMATION" | "QUOTATION" | "INSPECTION" | "CLIENT_PO"; entityId: string; revision?: number },
  stage: string,
  body: any,
  decision = "APPROVED",
) {
  return prisma.approvalHistory.create({
    data: {
      companyId: ctx.companyId,
      ...record,
      stage,
      decision,
      approverId: ctx.userId,
      approverName: ctx.userName,
      approverRole: ctx.role,
      comments: decisionNote(body) || null,
    },
  });
}

/** Final approval follows the first one, unless this person may give both or the price is below the commercial floor. */
function canGiveFinalApproval(ctx: TenantContext, est: { status: string; proposedQuoteValue: unknown; commercialFloor: unknown }) {
  return est.status === "MANAGER_APPROVED" || approvesBothStages(ctx.role, ctx.isSystemAdmin) || isBelowFloor(est);
}

async function refuseInspectionStart(companyId: string, enq: Enquiry) {
  const missing = missingForInspection(enq);
  if (missing.length > 0) {
    return NextResponse.json({ error: `Complete enquiry details before assigning inspection: ${missing.join(", ")}` }, { status: 400 });
  }
  if (await prisma.enquiryClarification.count({ where: { companyId, enquiryId: enq.id, status: "OPEN" } })) {
    return NextResponse.json({ error: `Resolve the open client clarification on ${enq.inquiryNo} before you assign the site inspection` }, { status: 409 });
  }
  return refuseWhileFollowUpOpen(companyId, "ENQUIRY", enq.id, "assign the site inspection");
}

/** Takes "Clarification required" off an enquiry once nothing is missing or unanswered, unless its work already started. */
async function settleClarification(enquiryId: string) {
  await prisma.enquiry.updateMany({
    where: {
      id: enquiryId, status: "CLARIFICATION_REQUIRED", missingFields: null, isFinalized: false,
      clarifications: { none: { status: "OPEN" } }, inspections: { none: {} }, boqs: { none: {} }, estimations: { none: {} }, quotations: { none: {} },
    },
    data: { status: "RECEIVED" },
  });
}

function refuseIncompleteBor(lines: unknown) {
  for (const [i, line] of (Array.isArray(lines) ? lines : []).entries()) {
    const missing = borLineMissing(line);
    if (missing) return NextResponse.json({ error: `Item ${i + 1} needs ${missing}` }, { status: 400 });
  }
  return null;
}

/** A BOR needs an approved site report. Without an inspection, an open client follow-up has to be closed first. */
async function refuseBorStart(companyId: string, enquiryId: string | null) {
  const enq = enquiryId ? await prisma.enquiry.findFirst({ where: { id: enquiryId, companyId }, include: { inspections: true } }) : null;
  if (!enq) return NextResponse.json({ error: "Choose the enquiry this BOR is for" }, { status: 400 });
  if (enq.inspections.some((i) => i.status === "REPORT_VERIFIED")) return null;
  if (!enq.inspectionRequired && enq.inspections.length === 0) return refuseWhileFollowUpOpen(companyId, "ENQUIRY", enq.id, "start the BOR");
  return NextResponse.json({ error: `The site report for ${enq.inquiryNo} must be uploaded and approved in Report Creation first` }, { status: 409 });
}

const supplierOffersSchema = z.array(z.object({
  vendorId: z.string().optional().nullable(),
  vendorName: z.string().trim().min(1, "Enter the supplier's name on every offer"),
  quoteValue: z.coerce.number().min(0).default(0),
  validUntil: z.string().optional().nullable(),
  quotationDocName: z.string().optional().nullable(),
  quotationDocUrl: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
}));

function supplierOfferRows(companyId: string, offers: z.infer<typeof supplierOffersSchema>) {
  return offers.map((o) => ({
    companyId,
    vendorId: o.vendorId || null,
    vendorName: o.vendorName,
    quoteValue: round2(o.quoteValue),
    validUntil: o.validUntil ? new Date(o.validUntil) : null,
    quotationDocName: o.quotationDocName || null,
    quotationDocUrl: o.quotationDocUrl || null,
    notes: o.notes?.trim() || null,
  }));
}

/** Carries a BOR's supplier offers into its estimation. Suppliers already compared there are left as they are. */
async function carryOffersToEstimation(companyId: string, borId: string, estimationId: string) {
  const [offers, quotes] = await Promise.all([
    prisma.borSupplierOffer.findMany({ where: { companyId, borId }, orderBy: { createdAt: "asc" } }),
    prisma.estimationVendorQuote.findMany({ where: { companyId, estimationId } }),
  ]);
  const compared = new Set(quotes.map((q) => q.vendorName.trim().toLowerCase()));
  const added = offers.filter((o) => !compared.has(o.vendorName.trim().toLowerCase()));
  if (added.length === 0) return;
  await saveRankedVendorQuotes(companyId, estimationId, [
    ...quotes,
    ...added.map((o) => ({ ...o, notes: o.notes || o.validUntil ? JSON.stringify({ remarks: o.notes || "", validUntil: o.validUntil?.toISOString().slice(0, 10) || "" }) : null })),
  ]);
}

async function saveRankedVendorQuotes(
  companyId: string,
  estimationId: string,
  rawQuotes: unknown[],
) {
  const cleaned = rawQuotes
    .map((q: any) => ({
      vendorId: typeof q?.vendorId === "string" && q.vendorId.trim() ? q.vendorId.trim() : null,
      vendorName: String(q?.vendorName || "").trim(),
      vendorPhone: q?.vendorPhone ? String(q.vendorPhone).trim() : null,
      vendorEmail: q?.vendorEmail ? String(q.vendorEmail).trim() : null,
      quoteValue: round2(num(q?.quoteValue)),
      quotationDocName: q?.quotationDocName ? String(q.quotationDocName).trim() : null,
      quotationDocUrl: q?.quotationDocUrl ? String(q.quotationDocUrl).trim() : null,
      notes: q?.notes ? String(q.notes).trim() : null,
      isSelected: Boolean(q?.isSelected),
    }))
    .filter((q) => q.vendorName.length > 0);

  await prisma.estimationVendorQuote.deleteMany({ where: { companyId, estimationId } });
  if (cleaned.length === 0) return [];

  // Ensure any newly typed vendor is saved into Vendor master for future selection
  for (const item of cleaned) {
    if (!item.vendorId) {
      const existingVendor = await prisma.vendor.findFirst({
        where: { companyId, name: { equals: item.vendorName, mode: "insensitive" } },
        select: { id: true },
      });
      if (existingVendor) {
        item.vendorId = existingVendor.id;
      } else {
        const createdVendor = await prisma.vendor.create({
          data: {
            companyId,
            name: item.vendorName,
            phone: item.vendorPhone || "TBD",
            email: item.vendorEmail,
            vendorType: "SUPPLIER",
          },
          select: { id: true },
        });
        item.vendorId = createdVendor.id;
      }
    }
  }

  // Automate ranking: sort Low -> High by quoteValue
  const ranked = [...cleaned].sort((a, b) => a.quoteValue - b.quoteValue);
  const hasExplicitSelection = ranked.some((q) => q.isSelected);

  const created = [];
  for (let i = 0; i < ranked.length; i++) {
    const q = ranked[i];
    const row = await prisma.estimationVendorQuote.create({
      data: {
        companyId,
        estimationId,
        vendorId: q.vendorId,
        vendorName: q.vendorName,
        vendorPhone: q.vendorPhone,
        vendorEmail: q.vendorEmail,
        quoteValue: q.quoteValue,
        quotationDocName: q.quotationDocName,
        quotationDocUrl: q.quotationDocUrl,
        rank: i + 1,
        isSelected: hasExplicitSelection ? q.isSelected : i === 0,
        notes: q.notes,
      },
    });
    created.push(row);
  }
  return created;
}

async function findExistingClientMatch(
  companyId: string,
  input: { companyName?: string | null; email?: string | null; phone?: string | null },
) {
  const normName = (input.companyName || "").trim().toLowerCase();
  const normEmail = (input.email || "").trim().toLowerCase();
  const normPhone = (input.phone || "").replace(/\D+/g, "");
  if (!normName && !normEmail && normPhone.length < 7) return null;

  const clients = await prisma.client.findMany({
    where: { companyId, isActive: true },
    select: { id: true, name: true, phone: true, email: true, location: true, address: true },
  });

  return (
    clients.find((c) => {
      const cName = (c.name || "").trim().toLowerCase();
      const cEmail = (c.email || "").trim().toLowerCase();
      const cPhone = (c.phone || "").replace(/\D+/g, "");
      if (normEmail && cEmail && cEmail === normEmail) return true;
      if (normPhone.length >= 7 && cPhone.length >= 7 && (cPhone.endsWith(normPhone.slice(-7)) || normPhone.endsWith(cPhone.slice(-7)))) return true;
      if (normName && cName && cName === normName) return true;
      return false;
    }) || null
  );
}

async function ensureClientForEnquiry(
  companyId: string,
  userName: string,
  input: {
    clientId?: string | null;
    companyName?: string | null;
    phone?: string | null;
    email?: string | null;
    location?: string | null;
    address?: string | null;
  },
) {
  const existing = input.clientId
    ? await prisma.client.findFirst({
        where: { id: input.clientId, companyId },
        select: { id: true, name: true, phone: true, email: true, location: true, address: true },
      })
    : await findExistingClientMatch(companyId, {
        companyName: input.companyName,
        email: input.email,
        phone: input.phone,
      });

  if (existing) {
    const patchData: Record<string, string> = {};
    if ((!existing.phone || existing.phone === "TBD") && input.phone?.trim() && input.phone.trim() !== "TBD") {
      patchData.phone = input.phone.trim();
    }
    if (!existing.email && input.email?.trim()) patchData.email = input.email.trim();
    if (!existing.location && input.location?.trim()) patchData.location = input.location.trim();
    if (!existing.address && input.address?.trim()) patchData.address = input.address.trim();
    if (Object.keys(patchData).length > 0) {
      return prisma.client.update({
        where: { id: existing.id },
        data: patchData,
        select: { id: true, name: true, phone: true, email: true, location: true, address: true },
      });
    }
    return existing;
  }

  const cleanName = (input.companyName || "").trim();
  if (cleanName.length < 2 || cleanName.toLowerCase() === "pending company") return null;

  return prisma.client.create({
    data: {
      companyId,
      name: cleanName,
      phone: input.phone?.trim() || "TBD",
      email: input.email?.trim() || null,
      location: input.location?.trim() || null,
      address: input.address?.trim() || null,
      registrationDate: new Date(),
      createdByName: userName,
      isActive: true,
    },
    select: { id: true, name: true, phone: true, email: true, location: true, address: true },
  });
}

/** The newest inspection of an enquiry, for the scope agreed on site. */
const SCOPE_INSPECTION = { where: { status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" as const }, take: 1, select: { id: true, status: true, inspectorName: true, findings: true, clientConfirmedScope: true } };

/** The scope and the project title of a job as they stand now: the latest step that has them wins. */
async function jobScopeOf(companyId: string, enquiryId: string, from: { estimation?: { notes: string | null; scopeSummary: string | null; borId: string | null } | null } = {}) {
  const [enquiry, bor] = await Promise.all([
    prisma.enquiry.findFirst({ where: { id: enquiryId, companyId }, select: { scopeOfWorks: true, projectTitle: true, inspections: SCOPE_INSPECTION } }),
    prisma.bor.findFirst({ where: { companyId, ...(from.estimation?.borId ? { id: from.estimation.borId } : { enquiryId }) }, orderBy: { updatedAt: "desc" }, select: { notes: true, projectTitle: true } }),
  ]);
  const scope = latestScope(readScope(from.estimation?.notes), readScope(bor?.notes), inspectionScope(enquiry?.inspections[0]), enquiry?.scopeOfWorks);
  const title = [estimationTitle(from.estimation?.scopeSummary), bor?.projectTitle, enquiry?.projectTitle].map((t) => t?.trim()).find(Boolean) || shortTitle(scope);
  return { scope, title };
}

function parseQuoteTemplateContent(raw: string | null | undefined, fallback: (typeof DEFAULT_QUOTE_TEMPLATES)["OVERVIEW"]) {
  const visualDefaults = {
    headerImageUrl: "",
    headerAspectRatio: "21:4",
    footerImageUrl: "",
    footerAspectRatio: "21:2",
    watermarkImageUrl: "",
    watermarkText: "",
    watermarkOpacity: 0.1,
    pageTheme: "LIGHT",
  };
  if (!raw) return { ...fallback, ...visualDefaults };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        ...fallback,
        ...visualDefaults,
        headerNote: typeof parsed.headerNote === "string" ? parsed.headerNote : fallback.headerNote,
        scopeIncludes: typeof parsed.scopeIncludes === "string" ? parsed.scopeIncludes : fallback.scopeIncludes,
        scopeExcludes: typeof parsed.scopeExcludes === "string" ? parsed.scopeExcludes : fallback.scopeExcludes,
        paymentTerms: typeof parsed.paymentTerms === "string" ? parsed.paymentTerms : fallback.paymentTerms,
        deliveryAssumptions: typeof parsed.deliveryAssumptions === "string" ? parsed.deliveryAssumptions : fallback.deliveryAssumptions,
        termsConditions: typeof parsed.termsConditions === "string" ? parsed.termsConditions : fallback.termsConditions,
        headerImageUrl: typeof parsed.headerImageUrl === "string" ? parsed.headerImageUrl : "",
        headerAspectRatio: typeof parsed.headerAspectRatio === "string" ? parsed.headerAspectRatio : "21:4",
        footerImageUrl: typeof parsed.footerImageUrl === "string" ? parsed.footerImageUrl : "",
        footerAspectRatio: typeof parsed.footerAspectRatio === "string" ? parsed.footerAspectRatio : "21:2",
        watermarkImageUrl: typeof parsed.watermarkImageUrl === "string" ? parsed.watermarkImageUrl : "",
        watermarkText: typeof parsed.watermarkText === "string" ? parsed.watermarkText : "",
        watermarkOpacity: typeof parsed.watermarkOpacity === "number" ? parsed.watermarkOpacity : 0.1,
        pageTheme: typeof parsed.pageTheme === "string" ? parsed.pageTheme : "LIGHT",
      };
    }
  } catch {
    // ignore invalid JSON and return fallback
  }
  return { ...fallback, ...visualDefaults };
}

export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "crm", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const { companyId } = ctx;
  const showPrices = canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);
  const priced = <T,>(value: T): T => (showPrices ? value : hidePrices(value));

  const url = new URL(req.url);
  const requestedBranchId = url.searchParams.get("branchId");
  const portfolioEnquiryId = url.searchParams.get("enquiryId");
  const bf = getBranchFilter(ctx, requestedBranchId);
  if ("error" in bf) return bf.error;

  // Lists of panels that this person doesn't have stay empty, and a Site Inspector gets only their own inspections.
  const panels = panelsOf(ctx);
  const directory = canViewDirectory(ctx.role, ctx.isSystemAdmin);
  // Someone with the quotations but without the estimations gets the estimation's number and status, not its amounts.
  const showEstimates = showPrices && panels.has("estimations");
  const listed = <T,>(list: Parameters<typeof mayReadList>[1], rows: () => Promise<T[]>): Promise<T[]> => (mayReadList(panels, list) ? rows() : Promise.resolve([]));

  try {
    const ownInspections = await getOwnInspections(ctx);
    const ownEnquiries = ownInspections ? { inspections: { some: ownInspections } } : {};
    if (portfolioEnquiryId) {
      const enquiry = await prisma.enquiry.findFirst({
        where: { id: portfolioEnquiryId, companyId, ...bf.where, ...ownEnquiries },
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
      if (!mayReadList(panels, "leads")) enquiry.lead = null;
      if (!mayReadList(panels, "inspections")) enquiry.inspections = [];
      if (!mayReadList(panels, "boqs")) enquiry.boqs = [];
      if (!mayReadList(panels, "estimations")) enquiry.estimations = [];
      if (!mayReadList(panels, "quotations")) enquiry.quotations = [];
      if (!mayReadList(panels, "activities")) enquiry.activities = [];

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
          detail: showEstimates ? `${e.status} · Floor ${Number(e.commercialFloor || e.grandTotal).toLocaleString()}` : e.status,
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

      return NextResponse.json({ enquiry: priced({ ...enquiry, estimations: showEstimates ? enquiry.estimations : hidePrices(enquiry.estimations.map((e) => ({ ...e, notes: null }))) }), timeline });
    }

    await maybeAutoSyncLeads(companyId);
    const [clients, leads, mailConfig, enquiries, activities, inspections, estimations, boqs, bors, quotations, services, gradeCategories, invoices, branches, memberships, employees, vendors, existingQuoteTemplates] =
      await Promise.all([
        prisma.client.findMany({ where: { companyId, isActive: true }, include: { gradeCategory: true }, orderBy: { updatedAt: "desc" } }),
        listed("leads", () => prisma.lead.findMany({ where: { companyId, ...(ctx.allBranchesAccess ? {} : { OR: [{ branchId: null }, bf.where] }) }, include: { enquiry: { select: { id: true, inquiryNo: true } }, activities: { where: { stage: "LEAD", status: { not: "CANCELLED" } }, select: { id: true, status: true, title: true } } }, orderBy: { updatedAt: "desc" } })),
        prisma.mailIntegrationConfig.findUnique({
          where: { companyId },
          select: { id: true, provider: true, host: true, port: true, secure: true, username: true, mailbox: true, syncIntervalMin: true, autoSyncEnabled: true, lastSyncAt: true, lastSyncStatus: true, lastSyncError: true },
        }),
        prisma.enquiry.findMany({ where: { companyId, ...bf.where, ...ownEnquiries }, include: { client: { select: { name: true } }, branch: { select: { id: true, name: true, code: true } }, clarifications: { orderBy: { sentAt: "desc" } }, drawings: true, activities: { where: { stage: "ENQUIRY", status: "OPEN" }, select: { id: true, status: true, title: true } } }, orderBy: { updatedAt: "desc" } }),
        listed("activities", () => prisma.activity.findMany({
          where: { companyId, ...followUpsInBranch(ctx), ...(ownInspections ? { assignedUserId: ctx.userId } : {}) },
          include: {
            client: { select: { name: true } },
            lead: { select: { leadNo: true, companyName: true } },
            enquiry: { select: { inquiryNo: true } },
            quotation: { select: { id: true, quoteNo: true, companyName: true } },
            logs: { orderBy: { logDate: "desc" } },
          },
          orderBy: { createdAt: "desc" },
        })),
        listed("inspections", () => prisma.siteInspection.findMany({ where: { companyId, ...bf.where, ...ownInspections }, include: { enquiry: { select: { inquiryNo: true, companyName: true, scopeOfWorks: true } } }, orderBy: { updatedAt: "desc" } })),
        listed("estimations", () => prisma.estimation.findMany({
          where: { companyId, ...bf.where },
          include: {
            enquiry: { select: { inquiryNo: true, scopeOfWorks: true, inspections: SCOPE_INSPECTION } },
            bor: { select: { id: true, borNo: true, status: true, revision: true, notes: true } },
            lines: true,
            vendorQuotes: { orderBy: { rank: "asc" } },
            quotations: { select: { id: true, quoteNo: true } },
          },
          orderBy: { updatedAt: "desc" },
        })),
        listed("boqs", () => prisma.boq.findMany({ where: { companyId, ...bf.where }, include: { lines: true, enquiry: { select: { inquiryNo: true } }, quotation: { select: { quoteNo: true } } }, orderBy: { updatedAt: "desc" } })),
        listed("bors", () => prisma.bor.findMany({ where: { companyId, ...bf.where }, include: { lines: true, supplierOffers: { orderBy: { createdAt: "asc" } }, enquiry: { select: { inquiryNo: true, scopeOfWorks: true, inspections: SCOPE_INSPECTION } }, estimations: { select: { id: true, estNo: true, status: true } } }, orderBy: { updatedAt: "desc" } })),
        listed("quotations", () => prisma.quotation.findMany({ where: { companyId, ...bf.where }, include: { lines: true, enquiry: { select: { inquiryNo: true } }, estimation: { select: { estNo: true } }, workOrders: { where: { status: { not: "CANCELLED" } }, select: { id: true, iwoNo: true }, take: 1 }, projects: { select: { id: true, projectCode: true }, take: 1 }, activities: { where: { stage: "QUOTATION", status: "OPEN" }, select: { id: true, status: true, title: true } } }, orderBy: { updatedAt: "desc" } })),
        prisma.serviceItem.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } }),
        prisma.gradeCategory.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } }),
        prisma.invoice.findMany({ where: { companyId, status: { not: "VOID" } }, select: { clientId: true, grandTotal: true, paidAmount: true } }),
        prisma.branch.findMany({ where: { companyId, isActive: true, ...(ctx.allBranchesAccess ? {} : { id: { in: ctx.allowedBranchIds } }) }, orderBy: { isDefault: "desc" } }),
        prisma.membership.findMany({ where: { companyId, isActive: true }, include: { user: { select: { id: true, fullName: true, email: true } } }, orderBy: { createdAt: "asc" } }),
        prisma.employee.findMany({ where: { companyId, isActive: true }, select: { id: true, fullName: true, designation: true, phone: true, email: true }, orderBy: { fullName: "asc" } }),
        prisma.vendor.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, phone: true, altPhone: true, email: true, vendorType: true, trnNumber: true, address: true, trade: true, oldBalance: true, createdAt: true }, orderBy: { createdAt: "desc" } }),
        prisma.termsTemplate.findMany({ where: { companyId, docType: { in: ["QUOTE_OVERVIEW", "QUOTE_FULL", "QUOTE_DETAILED"] } }, orderBy: { createdAt: "asc" } }),
      ]);

    const formatOrder: Array<"OVERVIEW" | "FULL_QUOTE" | "DETAILED_QUOTE"> = ["OVERVIEW", "FULL_QUOTE", "DETAILED_QUOTE"];
    const quoteTemplates = [];
    for (const fmt of formatOrder) {
      const def = DEFAULT_QUOTE_TEMPLATES[fmt];
      let rec = existingQuoteTemplates.find((t) => t.docType === def.docType);
      if (!rec) {
        rec = await prisma.termsTemplate.create({
          data: {
            companyId,
            docType: def.docType,
            title: def.title,
            content: JSON.stringify({
              headerNote: def.headerNote,
              scopeIncludes: def.scopeIncludes,
              scopeExcludes: def.scopeExcludes,
              paymentTerms: def.paymentTerms,
              deliveryAssumptions: def.deliveryAssumptions,
              termsConditions: def.termsConditions,
            }),
          },
        });
      }
      const parsed = parseQuoteTemplateContent(rec.content, def);
      quoteTemplates.push({
        id: rec.id,
        formatType: fmt,
        docType: rec.docType,
        title: rec.title,
        headerNote: parsed.headerNote,
        scopeIncludes: parsed.scopeIncludes,
        ownScopeText: parsed.scopeIncludes.trim() !== def.scopeIncludes.trim(),
        scopeExcludes: parsed.scopeExcludes,
        paymentTerms: parsed.paymentTerms,
        deliveryAssumptions: parsed.deliveryAssumptions,
        termsConditions: parsed.termsConditions,
        headerImageUrl: parsed.headerImageUrl,
        headerAspectRatio: parsed.headerAspectRatio,
        footerImageUrl: parsed.footerImageUrl,
        footerAspectRatio: parsed.footerAspectRatio,
        watermarkImageUrl: parsed.watermarkImageUrl,
        watermarkText: parsed.watermarkText,
        watermarkOpacity: parsed.watermarkOpacity,
        pageTheme: parsed.pageTheme,
      });
    }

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

    const seesUsers = canViewUserList(ctx.role, ctx.isSystemAdmin);
    const users = memberships.map((m) => ({
      id: m.user.id,
      fullName: m.user.fullName,
      email: m.user.email,
      role: m.role,
      jobs: crmJobsOf(m.role, normalizeExtraAccess(m.extraAccess)),
    }));

    const seenInspectorNames = new Set<string>();
    const inspectors: Array<{ id: string; fullName: string; designation?: string | null; phone?: string | null; email?: string | null }> = [];
    for (const emp of employees.filter((e) => isVisitingJob(e.designation))) {
      const key = emp.fullName.trim().toLowerCase();
      if (!key || seenInspectorNames.has(key)) continue;
      seenInspectorNames.add(key);
      inspectors.push({ id: emp.id, fullName: emp.fullName, designation: emp.designation, phone: emp.phone, email: emp.email });
    }
    for (const u of users.filter((x) => canVisitSites(x.role))) {
      const key = u.fullName.trim().toLowerCase();
      if (!key || seenInspectorNames.has(key)) continue;
      seenInspectorNames.add(key);
      inspectors.push({ id: u.id, fullName: u.fullName, designation: u.role, phone: null, email: u.email });
    }

    const normItemKey = (s: string) =>
      String(s || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    const itemCatalogMap = new Map<string, { key: string; name: string; category: string; unit: string }>();
    const registerCatalogItem = (name?: string | null, category?: string | null, unit?: string | null) => {
      const cleanName = String(name || "").trim();
      const key = normItemKey(cleanName);
      if (!key || itemCatalogMap.has(key)) return;
      itemCatalogMap.set(key, {
        key,
        name: cleanName,
        category: String(category || "PURCHASE").trim() || "PURCHASE",
        unit: String(unit || "NOS").trim() || "NOS",
      });
    };

    for (const b of bors) {
      for (const ln of b.lines || []) {
        registerCatalogItem(ln.itemName, ln.description, ln.unit);
      }
    }
    for (const est of estimations) {
      for (const ln of est.lines || []) {
        registerCatalogItem(ln.description, ln.head, ln.unit);
      }
    }
    for (const srv of services) {
      registerCatalogItem(srv.name, "PURCHASE", srv.unit);
    }

    const borById = new Map(bors.map((b) => [b.id, b]));
    const historicalRatesAcc = new Map<
      string,
      Map<
        string,
        {
          vendorId: string | null;
          vendorName: string;
          unitRate: number;
          sourceQty: number;
          sourceUnit: string;
          sourceTotal: number;
          estNo: string;
          estId: string;
          quotedAt: string;
        }
      >
    >();

    for (const est of estimations) {
      const linkedBor = est.borId ? borById.get(est.borId) : null;
      const srcLines: Array<{ name: string; qty: number; unit: string }> = linkedBor?.lines?.length
        ? linkedBor.lines.map((l) => ({ name: l.itemName, qty: Number(l.qty || 1) || 1, unit: l.unit || "NOS" }))
        : (est.lines || []).map((l) => ({ name: l.description, qty: Number(l.qty || 1) || 1, unit: l.unit || "NOS" }));

      for (const vq of est.vendorQuotes || []) {
        if (!vq.notes || !vq.vendorName) continue;
        let parsedNotes: any = null;
        try {
          parsedNotes = JSON.parse(vq.notes);
        } catch {
          parsedNotes = null;
        }
        const itemPrices = parsedNotes?.itemPrices;
        if (!itemPrices || typeof itemPrices !== "object") continue;
        for (const [idxStr, rawPrice] of Object.entries(itemPrices)) {
          const idx = Number(idxStr);
          const price = num(rawPrice);
          const src = srcLines[idx];
          if (!src || price <= 0) continue;
          const itemKey = normItemKey(src.name);
          if (!itemKey) continue;
          const unitRate = round2(price / (src.qty || 1));
          const supplierKey = (vq.vendorId || vq.vendorName).toLowerCase().trim();
          if (!historicalRatesAcc.has(itemKey)) historicalRatesAcc.set(itemKey, new Map());
          const bySupplier = historicalRatesAcc.get(itemKey)!;
          if (!bySupplier.has(supplierKey)) {
            bySupplier.set(supplierKey, {
              vendorId: vq.vendorId || null,
              vendorName: vq.vendorName,
              unitRate,
              sourceQty: src.qty,
              sourceUnit: src.unit,
              sourceTotal: round2(price),
              estNo: est.estNo,
              estId: est.id,
              quotedAt: new Date(vq.updatedAt || est.updatedAt).toISOString(),
            });
          }
        }
      }
    }

    const historicalSupplierRates: Record<string, Array<any>> = {};
    for (const [itemKey, bySupplier] of historicalRatesAcc.entries()) {
      historicalSupplierRates[itemKey] = Array.from(bySupplier.values()).sort((a, b) => a.unitRate - b.unitRate);
    }

    // Older records without a scope of their own show the one from the steps before them.
    const scopedBors = bors.map((b) => ({ ...b, notes: withoutScope(b.notes) || null, scopeOfWorks: latestScope(readScope(b.notes), inspectionScope(b.enquiry?.inspections[0]), b.enquiry?.scopeOfWorks) }));
    const scopedEstimations = estimations.map((e) => ({
      ...e,
      notes: withoutScope(e.notes) || null,
      bor: e.bor && { ...e.bor, notes: undefined },
      scopeOfWorks: latestScope(readScope(e.notes), readScope(e.bor?.notes), inspectionScope(e.enquiry.inspections[0]), e.enquiry.scopeOfWorks),
    }));

    return NextResponse.json({
      clients: directory ? priced(clientsWithExposure) : [],
      leads,
      mailConfig: panels.has("leads") ? mailConfig : null,
      enquiries,
      activities,
      inspections,
      // An estimation's notes also hold the chosen supplier rates.
      estimations: showEstimates ? scopedEstimations : hidePrices(scopedEstimations.map((e) => ({ ...e, notes: null }))),
      boqs: priced(boqs),
      bors: priced(scopedBors),
      quotations: priced(quotations),
      itemCatalog: Array.from(itemCatalogMap.values()),
      historicalSupplierRates: showEstimates ? historicalSupplierRates : {},
      services: priced(services),
      gradeCategories,
      branches,
      // Names are enough to choose a person. Sign-in emails go only to those who may see the user list.
      users: seesUsers ? users : users.map(({ email: _email, ...u }) => u),
      inspectors: seesUsers ? inspectors : inspectors.map((i) => ({ ...i, email: null })),
      vendors: directory ? priced(vendors) : [],
      quoteTemplates,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export const POST = logged(withPortfolio(postHandler));

async function postHandler(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "crm", action: "create" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const body = await req.json();
  const entity = String(body.entity || "");

  if (ctx.role === Role.SITE_INSPECTOR && !ctx.isSystemAdmin && !entity.startsWith("followup")) {
    return NextResponse.json({ error: "A Site Inspector records inspections that the Branch Admin assigned to them" }, { status: 403 });
  }
  const refused = refuseOtherPanel(ctx, entity) || refusePricedEntity(ctx, entity);
  if (refused) return refused;

  try {
    const elsewhere = await refuseOtherRecords(ctx, entity, body);
    if (elsewhere) return elsewhere;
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
        leadSource: z.string().optional(),
        attachmentNames: z.string().optional(),
        attachmentDocs: z.string().optional(),
        assignedUserId: z.string().optional().nullable(),
      }).parse(body);
      const owner = await findMember(ctx.companyId, data.assignedUserId || ctx.userId);
      if (data.assignedUserId && !owner) return NextResponse.json({ error: "Choose an owner from this company" }, { status: 400 });
      const missingFields = computeEnquiryMissingFields(data);
      const leadNo = await nextDocNumber(ctx.companyId, "LEAD", "LEAD-");
      const lead = await prisma.lead.create({
        data: {
          companyId: ctx.companyId,
          leadNo,
          source: data.leadSource?.trim() || "MANUAL",
          companyName: data.companyName || null,
          pocName: data.pocName || null,
          pocMobile: data.pocMobile || null,
          pocEmail: data.pocEmail || null,
          location: data.location || null,
          subject: data.subject || null,
          scopeOfWorks: data.scopeOfWorks || null,
          attachmentNames: data.attachmentNames || null,
          attachmentDocs: data.attachmentDocs || null,
          missingFields,
          assignedTo: owner?.fullName ?? ctx.userName,
          assignedUserId: owner?.id ?? ctx.userId,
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
      const includeAttachments = body.includeAttachments !== false;
      const addedFiles = z.array(z.object({ name: z.string().min(1).max(300), url: z.string().max(1000).startsWith("/api/v1/files?key="), mimeType: z.string().max(200).optional(), size: z.number().optional(), kind: z.string().max(40).optional() })).max(40).parse(includeAttachments ? body.addedFiles ?? [] : []);
      const files = withLeadFiles(lead, addedFiles);
      // A lead that nobody follows up yet may go straight to an enquiry. Once a follow-up exists, it has to be closed first.
      const isDirect = body.direct === true && !(await prisma.activity.count({ where: { companyId: ctx.companyId, stage: "LEAD", leadId: lead.id, status: { not: "CANCELLED" } } }));
      const waiting = isDirect ? null : await refuseUntilFollowedUp(ctx.companyId, "LEAD", lead.id, "turn it into an enquiry");
      if (waiting) return waiting;

      const missingFields = computeEnquiryMissingFields({
        companyName: lead.companyName,
        pocName: lead.pocName,
        pocMobile: lead.pocMobile,
        scopeOfWorks: lead.scopeOfWorks,
        location: lead.location,
      });

      const resolvedBranch = resolveBranchIdForWrite(ctx, lead.branchId || null);
      if ("error" in resolvedBranch) return resolvedBranch.error;

      const matchedClient = await ensureClientForEnquiry(ctx.companyId, ctx.userName, {
        companyName: lead.companyName,
        email: lead.pocEmail || lead.senderEmail,
        phone: lead.pocMobile,
        location: lead.location,
      });

      const inquiryNo = await nextDocNumber(ctx.companyId, "ENQUIRY", "INQ-");
      const enq = await prisma.enquiry.create({
        data: {
          companyId: ctx.companyId,
          branchId: resolvedBranch.branchId,
          inquiryNo,
          clientType: matchedClient ? "EXISTING_CLIENT" : "NEW_LEAD",
          clientId: matchedClient?.id || null,
          companyName: matchedClient?.name || lead.companyName?.trim() || lead.senderName?.trim() || "Pending Company",
          pocName: lead.pocName?.trim() || lead.senderName?.trim() || "Pending POC",
          pocMobile: lead.pocMobile?.trim() || matchedClient?.phone || "TBD",
          pocEmail: lead.pocEmail || lead.senderEmail || matchedClient?.email || null,
          location: lead.location || matchedClient?.location || null,
          address: matchedClient?.address || null,
          projectTitle: shortTitle(lead.scopeOfWorks) || shortTitle(lead.subject) || null,
          scopeOfWorks: lead.scopeOfWorks?.trim() || lead.subject?.trim() || "TBD — clarify scope with client",
          attachmentNames: includeAttachments ? files.attachmentNames : null,
          leadAttachments: includeAttachments ? files.attachmentDocs : null,
          leadSource: lead.source === "EMAIL" ? "Email" : lead.source === "MANUAL" ? "Manual" : lead.source,
          missingFields,
          status: missingFields ? "CLARIFICATION_REQUIRED" : "RECEIVED",
          loggedByName: ctx.userName,
        },
      });

      if (includeAttachments && files.attachmentDocs) {
        try {
          const docs = JSON.parse(files.attachmentDocs) as Array<{ name?: string; url?: string }>;
          if (Array.isArray(docs) && docs.length > 0) {
            await prisma.drawing.createMany({
              data: docs
                .filter((d) => d?.name && d?.url)
                .map((d) => ({
                  companyId: ctx.companyId,
                  enquiryId: enq.id,
                  label: String(d.name),
                  url: String(d.url),
                  addedBy: ctx.userName,
                })),
            });
          }
        } catch {
          // ignore invalid attachmentDocs JSON
        }
      }

      await prisma.lead.update({
        where: { id: lead.id },
        data: {
          status: "CONFIRMED",
          enquiryId: enq.id,
          ...files,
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
          comments: isDirect ? `Direct enquiry from ${lead.leadNo}, without a lead follow-up` : `Confirmed from ${lead.leadNo}`,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CONVERT", "Lead", lead.id, `${isDirect ? "Direct enquiry:" : "Confirmed"} ${lead.leadNo} → ${enq.inquiryNo}`);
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
        concernPerson: z.string().optional(),
        callStatus: z.string().optional(),
        callNotes: z.string().optional(),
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
          concernPerson: data.concernPerson || null,
          callStatus: data.callStatus || null,
          callNotes: data.callNotes || null,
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

      const matchedClient = await ensureClientForEnquiry(ctx.companyId, ctx.userName, {
        clientId: data.clientId || null,
        companyName: data.companyName,
        email: data.pocEmail,
        phone: data.pocMobile,
        location: data.location,
        address: data.address,
      });
      const resolvedClientId = data.clientId || matchedClient?.id || null;
      const resolvedClientType = resolvedClientId ? "EXISTING_CLIENT" : data.clientType;

      const inquiryNo = await nextDocNumber(ctx.companyId, "ENQUIRY", "INQ-");
      const enq = await prisma.enquiry.create({
        data: {
          companyId: ctx.companyId,
          branchId: resolvedBranch.branchId,
          inquiryNo,
          clientType: resolvedClientType,
          clientId: resolvedClientId,
          companyName: data.companyName,
          projectTitle: data.projectTitle?.trim() || shortTitle(data.scopeOfWorks) || null,
          pocName: data.pocName,
          pocMobile: data.pocMobile,
          pocEmail: data.pocEmail || matchedClient?.email || null,
          sitePersonName: data.sitePersonName || null,
          siteContactNo: data.siteContactNo || null,
          siteEmail: data.siteEmail || null,
          location: data.location || matchedClient?.location || null,
          address: data.address || matchedClient?.address || null,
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
      await prisma.enquiry.update({ where: { id: enq.id }, data: { status: "CLARIFICATION_REQUIRED" } });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "EnquiryClarification", clar.id, `Asked client on ${enq.inquiryNo}`);
      return NextResponse.json(clar, { status: 201 });
    }

    if (entity === "activity") {
      const data = z.object({
        stage: z.enum(FOLLOW_UP_STAGES),
        recordId: z.string().min(1, "Choose the lead, enquiry or quotation to follow up"),
        title: z.string().optional(),
        notes: z.string().optional(),
        dueDate: z.string().min(4),
        assignedUserId: z.string().optional().nullable(),
      }).parse(body);

      const record = await findFollowUpRecord(ctx.companyId, data.stage, data.recordId);
      if (!record) return NextResponse.json({ error: "Lead, enquiry or quotation not found" }, { status: 404 });
      if (!isSharedLead(data.stage, record.branchId) && !canAccessBranchRecord(ctx, record.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (await prisma.activity.count({ where: { ...record.where, status: "OPEN" } })) {
        return NextResponse.json({ error: `${record.label} already has an open follow-up. Add a log to it instead.` }, { status: 409 });
      }
      const assignee = await findMember(ctx.companyId, data.assignedUserId || ctx.userId);
      if (data.assignedUserId && !assignee) return NextResponse.json({ error: "Choose a person from this company" }, { status: 400 });

      const activity = await prisma.activity.create({
        data: {
          companyId: ctx.companyId,
          ...record.link,
          stage: data.stage,
          title: data.title?.trim() || followUpTitle(record),
          notes: data.notes || null,
          dueDate: new Date(data.dueDate),
          assignedTo: assignee?.fullName ?? ctx.userName,
          assignedUserId: assignee?.id ?? ctx.userId,
        },
      });
      // A lead from email has no owner until someone follows it up.
      if (data.stage === "LEAD") {
        await prisma.lead.updateMany({
          where: { id: data.recordId, companyId: ctx.companyId, assignedUserId: null },
          data: { assignedTo: activity.assignedTo, assignedUserId: activity.assignedUserId },
        });
      }
      return NextResponse.json(activity, { status: 201 });
    }

    if (entity === "followup_daily_log") {
      const data = z.object({
        activityId: z.string().min(1),
        logDate: z.string().optional(),
        remarks: z.string().min(2),
        nextFollowUpDate: z.string().optional().or(z.literal("")),
      }).parse(body);

      const act = await prisma.activity.findFirst({ where: { id: data.activityId, companyId: ctx.companyId } });
      if (!act) return NextResponse.json({ error: "Follow-up not found" }, { status: 404 });

      const log = await prisma.followUpLog.create({
        data: {
          companyId: ctx.companyId,
          activityId: act.id,
          stage: act.stage,
          logDate: data.logDate ? new Date(data.logDate) : new Date(),
          loggedByUserId: ctx.userId,
          loggedByName: ctx.userName,
          remarks: data.remarks.trim(),
          nextFollowUpDate: data.nextFollowUpDate ? new Date(data.nextFollowUpDate) : null,
        },
      });

      if (data.nextFollowUpDate) {
        await prisma.activity.update({ where: { id: act.id }, data: { dueDate: new Date(data.nextFollowUpDate) } });
      }
      return NextResponse.json(log, { status: 201 });
    }

    if (entity === "vendor") {
      const data = z.object({
        name: z.string().min(2),
        vendorType: z.enum(["SUPPLIER", "SUBCONTRACTOR"]).default("SUPPLIER"),
        phone: z.string().min(2),
        altPhone: z.string().optional(),
        email: z.string().email().optional().or(z.literal("")),
        trnNumber: z.string().optional(),
        address: z.string().optional(),
        trade: z.string().optional(),
        oldBalance: z.coerce.number().min(0).default(0),
      }).parse(body);

      const vendor = await prisma.vendor.create({
        data: {
          companyId: ctx.companyId,
          name: data.name.trim(),
          vendorType: data.vendorType,
          phone: data.phone.trim(),
          altPhone: data.altPhone?.trim() || null,
          email: data.email?.trim() || null,
          trnNumber: data.trnNumber?.trim() || null,
          address: data.address?.trim() || null,
          trade: data.trade?.trim() || null,
          oldBalance: data.oldBalance,
          createdByName: ctx.userName,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Vendor", vendor.id, `Created vendor ${vendor.name}`);
      return NextResponse.json(vendor, { status: 201 });
    }

    if (entity === "inspector") {
      const data = z.object({
        fullName: z.string().min(2),
        designation: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().email().optional().or(z.literal("")),
      }).parse(body);

      const empCode = await nextDocNumber(ctx.companyId, "EMP", "EMP-");
      const emp = await prisma.employee.create({
        data: {
          companyId: ctx.companyId,
          empCode,
          fullName: data.fullName.trim(),
          designation: data.designation?.trim() || "Inspector",
          phone: data.phone?.trim() || "",
          email: data.email?.trim() || null,
          isActive: true,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Employee", emp.id, `Added inspector ${emp.fullName}`);
      return NextResponse.json({ id: emp.id, fullName: emp.fullName, designation: emp.designation, phone: emp.phone, email: emp.email }, { status: 201 });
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
        snapshotCompany: z.string().optional(),
        snapshotSitePerson: z.string().optional(),
        snapshotSiteContact: z.string().optional(),
        snapshotLocation: z.string().optional(),
        snapshotScope: z.string().optional(),
      }).parse(body);

      const enq = await prisma.enquiry.findFirst({ where: { id: data.enquiryId, companyId: ctx.companyId } });
      if (!enq) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, enq.branchId)) {
        return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      }
      const existingActiveInsp = await prisma.siteInspection.findFirst({
        where: { companyId: ctx.companyId, enquiryId: enq.id, status: { not: "CANCELLED" } },
        select: { id: true, inspectorName: true },
      });
      if (existingActiveInsp) {
        return NextResponse.json(
          { error: `Site inspection is already assigned for ${enq.inquiryNo} (${existingActiveInsp.inspectorName}). Edit the existing inspection instead.` },
          { status: 409 },
        );
      }
      const notReady = await refuseInspectionStart(ctx.companyId, enq);
      if (notReady) return notReady;

      const inspectionDate = { ...proposeDate({}, "OFFICE", ctx.userName, new Date(data.scheduledAt)) };
      const insp = await prisma.siteInspection.create({
        data: {
          companyId: ctx.companyId,
          branchId: enq.branchId,
          enquiryId: enq.id,
          inspectorName: data.inspectorName,
          ...inspectionDate,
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
      await prisma.enquiry.update({
        where: { id: enq.id },
        data: {
          status: "INSPECTION_SCHEDULED",
          ...(data.snapshotCompany !== undefined && data.snapshotCompany.trim() ? { companyName: data.snapshotCompany.trim() } : {}),
          ...(data.snapshotSitePerson !== undefined ? { sitePersonName: data.snapshotSitePerson.trim() || null } : {}),
          ...(data.snapshotSiteContact !== undefined ? { siteContactNo: data.snapshotSiteContact.trim() || null } : {}),
          ...(data.snapshotLocation !== undefined ? { address: data.snapshotLocation.trim() || null } : {}),
          ...(data.snapshotScope !== undefined && data.snapshotScope.trim() ? { scopeOfWorks: data.snapshotScope.trim(), projectTitle: followTitle(enq.projectTitle, enq.scopeOfWorks, data.snapshotScope) || null } : {}),
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "SiteInspection", insp.id, `Scheduled site inspection for ${enq.inquiryNo}`);
      return NextResponse.json(insp, { status: 201 });
    }

    if (entity === "bor") {
      const incomplete = refuseIncompleteBor(body.lines);
      if (incomplete) return incomplete;
      const data = z.object({
        enquiryId: z.string().optional(),
        inspectionId: z.string().optional(),
        companyName: z.string().min(1),
        projectTitle: z.string().optional(),
        scopeOfWorks: z.string().max(10000).optional(),
        notes: z.string().optional(),
        lines: z.array(z.object({
          itemName: z.string().min(1),
          description: z.string().optional(),
          unit: z.string().default("NOS"),
          qty: z.coerce.number().min(0).default(1),
          unitPrice: z.coerce.number().min(0).default(0),
          notes: z.string().optional(),
        })).default([]),
        supplierOffers: supplierOffersSchema.default([]),
      }).parse(body);

      const resolvedBranch = resolveBranchIdForWrite(ctx, body.branchId || null);
      if ("error" in resolvedBranch) return resolvedBranch.error;

      const notReady = await refuseBorStart(ctx.companyId, data.enquiryId || null);
      if (notReady) return notReady;

      const totalAmount = round2(data.lines.reduce((s, l) => s + round2(l.qty * l.unitPrice), 0));
      const borNo = await nextDocNumber(ctx.companyId, "BOR", "BOR-");
      const bor = await prisma.bor.create({
        data: {
          companyId: ctx.companyId,
          branchId: resolvedBranch.branchId,
          borNo,
          enquiryId: data.enquiryId || null,
          inspectionId: data.inspectionId || null,
          companyName: data.companyName.trim(),
          projectTitle: data.projectTitle?.trim() || shortTitle(data.scopeOfWorks) || null,
          totalAmount,
          revision: 1,
          status: data.lines.length ? "READY" : "DRAFT",
          notes: withScope(data.notes, data.scopeOfWorks),
          lines: {
            create: data.lines.map((l) => ({
              itemName: l.itemName.trim(),
              description: l.description?.trim() || null,
              unit: l.unit.trim() || "NOS",
              qty: l.qty,
              unitPrice: l.unitPrice,
              lineTotal: round2(l.qty * l.unitPrice),
              notes: l.notes?.trim() || null,
            })),
          },
          supplierOffers: { create: supplierOfferRows(ctx.companyId, data.supplierOffers) },
        },
        include: { lines: true, supplierOffers: true },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "BOR", bor.id, `Created BOR ${bor.borNo} (${ctx.currency} ${totalAmount})`);
      return NextResponse.json(bor, { status: 201 });
    }

    if (entity === "estimation") {
      const data = z.object({
        enquiryId: z.string().min(1),
        borId: z.string().optional(),
        syncToBor: z.boolean().optional(),
        projectDurationValue: z.coerce.number().int().min(0).optional(),
        projectDurationUnit: z.enum(["DAYS", "MONTHS"]).default("DAYS"),
        currency: z.string().min(2).max(10).default(ctx.currency || "AED"),
        scopeSummary: z.string().optional(),
        scopeOfWorks: z.string().max(10000).optional(),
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
        status: z.enum(["DRAFT", "COMPLETED", "SUBMITTED"]).optional(),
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
      if (!data.borId) {
        return NextResponse.json({ error: "Direct estimation is disabled. Please finalize a BOR first and move to Estimation." }, { status: 409 });
      }
      const linkedBor = await prisma.bor.findFirst({
        where: { id: data.borId, companyId: ctx.companyId },
        select: { id: true, status: true },
      });
      if (!linkedBor || linkedBor.status !== "FINALIZED") {
        return NextResponse.json({ error: "Selected BOR must be Finalized before moving to Estimation." }, { status: 409 });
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
          borId: data.borId || null,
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
          status: data.status || "COMPLETED",
          notes: withScope(data.notes, data.scopeOfWorks),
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
      if (Array.isArray(body.vendorQuotes)) {
        await saveRankedVendorQuotes(ctx.companyId, est.id, body.vendorQuotes);
      }
      if (data.borId && data.lines?.length) {
        await prisma.borLine.deleteMany({ where: { borId: data.borId } });
        const borTotal = round2(data.lines.reduce((s, l) => s + round2(l.qty * l.unitCost), 0));
        await prisma.bor.update({
          where: { id: data.borId },
          data: {
            totalAmount: borTotal,
            lines: {
              create: data.lines.map((l) => ({
                itemName: l.description,
                unit: l.unit || "NOS",
                qty: l.qty,
                unitPrice: l.unitCost,
                lineTotal: round2(l.qty * l.unitCost),
              })),
            },
          },
        });
      }
      await prisma.enquiry.update({ where: { id: enq.id }, data: { status: "ESTIMATED" } });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Estimation", est.id, `Created estimation ${est.estNo} (${ctx.currency} ${grandTotal})`);
      const fullEst = await prisma.estimation.findUnique({
        where: { id: est.id },
        include: { lines: true, vendorQuotes: { orderBy: { rank: "asc" } }, bor: true },
      });
      return NextResponse.json(fullEst || est, { status: 201 });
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
        formatType: z.enum(["OVERVIEW", "FULL_QUOTE", "DETAILED_QUOTE", "CONCISE", "DETAILED"]).default("OVERVIEW"),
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
        optionalOfferHeading: z.string().optional(),
        optionalOfferLines: z.string().optional(),
        lines: z.array(z.object({
          description: z.string().min(1),
          duration: z.string().optional(),
          unit: z.string().default("LOT"),
          qty: z.coerce.number().min(0).default(1),
          unitPrice: z.coerce.number().min(0).default(0),
        })).optional(),
      }).parse(body);

      if (!data.estimationId) {
        return NextResponse.json({ error: "Choose the approved estimation this quotation is based on" }, { status: 400 });
      }
      const est = await prisma.estimation.findFirst({ where: { id: data.estimationId, companyId: ctx.companyId } });
      if (!est) return NextResponse.json({ error: "Linked estimation not found" }, { status: 404 });
      if (est.status !== "APPROVED") {
        return NextResponse.json({ error: "The estimation must have its final approval before creating a quotation" }, { status: 409 });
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
          optionalOfferHeading: data.optionalOfferHeading || null,
          optionalOfferLines: data.optionalOfferLines || null,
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

    return NextResponse.json({ error: "Unsupported entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** A lead without a branch is shared by the whole company until it becomes an enquiry. */
const isSharedLead = (stage: string, branchId: string | null) => stage === "LEAD" && !branchId;

export const PATCH = logged(withPortfolio(patchHandler));

async function patchHandler(req: Request) {
  const body = await req.json();
  const entity = String(body.entity || "");
  const id = String(body.id || "");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const verifiesInspection = (entity === "inspection" || entity === "inspection_update") && ["VERIFIED", "REPORT_VERIFIED"].includes(String(body.status));
  const needsApprove = entity === "estimation_approve" || entity === "estimation_reject" || verifiesInspection || entity === "inspection_confirm_scope" || entity === "po_verify" || entity === "po_choose" || (entity === "quotation_status" && Boolean(body.approvalStatus));
  const auth = await requireTenant(req, undefined, { module: "crm", action: needsApprove ? "approve" : "edit" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;

  if (ctx.role === Role.SITE_INSPECTOR && !["inspection", "inspection_update", "inspection_date", "activity", "activity_toggle"].includes(entity)) {
    return NextResponse.json({ error: "Site Inspector can only update inspections and follow-up activities" }, { status: 403 });
  }
  const refused = (needsApprove ? null : refuseOtherPanel(ctx, entity)) || refusePricedEntity(ctx, entity) || (needsApprove && entity !== "po_choose" ? refuseWithoutReason(ctx, body) : null);
  if (refused) return refused;
  // Someone who cannot see a balance gets a blank one back, which must not overwrite the real figure.
  const canSetBalances = canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);

  try {
    const elsewhere = await refuseOtherRecords(ctx, entity, body);
    if (elsewhere) return elsewhere;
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
      const existing = await prisma.lead.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
      if (existing.enquiryId) return NextResponse.json({ error: "This lead is already an enquiry and is kept as it was" }, { status: 409 });
      const { assignedUserId, ...details } = z.object({
        companyName: z.string().optional().nullable(),
        pocName: z.string().optional().nullable(),
        pocMobile: z.string().optional().nullable(),
        pocEmail: z.string().email().optional().or(z.literal("")).nullable(),
        location: z.string().optional().nullable(),
        subject: z.string().optional().nullable(),
        scopeOfWorks: z.string().optional().nullable(),
        assignedUserId: z.string().optional().nullable(),
      }).parse(body);
      const changes = Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined).map(([key, v]) => [key, v || null]));
      const owner = assignedUserId ? await findMember(ctx.companyId, assignedUserId) : null;
      if (assignedUserId && !owner) return NextResponse.json({ error: "Choose an owner from this company" }, { status: 400 });

      const lead = await prisma.lead.update({
        where: { id: existing.id },
        data: {
          ...changes,
          missingFields: computeEnquiryMissingFields({ ...existing, ...changes }),
          ...(owner ? { assignedTo: owner.fullName, assignedUserId: owner.id } : {}),
        },
      });
      if (owner && lead.status !== "CLOSED") {
        await prisma.activity.updateMany({
          where: { companyId: ctx.companyId, stage: "LEAD", leadId: lead.id, status: "OPEN" },
          data: { assignedTo: owner.fullName, assignedUserId: owner.id },
        });
      }
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Lead", lead.id, `Updated lead ${lead.leadNo}${owner ? `, owner ${owner.fullName}` : ""}`);
      return NextResponse.json(lead);
    }

    if (entity === "vendor") {
      const data = z.object({
        name: z.string().min(2),
        vendorType: z.enum(["SUPPLIER", "SUBCONTRACTOR"]).default("SUPPLIER"),
        phone: z.string().min(2),
        altPhone: z.string().optional(),
        email: z.string().email().optional().or(z.literal("")),
        trnNumber: z.string().optional(),
        address: z.string().optional(),
        trade: z.string().optional(),
        oldBalance: z.coerce.number().min(0).default(0),
      }).parse(body);
      const updated = await prisma.vendor.updateMany({
        where: { id, companyId: ctx.companyId },
        data: {
          name: data.name.trim(),
          vendorType: data.vendorType,
          phone: data.phone.trim(),
          altPhone: data.altPhone?.trim() || null,
          email: data.email?.trim() || null,
          trnNumber: data.trnNumber?.trim() || null,
          address: data.address?.trim() || null,
          trade: data.trade?.trim() || null,
          oldBalance: canSetBalances ? data.oldBalance : undefined,
        },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Vendor not found" }, { status: 404 });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Vendor", id, `Updated vendor ${data.name}`);
      return NextResponse.json({ ok: true });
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
        concernPerson: z.string().optional().nullable(),
        callStatus: z.string().optional().nullable(),
        callNotes: z.string().optional().nullable(),
      }).parse(body);
      const updated = await prisma.client.updateMany({
        where: { id, companyId: ctx.companyId },
        data: {
          ...data,
          creditLimit: canSetBalances ? data.creditLimit : undefined,
          oldBalance: canSetBalances ? data.oldBalance : undefined,
          email: data.email === "" ? null : data.email,
          gradeCategoryId: data.gradeCategoryId === "" ? null : data.gradeCategoryId,
          registrationDate: data.registrationDate === "" ? null : data.registrationDate ? new Date(data.registrationDate) : undefined,
        },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Client not found" }, { status: 404 });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Client", id, `Updated client ${data.name || id}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "client_old_balance_adjust") {
      const existing = await prisma.client.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Client not found" }, { status: 404 });
      const mode = String(body.mode || "ADD"); // ADD | PAY
      const amt = Math.max(0, Number(body.amount || 0));
      if (amt <= 0) return NextResponse.json({ error: "Amount must be greater than 0" }, { status: 400 });
      const current = Number(existing.oldBalance || 0);
      const nextBal = mode === "PAY" ? Math.max(0, current - amt) : current + amt;
      await prisma.client.update({ where: { id: existing.id }, data: { oldBalance: nextBal } });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Client", existing.id, `${mode === "PAY" ? "Paid" : "Added"} old balance ${amt} on ${existing.name}`);
      return NextResponse.json({ ok: true, oldBalance: nextBal });
    }

    if (entity === "enquiry") {
      const existing = await prisma.enquiry.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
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
      await settleClarification(existing.id);
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Enquiry", id, `Updated enquiry ${data.companyName || id}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "lead_status") {
      const existing = await prisma.lead.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
      if (existing.enquiryId) return NextResponse.json({ error: "This lead is already an enquiry" }, { status: 409 });
      const nextStatus = z.enum(["NEW", "HOLD", "CLOSED"]).parse(body.status);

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
      if (nextStatus === "CLOSED") {
        const record = await findFollowUpRecord(ctx.companyId, "LEAD", existing.id);
        if (record) await cancelFollowUps(record);
      }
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
      await settleClarification(clar.enquiryId);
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
      const notReady = required
        ? await refuseInspectionStart(ctx.companyId, existing)
        : await refuseWhileFollowUpOpen(ctx.companyId, "ENQUIRY", existing.id, "skip the site inspection");
      if (notReady) return notReady;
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
      const approvedEst = existing.estimations.find((e) => e.status === "APPROVED");
      if (nextStatus === "QUOTED" && !approvedEst) {
        return NextResponse.json({ error: "Approve the estimation before moving this enquiry to Quoted" }, { status: 409 });
      }
      if (nextStatus === "ESTIMATED" && existing.estimations.length === 0) {
        return NextResponse.json({ error: "Finalize the BOR to start the estimation" }, { status: 409 });
      }
      if (["INSPECTION_SCHEDULED", "INSPECTION_COMPLETED"].includes(nextStatus) && existing.inspections.length === 0) {
        const notReady = await refuseInspectionStart(ctx.companyId, existing);
        if (notReady) return notReady;
      }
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
              status: "COMPLETED",
            },
          });
        } else {
          // Completed is not verified: verifying is an approval and is done on the inspection itself.
          await prisma.siteInspection.updateMany({
            where: { enquiryId: existing.id, status: { in: ["SCHEDULED", "ACCEPTED", "IN_PROGRESS"] } },
            data: { status: "COMPLETED", actualDate: new Date() },
          });
        }
      }
      if (nextStatus === "QUOTED" && existing.quotations.length === 0) {
        const job = await jobScopeOf(ctx.companyId, existing.id, { estimation: approvedEst });
        const subtotal = num(approvedEst!.proposedQuoteValue || approvedEst!.grandTotal);
        const taxRate = ctx.defaultTaxRate;
        const taxAmount = round2((subtotal * taxRate) / 100);
        const quoteNo = await nextDocNumber(ctx.companyId, "QUOTATION", "QTN-");
        await prisma.quotation.create({
          data: {
            companyId: ctx.companyId,
            branchId: existing.branchId,
            quoteNo,
            companyName: existing.companyName,
            subject: job.title || existing.companyName,
            projectName: job.title || null,
            enquiryId: existing.id,
            estimationId: approvedEst!.id,
            subtotal,
            taxRate,
            taxAmount,
            grandTotal: round2(subtotal + taxAmount),
            approvalStatus: "DRAFT",
            clientStage: "OPEN",
            scopeIncludes: job.scope || null,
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
      await prisma.enquiry.update({ where: { id: enq.id }, data: { status: "CLARIFICATION_REQUIRED" } });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "EnquiryClarification", clar.id, `Asked client on ${enq.inquiryNo}`);
      return NextResponse.json(clar, { status: 201 });
    }

    if (entity === "activity") {
      const data = z.object({
        title: z.string().min(2).optional(),
        notes: z.string().optional().nullable(),
        dueDate: z.string().optional(),
        assignedUserId: z.string().optional().nullable(),
      }).parse(body);
      const assignee = data.assignedUserId ? await findMember(ctx.companyId, data.assignedUserId) : null;
      if (data.assignedUserId && !assignee) return NextResponse.json({ error: "Choose a person from this company" }, { status: 400 });
      const updated = await prisma.activity.updateMany({
        where: { id, companyId: ctx.companyId },
        data: {
          title: data.title,
          notes: data.notes,
          dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
          ...(assignee ? { assignedTo: assignee.fullName, assignedUserId: assignee.id } : {}),
        },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Follow-up not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (entity === "activity_toggle") {
      const existing = await prisma.activity.findFirst({ where: { id, companyId: ctx.companyId }, include: { _count: { select: { logs: true } } } });
      if (!existing) return NextResponse.json({ error: "Activity not found" }, { status: 404 });
      const nextStatus = existing.status === "OPEN" ? "DONE" : "OPEN";
      const remarks = String(body.remarks || "").trim();
      if (nextStatus === "DONE" && isFollowUpStage(existing.stage) && remarks.length < 3 && existing._count.logs === 0) {
        return NextResponse.json({ error: "Write what the client said before closing this follow-up", needsRemarks: true }, { status: 400 });
      }
      await prisma.activity.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          completedAt: nextStatus === "DONE" ? new Date() : null,
          ...(remarks
            ? { logs: { create: { companyId: ctx.companyId, stage: existing.stage, loggedByUserId: ctx.userId, loggedByName: ctx.userName, remarks } } }
            : {}),
        },
      });
      return NextResponse.json({ ok: true, status: nextStatus });
    }

    if (entity === "followup_close") {
      const data = z.object({
        stage: z.enum(FOLLOW_UP_STAGES),
        remarks: z.string().trim().min(3, "Write what the client said"),
      }).parse(body);
      const record = await findFollowUpRecord(ctx.companyId, data.stage as FollowUpStage, id);
      if (!record) return NextResponse.json({ error: "Lead, enquiry or quotation not found" }, { status: 404 });
      if (!isSharedLead(data.stage, record.branchId) && !canAccessBranchRecord(ctx, record.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await closeFollowUp(ctx, record, data.remarks);
      await logAudit(ctx.companyId, ctx.userId, "CLOSE", "FollowUp", id, `Closed the follow-up on ${record.label}`);
      return NextResponse.json({ ok: true });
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
          // The report comes next and starts with what was agreed here.
          findings: confirmedScope,
          clientConfirmMethod: body.clientConfirmMethod ? String(body.clientConfirmMethod) : "Email",
          clientConfirmNotes: body.clientConfirmNotes ? String(body.clientConfirmNotes) : null,
          clientConfirmedAt: new Date(),
          status: "VERIFIED",
          verifiedBy: ctx.userName,
          verifiedAt: new Date(),
        },
      });
      await recordApproval(ctx, { branchId: existing.branchId, entityType: "INSPECTION", entityId: existing.id }, "SITE_INSPECTION", body);
      await prisma.enquiry.update({ where: { id: existing.enquiryId }, data: { status: "INSPECTION_COMPLETED" } });
      await logAudit(ctx.companyId, ctx.userId, "VERIFY", "SiteInspection", existing.id, `Verified inspection for ${existing.enquiry?.inquiryNo || existing.enquiryId}`);
      return NextResponse.json({ ok: true, status: "VERIFIED" });
    }

    if (entity === "inspection_date") {
      const existing = await prisma.siteInspection.findFirst({ where: { id, companyId: ctx.companyId }, include: { enquiry: { select: { inquiryNo: true } } } });
      if (!existing) return NextResponse.json({ error: "Inspection not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const visitor = await isMyInspection(ctx, existing);
      if (!visitor && !canPerform(ctx.role, "crm", "approve")) return NextResponse.json({ error: "Only the inspector or a Branch Admin answers this date" }, { status: 403 });
      if (existing.status !== "SCHEDULED") return NextResponse.json({ error: "This inspection has already been done" }, { status: 409 });
      const answer = answerDate(existing, visitor ? "VISITOR" : "OFFICE", ctx.userName, { accept: body.accept === true, date: body.date ? String(body.date) : undefined, reason: body.reason ? String(body.reason) : undefined });
      if ("error" in answer) return NextResponse.json({ error: answer.error }, { status: 409 });
      await prisma.siteInspection.update({ where: { id: existing.id }, data: answer.data });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "SiteInspection", existing.id, `${body.accept === true ? "Accepted the date" : `Asked for ${String(body.date).slice(0, 10)}`} for the inspection of ${existing.enquiry.inquiryNo}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "inspection" || entity === "inspection_update") {
      const existing = await prisma.siteInspection.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Inspection not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });

      const ownInspection = ctx.role === "SITE_INSPECTOR" && !ctx.isSystemAdmin;
      let nextStatus = body.status ? String(body.status) : existing.status;
      if (nextStatus === "AUTO") {
        if (body.externalReportUrl || body.externalReportName || body.reportPdfName || existing.externalReportUrl || existing.reportPdfName) {
          nextStatus = "REPORT_CREATED";
        } else if (body.attachmentNames || existing.attachmentNames || body.findings || existing.findings || body.measurements || existing.measurements) {
          nextStatus = "COMPLETED";
        } else {
          nextStatus = existing.status;
        }
      }

      // The approval was for the report that was there, so a new or removed file needs approval again.
      const reportChanged = (["externalReportUrl", "externalReportName"] as const).some((key) => body[key] !== undefined && String(body[key] || "") !== (existing[key] || ""));
      if (existing.status === "REPORT_VERIFIED" && nextStatus === "REPORT_VERIFIED" && reportChanged && !verifiesInspection) {
        nextStatus = body.externalReportUrl || body.externalReportName ? "REPORT_CREATED" : "VERIFIED";
      }

      if (nextStatus === "REPORT_VERIFIED" && ![body.externalReportUrl, body.externalReportName, body.reportPdfName, existing.externalReportUrl, existing.externalReportName, existing.reportPdfName].some(Boolean)) {
        return NextResponse.json({ error: "Upload the site report before verifying it" }, { status: 409 });
      }

      const side = ownInspection ? "VISITOR" : "OFFICE";
      if (ownInspection && dateWaitsFor(existing) && ["COMPLETED", "REPORT_CREATED"].includes(nextStatus)) {
        return NextResponse.json({ error: dateWaitsFor(existing) === "VISITOR" ? "Accept the inspection date first" : "The office still has to answer your date" }, { status: 409 });
      }
      const asked = body.scheduledAt ? new Date(body.scheduledAt) : null;
      // Another day has to be agreed again. Another hour, or another inspector on the same day, is only saved.
      const changedDay = asked && asked.toISOString().slice(0, 10) !== existing.scheduledAt.toISOString().slice(0, 10);
      const newDate = existing.status === "SCHEDULED" && (changedDay || (body.inspectorName && String(body.inspectorName) !== existing.inspectorName)) ? (asked ?? existing.scheduledAt) : null;
      const updatedInsp = await prisma.siteInspection.update({
        where: { id: existing.id },
        data: {
          inspectorName: body.inspectorName ? String(body.inspectorName) : undefined,
          ...(newDate ? { ...proposeDate(existing, side, ctx.userName, newDate, body.rescheduleReason ? String(body.rescheduleReason) : undefined) } : {}),
          actualDate: body.actualDate ? new Date(body.actualDate) : nextStatus === "VERIFIED" || nextStatus === "COMPLETED" ? new Date() : undefined,
          status: nextStatus,
          measurements: body.measurements !== undefined ? String(body.measurements || "") || null : undefined,
          siteConditions: body.siteConditions !== undefined ? String(body.siteConditions || "") || null : undefined,
          requirements: body.requirements !== undefined ? String(body.requirements || "") || null : undefined,
          voiceNotesTranscript: body.voiceNotesTranscript !== undefined ? String(body.voiceNotesTranscript || "") || null : undefined,
          voiceNoteUrl: body.voiceNoteUrl !== undefined ? String(body.voiceNoteUrl || "") || null : undefined,
          voiceNoteLang: body.voiceNoteLang !== undefined ? String(body.voiceNoteLang || "") || null : undefined,
          voiceTranscriptNative: body.voiceTranscriptNative !== undefined ? String(body.voiceTranscriptNative || "") || null : undefined,
          voiceTranscriptEn: body.voiceTranscriptEn !== undefined ? String(body.voiceTranscriptEn || "") || null : undefined,
          rescheduleReason: body.rescheduleReason !== undefined ? String(body.rescheduleReason || "") || null : undefined,
          attachmentNames: body.attachmentNames !== undefined ? String(body.attachmentNames || "") || null : undefined,
          reportPdfName: body.reportPdfName !== undefined ? String(body.reportPdfName || "") || null : undefined,
          externalReportUrl: body.externalReportUrl !== undefined ? String(body.externalReportUrl || "") || null : undefined,
          externalReportName: body.externalReportName !== undefined ? String(body.externalReportName || "") || null : undefined,
          reportCreatedAt: (body.externalReportUrl || body.externalReportName) ? new Date() : undefined,
          reportCreatedBy: (body.externalReportUrl || body.externalReportName) ? ctx.userName : undefined,
          notes: body.notes !== undefined ? String(body.notes || "") || null : undefined,
          findings: body.findings !== undefined ? String(body.findings) : undefined,
          verifiedBy: nextStatus === "VERIFIED" ? ctx.userName : undefined,
          verifiedAt: nextStatus === "VERIFIED" ? new Date() : undefined,
        },
      });

      if (verifiesInspection) {
        await recordApproval(ctx, { branchId: existing.branchId, entityType: "INSPECTION", entityId: existing.id }, nextStatus === "REPORT_VERIFIED" ? "SITE_REPORT" : "SITE_INSPECTION", body);
      }

      let autoBor: any = null;
      if (nextStatus === "REPORT_VERIFIED") {
        const existingBor = await prisma.bor.findFirst({
          where: { companyId: ctx.companyId, OR: [{ inspectionId: existing.id }, { enquiryId: existing.enquiryId }] },
          include: { lines: true },
        });
        const parentEnq = await prisma.enquiry.findUnique({ where: { id: existing.enquiryId } });
        const siteScope = latestScope(inspectionScope(updatedInsp), parentEnq?.scopeOfWorks);
        if (existingBor) {
          // A scope that was changed in the BOR stays. Otherwise the new report's scope goes in.
          const oldScope = readScope(existingBor.notes);
          const isUntouched = !oldScope || oldScope === scopeText(existing.findings) || oldScope === scopeText(parentEnq?.scopeOfWorks);
          autoBor = await prisma.bor.update({
            where: { id: existingBor.id },
            data: {
              projectTitle: isUntouched ? followTitle(existingBor.projectTitle, oldScope, siteScope) || null : existingBor.projectTitle,
              notes: withScope(existingBor.notes, isUntouched ? siteScope : oldScope),
              revision: existingBor.revision + 1,
              status: existingBor.status === "FINALIZED" ? "REVISED" : existingBor.status,
            },
            include: { lines: true },
          });
        } else {
          if (parentEnq) {
            const borNo = await nextDocNumber(ctx.companyId, "BOR", "BOR-");
            autoBor = await prisma.bor.create({
              data: {
                companyId: ctx.companyId,
                branchId: parentEnq.branchId,
                borNo,
                enquiryId: parentEnq.id,
                inspectionId: existing.id,
                companyName: parentEnq.companyName,
                projectTitle: followTitle(parentEnq.projectTitle, parentEnq.scopeOfWorks, siteScope) || null,
                notes: withScope(null, siteScope),
                status: "DRAFT",
                lines: {
                  create: [
                    {
                      itemName: updatedInsp.findings || parentEnq.scopeOfWorks || "Project Requirement",
                      unit: "NOS",
                      qty: 1,
                      unitPrice: 0,
                      lineTotal: 0,
                    },
                  ],
                },
              },
              include: { lines: true },
            });
          }
        }
      }

      if (["SCHEDULED", "ACCEPTED", "IN_PROGRESS"].includes(nextStatus)) {
        await prisma.enquiry.update({ where: { id: existing.enquiryId }, data: { status: "INSPECTION_SCHEDULED" } });
      } else if (["COMPLETED", "REPORT_CREATED", "VERIFIED"].includes(nextStatus)) {
        await prisma.enquiry.update({ where: { id: existing.enquiryId }, data: { status: "INSPECTION_COMPLETED" } });
      }
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "SiteInspection", existing.id, `Updated inspection status → ${nextStatus}`);
      return NextResponse.json({ ok: true, status: nextStatus, ...(autoBor ? { bor: autoBor } : {}) });
    }

    if (entity === "bor") {
      const existing = await prisma.bor.findFirst({ where: { id, companyId: ctx.companyId }, include: { lines: true } });
      if (!existing) return NextResponse.json({ error: "BOR not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });

      if (body.action === "FINALIZE") {
        const notReady = await refuseBorStart(ctx.companyId, existing.enquiryId);
        if (notReady) return notReady;
        const step = borStep(existing);
        if (step !== "VERIFY") {
          return NextResponse.json({ error: step === "REVISE" ? "This BOR is already verified" : "Fill in the BOR details and save them first" }, { status: 409 });
        }
        const updated = await prisma.bor.update({
          where: { id: existing.id },
          data: { status: "FINALIZED", finalizedBy: ctx.userName, finalizedAt: new Date() },
          include: { lines: true },
        });
        let autoEst = await prisma.estimation.findFirst({
          // A draft that was started before its BOR existed is taken over, so the enquiry doesn't get a second one.
          where: { companyId: ctx.companyId, OR: [{ borId: existing.id }, { borId: null, enquiryId: existing.enquiryId!, status: "DRAFT" }] },
          orderBy: { borId: { sort: "asc", nulls: "last" } },
          include: { lines: true, vendorQuotes: { orderBy: { rank: "asc" } }, bor: true },
        });
        if (autoEst) {
          const purchaseTotal = round2(updated.lines.reduce((s, l) => s + num(l.lineTotal), 0));
          const estimatedProfit = round2((purchaseTotal * num(autoEst.profitMarkupPct || 35)) / 100);
          const internalProvision = round2((estimatedProfit * num(autoEst.provisionRatePct || 9)) / 100);
          const commercialFloor = round2(purchaseTotal + estimatedProfit + internalProvision);
          await prisma.estimationLine.deleteMany({ where: { estimationId: autoEst.id } });
          autoEst = await prisma.estimation.update({
            where: { id: autoEst.id },
            data: {
              version: autoEst.version + 1,
              borId: existing.id,
              scopeSummary: existing.projectTitle || autoEst.scopeSummary,
              notes: withScope(autoEst.notes, readScope(existing.notes) || readScope(autoEst.notes)),
              purchaseTotal,
              grandTotal: purchaseTotal,
              estimatedProfit,
              internalProvision,
              commercialFloor,
              proposedQuoteValue: commercialFloor,
              status: autoEst.status === "APPROVED" ? "REVISED" : autoEst.status,
              lines: {
                create: updated.lines.map((l) => ({
                  head: l.description || "PURCHASE",
                  description: l.itemName,
                  unit: l.unit || "NOS",
                  duration: l.notes || null,
                  qty: l.qty,
                  unitCost: l.unitPrice,
                  totalCost: l.lineTotal,
                })),
              },
            },
            include: { lines: true, vendorQuotes: { orderBy: { rank: "asc" } }, bor: true },
          });
        } else if (existing.enquiryId) {
          const estNo = await nextDocNumber(ctx.companyId, "ESTIMATION", "EST-");
          const purchaseTotal = round2(updated.lines.reduce((s, l) => s + num(l.lineTotal), 0));
          const estimatedProfit = round2((purchaseTotal * 35) / 100);
          const internalProvision = round2((estimatedProfit * 9) / 100);
          const commercialFloor = round2(purchaseTotal + estimatedProfit + internalProvision);
          autoEst = await prisma.estimation.create({
            data: {
              companyId: ctx.companyId,
              branchId: existing.branchId,
              estNo,
              enquiryId: existing.enquiryId,
              borId: existing.id,
              companyName: existing.companyName,
              currency: ctx.currency || "AED",
              scopeSummary: existing.projectTitle || null,
              notes: withScope(null, readScope(existing.notes)),
              purchaseTotal,
              grandTotal: purchaseTotal,
              estimatedProfit,
              internalProvision,
              commercialFloor,
              proposedQuoteValue: commercialFloor,
              status: "DRAFT",
              lines: {
                create: updated.lines.map((l) => ({
                  head: l.description || "PURCHASE",
                  description: l.itemName,
                  unit: l.unit || "NOS",
                  duration: l.notes || null,
                  qty: l.qty,
                  unitCost: l.unitPrice,
                  totalCost: l.lineTotal,
                })),
              },
            },
            include: { lines: true, vendorQuotes: { orderBy: { rank: "asc" } }, bor: true },
          });
        }
        if (autoEst) await carryOffersToEstimation(ctx.companyId, existing.id, autoEst.id);
        await logAudit(ctx.companyId, ctx.userId, "FINALIZE", "BOR", existing.id, `Finalized BOR ${existing.borNo}`);
        return NextResponse.json({ ...updated, estimation: autoEst });
      }

      if (body.action === "REVISE") {
        if (existing.status !== "FINALIZED") return NextResponse.json({ error: "Only a verified BOR can be revised" }, { status: 409 });
        const updated = await prisma.bor.update({
          where: { id: existing.id },
          data: { status: "REVISED", revision: existing.revision + 1 },
          include: { lines: true },
        });
        await logAudit(ctx.companyId, ctx.userId, "REVISE", "BOR", existing.id, `Revised BOR ${existing.borNo} to Rev ${updated.revision}`);
        return NextResponse.json(updated);
      }

      if (existing.status === "FINALIZED") {
        return NextResponse.json({ error: "Revise this BOR before changing it" }, { status: 409 });
      }
      const incomplete = refuseIncompleteBor(body.lines);
      if (incomplete) return incomplete;
      const offers = body.supplierOffers === undefined ? null : supplierOffersSchema.parse(body.supplierOffers);
      if (offers) await prisma.borSupplierOffer.deleteMany({ where: { borId: existing.id } });
      const incomingLines = Array.isArray(body.lines) ? body.lines : null;
      let totalAmount = num(existing.totalAmount);
      if (incomingLines) {
        await prisma.borLine.deleteMany({ where: { borId: existing.id } });
        totalAmount = round2(incomingLines.reduce((s: number, l: any) => s + round2(num(l.qty || 1) * num(l.unitPrice || 0)), 0));
      }
      const updated = await prisma.bor.update({
        where: { id: existing.id },
        data: {
          projectTitle: body.projectTitle !== undefined ? String(body.projectTitle || "") || null : existing.projectTitle,
          notes: withScope(body.notes !== undefined ? String(body.notes || "") : existing.notes, body.scopeOfWorks !== undefined ? String(body.scopeOfWorks || "") : readScope(existing.notes)),
          totalAmount,
          ...(incomingLines?.length ? { status: "READY" } : {}),
          ...(incomingLines
            ? {
                lines: {
                  create: incomingLines.map((l: any) => ({
                    itemName: String(l.itemName || "Item"),
                    description: l.description ? String(l.description) : null,
                    unit: String(l.unit || "NOS"),
                    qty: num(l.qty || 1),
                    unitPrice: num(l.unitPrice || 0),
                    lineTotal: round2(num(l.qty || 1) * num(l.unitPrice || 0)),
                    notes: l.notes ? String(l.notes) : null,
                  })),
                },
              }
            : {}),
          ...(offers ? { supplierOffers: { create: supplierOfferRows(ctx.companyId, offers) } } : {}),
        },
        include: { lines: true, supplierOffers: true },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "BOR", existing.id, `Updated BOR ${existing.borNo}`);
      return NextResponse.json(updated);
    }

    if (entity === "estimation") {
      const existing = await prisma.estimation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Estimation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });

      if (body.action === "FINALIZE") {
        // On an approved estimation this only generates the quotations. Otherwise it is the final approval itself.
        const approving = existing.status !== "APPROVED";
        if (approving) {
          if (!canApproveEstimationStage(ctx.role, "GENERAL_MANAGER", ctx.isSystemAdmin)) {
            return NextResponse.json({ error: "Only the General Manager, a Branch Admin or an Admin can give the final approval" }, { status: 403 });
          }
          if (!canGiveFinalApproval(ctx, existing)) {
            return NextResponse.json({ error: "The first approval is required before the final one" }, { status: 409 });
          }
          const noReason = refuseWithoutReason(ctx, body);
          if (noReason) return noReason;
          const record = { branchId: existing.branchId, entityType: "ESTIMATION" as const, entityId: existing.id, revision: existing.version };
          if (existing.status !== "MANAGER_APPROVED" && approvesBothStages(ctx.role, ctx.isSystemAdmin)) await recordApproval(ctx, record, "MANAGER", body);
          await recordApproval(ctx, record, "GENERAL_MANAGER", body);
        }
        const now = new Date();
        const updated = await prisma.estimation.update({
          where: { id: existing.id },
          data: {
            finalizedBy: ctx.userName,
            finalizedAt: now,
            ...(approving
              ? {
                  status: "APPROVED",
                  approvedBy: ctx.userName,
                  approvedAt: now,
                  gmApprovedBy: ctx.userName,
                  gmApprovedAt: now,
                  ...(existing.status !== "MANAGER_APPROVED" && approvesBothStages(ctx.role, ctx.isSystemAdmin) ? { managerApprovedBy: ctx.userName, managerApprovedAt: now } : {}),
                }
              : {}),
          },
          include: { lines: true, vendorQuotes: { orderBy: { rank: "asc" } }, bor: true, quotations: true },
        });

        const autoCreatedQuotations: any[] = [];
        const hasConfirmedQuote = updated.quotations.some((q) => q.clientStage === "CONFIRMED" || (q.approvalStatus === "APPROVED" && !isSupplierCopy(q, updated.quotations)));
        if (!hasConfirmedQuote || body.regenerateQuotations) {
          // Replace any unconfirmed draft quotations for this estimation so Verify always matches current selections
          if (updated.quotations.length > 0) {
            await prisma.quotation.deleteMany({
              where: { companyId: ctx.companyId, estimationId: existing.id, clientStage: { not: "CONFIRMED" }, poStatus: { notIn: ["TO_VERIFY", "NOT_SELECTED"] } },
            });
          }

          const tplRec = await prisma.termsTemplate.findFirst({
            where: { companyId: ctx.companyId, docType: "QUOTE_OVERVIEW" },
          });
          const tpl = parseQuoteTemplateContent(tplRec?.content, DEFAULT_QUOTE_TEMPLATES.OVERVIEW);

          const job = await jobScopeOf(ctx.companyId, updated.enquiryId, { estimation: updated });
          const scopeIncludes = quotationScope(job.scope, tpl.scopeIncludes, tpl.scopeIncludes.trim() !== DEFAULT_QUOTE_TEMPLATES.OVERVIEW.scopeIncludes.trim());

          // Parse per-item vendor selections saved from Estimation Modal
          let selections: Record<string, { vendorName?: string; unitRate?: number }> = {};
          const selMatch = String(updated.notes || "").match(/<!--EST_SELECTIONS:([\s\S]*?)-->/);
          if (selMatch) {
            try {
              selections = JSON.parse(selMatch[1]) || {};
            } catch {
              selections = {};
            }
          }

          // Group ONLY the items where a vendor was explicitly chosen in Estimation
          const vendorGroups = new Map<string, Array<{ description: string; duration: string | null; unit: string; qty: number; unitPrice: number; totalAmount: number }>>();
          const estLines = updated.lines || [];
          const costRate = (ln: (typeof estLines)[number], idx: number) => {
            const chosen = num(selections[String(idx)]?.unitRate);
            return round2(chosen > 0 ? chosen : num(ln.unitCost));
          };
          const rates = sellingRates(estLines.map((ln, idx) => ({ qty: num(ln.qty || 1) || 1, unitRate: costRate(ln, idx) })), num(updated.proposedQuoteValue));

          estLines.forEach((ln, idx) => {
            const sel = selections[String(idx)];
            const vName = sel?.vendorName ? String(sel.vendorName).trim() : "";
            if (!vName) return;
            const qty = num(ln.qty || 1) || 1;
            const unitPrice = rates[idx];
            const totalAmount = round2(qty * unitPrice);
            if (!vendorGroups.has(vName)) vendorGroups.set(vName, []);
            vendorGroups.get(vName)!.push({
              description: ln.description,
              duration: ln.duration || null,
              unit: ln.unit || "LOT",
              qty,
              unitPrice,
              totalAmount,
            });
          });

          // 1. Always create 1 Overall Quotation (all Estimation items with chosen rates)
          const overallLines = estLines.map((ln, idx) => {
            const qty = num(ln.qty || 1) || 1;
            const unitPrice = rates[idx];
            return {
              description: ln.description,
              duration: ln.duration || null,
              unit: ln.unit || "LOT",
              qty,
              unitPrice,
              totalAmount: round2(qty * unitPrice),
            };
          });
          const overallSubtotal = overallLines.length > 0
            ? round2(overallLines.reduce((s, l) => s + l.totalAmount, 0))
            : round2(num(updated.proposedQuoteValue || updated.grandTotal));
          const overallTax = round2((overallSubtotal * 5) / 100);
          const overallGrand = round2(overallSubtotal + overallTax);
          const overallNo = await nextDocNumber(ctx.companyId, "QUOTATION", "QTN-");

          const overallQt = await prisma.quotation.create({
            data: {
              companyId: ctx.companyId,
              branchId: updated.branchId,
              quoteNo: overallNo,
              enquiryId: updated.enquiryId,
              estimationId: updated.id,
              companyName: updated.companyName,
              subject: `${job.title || updated.companyName} — Overall Quotation`,
              projectName: job.title || null,
              formatType: "OVERVIEW",
              scopeIncludes,
              scopeExcludes: tpl.scopeExcludes,
              paymentTerms: tpl.paymentTerms,
              deliveryAssumptions: tpl.deliveryAssumptions,
              termsConditions: tpl.termsConditions,
              subtotal: overallSubtotal,
              taxRate: 5,
              taxAmount: overallTax,
              grandTotal: overallGrand,
              approvalStatus: "DRAFT",
              clientStage: "OPEN",
              ...(overallLines.length > 0 ? { lines: { create: overallLines } } : {}),
            },
            include: { lines: true },
          });
          autoCreatedQuotations.push(overallQt);

          // 2. Create 1 separated Quotation per CHOSEN Vendor (containing ONLY that vendor's chosen items)
          for (const [vName, groupLines] of vendorGroups.entries()) {
            const quoteNo = await nextDocNumber(ctx.companyId, "QUOTATION", "QTN-");
            const subtotal = round2(groupLines.reduce((s, l) => s + l.totalAmount, 0));
            const taxRate = 5;
            const taxAmount = round2((subtotal * taxRate) / 100);
            const grandTotal = round2(subtotal + taxAmount);

            const createdQt = await prisma.quotation.create({
              data: {
                companyId: ctx.companyId,
                branchId: updated.branchId,
                quoteNo,
                enquiryId: updated.enquiryId,
                estimationId: updated.id,
                companyName: updated.companyName,
                subject: `${job.title || updated.companyName} — ${vName}`,
                projectName: job.title || null,
                formatType: "OVERVIEW",
                scopeIncludes,
                scopeExcludes: tpl.scopeExcludes,
                paymentTerms: tpl.paymentTerms,
                deliveryAssumptions: tpl.deliveryAssumptions,
                termsConditions: tpl.termsConditions,
                subtotal,
                taxRate,
                taxAmount,
                grandTotal,
                approvalStatus: "DRAFT",
                clientStage: "OPEN",
                lines: { create: groupLines },
              },
              include: { lines: true },
            });
            autoCreatedQuotations.push(createdQt);
          }
        }

        await logAudit(
          ctx.companyId,
          ctx.userId,
          "FINALIZE",
          "Estimation",
          existing.id,
          `Finalized estimation ${existing.estNo} and created ${autoCreatedQuotations.length} quotation(s)`,
        );
        return NextResponse.json({ ...updated, autoCreatedQuotations });
      }

      if (body.action === "REVISE") {
        const updated = await prisma.estimation.update({
          where: { id: existing.id },
          data: { status: "REVISED", revision: existing.revision + 1 },
          include: { lines: true, vendorQuotes: { orderBy: { rank: "asc" } }, bor: true },
        });
        await logAudit(ctx.companyId, ctx.userId, "REVISE", "Estimation", existing.id, `Revised estimation ${existing.estNo} to Rev ${updated.revision}`);
        return NextResponse.json(updated);
      }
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
          status: body.status === "DRAFT"
            ? "DRAFT"
            : body.status === "COMPLETED" || body.status === "SUBMITTED"
              ? "COMPLETED"
              : existing.status === "DRAFT"
                ? "DRAFT"
                : "COMPLETED",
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
          notes: withScope(body.notes !== undefined ? String(body.notes || "") : existing.notes, body.scopeOfWorks !== undefined ? String(body.scopeOfWorks || "") : readScope(existing.notes)),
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
      let rankedVendorQuotes: any[] = [];
      if (Array.isArray(body.vendorQuotes)) {
        rankedVendorQuotes = await saveRankedVendorQuotes(ctx.companyId, existing.id, body.vendorQuotes);
        if (rankedVendorQuotes.length > 0 && (num(body.optimalTotal) > 0 || num(rankedVendorQuotes[0]?.quoteValue) > 0) && body.syncRankedLowest !== false) {
          const syncedPurchase = num(body.optimalTotal) > 0
            ? round2(num(body.optimalTotal))
            : round2(num(rankedVendorQuotes[0].quoteValue));
          const syncedGrandTotal = round2(syncedPurchase + l + o + m);
          const syncedEstimatedProfit = round2((syncedGrandTotal * markupPct) / 100);
          const syncedInternalProvision = round2((syncedEstimatedProfit * provPct) / 100);
          const syncedCommissionAmt = round2((syncedGrandTotal * commPct) / 100);
          const syncedCommercialFloor = round2(syncedGrandTotal + syncedEstimatedProfit + syncedInternalProvision + syncedCommissionAmt);
          const syncedProposedQuoteValue = body.proposedQuoteValue !== undefined && num(body.proposedQuoteValue) > 0
            ? round2(num(body.proposedQuoteValue))
            : syncedCommercialFloor;
          const syncedNegotiableBuffer = round2(syncedProposedQuoteValue - syncedCommercialFloor);
          await prisma.estimation.update({
            where: { id: existing.id },
            data: {
              purchaseTotal: syncedPurchase,
              grandTotal: syncedGrandTotal,
              estimatedProfit: syncedEstimatedProfit,
              internalProvision: syncedInternalProvision,
              commercialFloor: syncedCommercialFloor,
              proposedQuoteValue: syncedProposedQuoteValue,
              negotiableBuffer: syncedNegotiableBuffer,
            },
          });
        }
      }
      if (!body.skipBorSync && (body.borId || existing.borId) && incomingLines?.length) {
        const targetBorId = String(body.borId || existing.borId);
        await prisma.borLine.deleteMany({ where: { borId: targetBorId } });
        const borTotal = round2(incomingLines.reduce((s: number, l: any) => s + round2(num(l.qty || 1) * num(l.unitCost || 0)), 0));
        await prisma.bor.update({
          where: { id: targetBorId },
          data: {
            totalAmount: borTotal,
            lines: {
              create: incomingLines.map((l: any) => ({
                itemName: String(l.description || "Item"),
                unit: String(l.unit || "NOS"),
                qty: num(l.qty || 1),
                unitPrice: num(l.unitCost || 0),
                lineTotal: round2(num(l.qty || 1) * num(l.unitCost || 0)),
              })),
            },
          },
        });
      }
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Estimation", id, `Updated estimation ${id}`);
      return NextResponse.json({ ok: true, rankedVendorQuotes });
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
      if (existing.status === "APPROVED") {
        return NextResponse.json({ error: "This estimation is already approved" }, { status: 409 });
      }
      if (stage === "GENERAL_MANAGER" && !canGiveFinalApproval(ctx, existing)) {
        return NextResponse.json({ error: "The first approval is required before the final one" }, { status: 409 });
      }
      if (stage === "MANAGER" && isBelowFloor(existing) && !approvesBothStages(ctx.role, ctx.isSystemAdmin)) {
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
      await recordApproval(ctx, { branchId: existing.branchId, entityType: "ESTIMATION", entityId: existing.id, revision: existing.version }, stage, body);
      if (nextStatus === "APPROVED") {
        const existingQuote = await prisma.quotation.findFirst({ where: { estimationId: existing.id, companyId: ctx.companyId } });
        if (!existingQuote) {
          const job = await jobScopeOf(ctx.companyId, existing.enquiryId, { estimation: existing });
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
              subject: job.title || `${existing.companyName} — Offer`,
              projectName: job.title || null,
              enquiryId: existing.enquiryId,
              estimationId: existing.id,
              subtotal,
              taxRate,
              taxAmount,
              grandTotal: round2(subtotal + taxAmount),
              approvalStatus: "PENDING",
              clientStage: "OPEN",
              scopeIncludes: job.scope || null,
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

    if (entity === "bor") {
      const existing = await prisma.bor.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "BOR not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await prisma.bor.delete({ where: { id: existing.id } });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "BOR", id, `Deleted BOR ${id}`);
      return NextResponse.json({ ok: true });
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
      const amountsChanged =
        round2(subtotal) !== num(existing.subtotal) || round2(discountAmount) !== num(existing.discountAmount) || taxRate !== num(existing.taxRate);
      if (amountsChanged && isPoReceived(existing)) {
        return NextResponse.json({ error: "The client's purchase order is already received for this price. Use Revise to change it." }, { status: 409 });
      }
      if (amountsChanged && existing.poStatus === "TO_VERIFY") {
        return NextResponse.json({ error: "The client's purchase order for this price is waiting to be verified. Use Revise to change the price." }, { status: 409 });
      }
      const poHeld = existing.poStatus === "TO_VERIFY" || isPoReceived(existing);
      if (poHeld && poDetailsChanged(existing, body)) {
        return NextResponse.json({ error: "Change the client's purchase order in 8. PO, so that it is verified again" }, { status: 409 });
      }
      // An approval covers the price that was approved, so a new price needs a new approval.
      const approvalLapses = amountsChanged && existing.approvalStatus === "APPROVED";
      // A quotation that was sent back waits for approval again once it is changed.
      const approvalStatus = approvalLapses || existing.approvalStatus === "REJECTED" ? "PENDING" : existing.approvalStatus;
      await prisma.quotation.update({
        where: { id: existing.id },
        data: {
          approvalStatus,
          ...(approvalLapses
            ? {
                approvedBy: null,
                approvedByRole: null,
                approvedAt: null,
                clientStage: existing.clientStage === "SENT" ? "OPEN" : existing.clientStage,
                poStatus: existing.poStatus === "AWAITING_PO" ? "NONE" : existing.poStatus,
              }
            : {}),
          companyName: body.companyName ? String(body.companyName) : existing.companyName,
          subject: body.subject !== undefined ? keepOverallName(existing.subject, String(body.subject || "") || null) : existing.subject,
          projectName: body.projectName !== undefined ? String(body.projectName || "") || null : existing.projectName,
          formatType: ["OVERVIEW", "FULL_QUOTE", "DETAILED_QUOTE", "CONCISE", "DETAILED"].includes(String(body.formatType))
            ? String(body.formatType)
            : existing.formatType,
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
          optionalOfferHeading: body.optionalOfferHeading !== undefined ? String(body.optionalOfferHeading || "") || null : existing.optionalOfferHeading,
          optionalOfferLines: body.optionalOfferLines !== undefined ? String(body.optionalOfferLines || "") || null : existing.optionalOfferLines,
          clientPoNumber: body.clientPoNumber !== undefined ? String(body.clientPoNumber) : existing.clientPoNumber,
          clientPoDate: body.clientPoDate ? new Date(body.clientPoDate) : body.clientPoDate === "" ? null : existing.clientPoDate,
          clientPoUrl: body.clientPoUrl !== undefined ? String(body.clientPoUrl || "") || null : existing.clientPoUrl,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Quotation", existing.id, `Updated quotation ${existing.quoteNo}${approvalLapses ? "; the price changed, so it needs approval again" : ""}`);
      return NextResponse.json({ ok: true, approvalStatus });
    }

    if (entity === "quote_template") {
      const formatType = (["OVERVIEW", "FULL_QUOTE", "DETAILED_QUOTE"].includes(String(body.formatType))
        ? String(body.formatType)
        : "OVERVIEW") as "OVERVIEW" | "FULL_QUOTE" | "DETAILED_QUOTE";
      const def = DEFAULT_QUOTE_TEMPLATES[formatType];
      const resetDefault = Boolean(body.resetDefault);
      const nextPayload = resetDefault
        ? {
            title: def.title,
            content: JSON.stringify({
              headerNote: def.headerNote,
              scopeIncludes: def.scopeIncludes,
              scopeExcludes: def.scopeExcludes,
              paymentTerms: def.paymentTerms,
              deliveryAssumptions: def.deliveryAssumptions,
              termsConditions: def.termsConditions,
            }),
          }
        : {
            title: body.title ? String(body.title).trim() : def.title,
            content: JSON.stringify({
              headerNote: body.headerNote !== undefined ? String(body.headerNote) : def.headerNote,
              scopeIncludes: body.scopeIncludes !== undefined ? String(body.scopeIncludes) : def.scopeIncludes,
              scopeExcludes: body.scopeExcludes !== undefined ? String(body.scopeExcludes) : def.scopeExcludes,
              paymentTerms: body.paymentTerms !== undefined ? String(body.paymentTerms) : def.paymentTerms,
              deliveryAssumptions: body.deliveryAssumptions !== undefined ? String(body.deliveryAssumptions) : def.deliveryAssumptions,
              termsConditions: body.termsConditions !== undefined ? String(body.termsConditions) : def.termsConditions,
              headerImageUrl: body.headerImageUrl !== undefined ? String(body.headerImageUrl || "") : "",
              headerAspectRatio: body.headerAspectRatio ? String(body.headerAspectRatio) : "21:4",
              footerImageUrl: body.footerImageUrl !== undefined ? String(body.footerImageUrl || "") : "",
              footerAspectRatio: body.footerAspectRatio ? String(body.footerAspectRatio) : "21:2",
              watermarkImageUrl: body.watermarkImageUrl !== undefined ? String(body.watermarkImageUrl || "") : "",
              watermarkText: body.watermarkText !== undefined ? String(body.watermarkText || "") : "",
              watermarkOpacity: body.watermarkOpacity !== undefined ? Number(body.watermarkOpacity) : 0.1,
              pageTheme: body.pageTheme ? String(body.pageTheme) : "LIGHT",
            }),
          };

      const existing = await prisma.termsTemplate.findFirst({
        where: { id: id || undefined, companyId: ctx.companyId, docType: def.docType },
      });
      if (existing) {
        await prisma.termsTemplate.update({ where: { id: existing.id }, data: nextPayload });
      } else {
        await prisma.termsTemplate.create({ data: { companyId: ctx.companyId, docType: def.docType, ...nextPayload } });
      }
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "TermsTemplate", existing?.id || def.docType, `Updated quotation template ${formatType}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "quotation_send") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (existing.approvalStatus !== "APPROVED") {
        return NextResponse.json({ error: "The Manager has to approve this quotation before it goes to the client" }, { status: 409 });
      }
      const printOnly = await supplierCopyProblem(existing);
      if (printOnly) return NextResponse.json({ error: printOnly }, { status: 409 });
      const second = hasClientPo(existing) ? null : await refuseSecondPo(existing);
      if (second) return second;
      const reason = String(body.reason || "").trim();
      if (reason.length < 3) return NextResponse.json({ error: "Write how it was sent and why not by email" }, { status: 400 });
      await markQuotationSent(ctx, existing, reason);
      await logAudit(ctx.companyId, ctx.userId, "SEND", "Quotation", existing.id, `Marked quotation ${existing.quoteNo} as sent without email: ${reason}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "quotation_status") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });

      if (body.clientStage === "CONFIRMED") {
        return NextResponse.json({ error: "Record the client's purchase order to confirm this quotation" }, { status: 409 });
      }
      if (body.clientStage === "SENT" && (body.approvalStatus || existing.approvalStatus) !== "APPROVED") {
        return NextResponse.json({ error: "The Manager has to approve this quotation before it goes to the client" }, { status: 409 });
      }
      const printOnly = body.clientStage === "SENT" ? await supplierCopyProblem(existing) : null;
      if (printOnly) return NextResponse.json({ error: printOnly }, { status: 409 });
      if (body.clientStage === "SENT" && !hasClientPo(existing)) {
        const second = await refuseSecondPo(existing);
        if (second) return second;
      }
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
        if (body.clientStage === "SENT") {
          data.sentAt = new Date();
          if (!hasClientPo(existing)) data.poStatus = "AWAITING_PO";
        }
      }
      await prisma.quotation.update({ where: { id: existing.id }, data });
      if (body.clientStage === "SENT" && !hasClientPo(existing)) {
        const followUpRecord = await findFollowUpRecord(ctx.companyId, "QUOTATION", existing.id);
        if (followUpRecord) await openFollowUp(ctx, followUpRecord);
      }
      if (body.approvalStatus) {
        await recordApproval(
          ctx,
          { branchId: existing.branchId, entityType: "QUOTATION", entityId: existing.id, revision: existing.revision },
          "QUOTATION_APPROVAL",
          body,
          String(body.approvalStatus),
        );
      }
      return NextResponse.json({ ok: true });
    }

    if (entity === "po_receive") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      // A PO that is already recorded can still have its number or document corrected.
      const received = isPoReceived(existing);
      const recorded = received || existing.poStatus === "TO_VERIFY";
      const printOnly = received ? null : await supplierCopyProblem(existing);
      if (printOnly) return NextResponse.json({ error: printOnly }, { status: 409 });
      if (!recorded && (existing.approvalStatus !== "APPROVED" || existing.clientStage !== "SENT")) {
        return NextResponse.json({ error: "Approve this quotation and send it to the client before recording their purchase order" }, { status: 409 });
      }
      const second = received ? null : await refuseSecondPo(existing);
      if (second) return second;

      // A PO that the office (Admin, Branch Admin) records still goes to the Manager. They may verify it themselves as a second step.
      const verifies = canApproveQuotation(ctx.role, ctx.isSystemAdmin) && (received || !isFullAccessApprover(ctx.role, ctx.isSystemAdmin));
      const staysVerified = received && !poDetailsChanged(existing, body);
      if (received && !staysVerified && !verifies && (await prisma.workOrder.count({ where: { quotationId: existing.id, status: { not: "CANCELLED" } } }))) {
        return NextResponse.json({ error: "This purchase order already has a work order. Ask the Manager to correct it." }, { status: 409 });
      }
      const poStatus = verifies || staysVerified ? "RECEIVED" : "TO_VERIFY";
      if (!body.clientPoUrl && !existing.clientPoUrl && !existing.clientPoNumber) return NextResponse.json({ error: "Upload the client's PO first" }, { status: 400 });
      // A client who gives no number still gets one, so the job can be found by it.
      const poNo = String(body.clientPoNumber || "").trim() || existing.clientPoNumber || (await nextDocNumber(ctx.companyId, "CLIENT_PO", "CPO-"));

      await prisma.quotation.update({
        where: { id: existing.id },
        data: {
          clientPoNumber: poNo,
          clientPoDate: body.clientPoDate ? new Date(body.clientPoDate) : existing.clientPoDate ?? new Date(),
          clientPoUrl: body.clientPoUrl ? String(body.clientPoUrl) : existing.clientPoUrl,
          poRemarks: body.poRemarks ? String(body.poRemarks).trim() : null,
          poStatus,
          clientStage: poStatus === "RECEIVED" ? "CONFIRMED" : "SENT",
          confirmedAt: poStatus === "TO_VERIFY" ? null : staysVerified ? existing.confirmedAt : new Date(),
        },
      });
      if (poStatus === "RECEIVED" && !received) await deselectOthers(existing);
      // The PO is the client's answer, so a follow-up that is still open ends with it.
      const followUp = recorded ? null : await findFollowUpRecord(ctx.companyId, "QUOTATION", existing.id);
      if (followUp) await closeOpenFollowUps(ctx, followUp, `Client PO ${poNo} received`);
      if (poStatus === "RECEIVED" && !staysVerified) {
        await recordApproval(ctx, { branchId: existing.branchId, entityType: "CLIENT_PO", entityId: existing.id, revision: existing.revision }, "PO_VERIFICATION", body);
      }

      await prisma.workflowTransitionLog.create({
        data: {
          companyId: ctx.companyId,
          branchId: existing.branchId,
          entityType: "QUOTATION_PO",
          entityId: existing.id,
          fromStage: existing.poStatus,
          toStage: poStatus,
          changedById: ctx.userId,
          changedBy: ctx.userName,
          comments: `${poStatus === "RECEIVED" ? "PO Received" : "PO to verify"}: ${poNo}${body.poRemarks ? ` — ${String(body.poRemarks)}` : ""}`,
        },
      });

      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Quotation", existing.id, `${poStatus === "RECEIVED" ? "PO received and verified" : "PO recorded, waiting to be verified"} (${poNo}) for ${existing.quoteNo}`);
      return NextResponse.json({ ok: true, poStatus, clientPoNumber: poNo });
    }

    // The Manager compares the client's PO with the approved quotation. Only then can the work order start.
    if (entity === "po_verify") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (!canApproveQuotation(ctx.role, ctx.isSystemAdmin)) {
        return NextResponse.json({ error: `Role ${ctx.role} cannot verify a client's purchase order` }, { status: 403 });
      }
      const verified = body.decision === "APPROVE";
      if (!verified && body.decision !== "SEND_BACK") return NextResponse.json({ error: "Choose to verify it or to send it back" }, { status: 400 });
      const note = decisionNote(body);
      if (!verified && note.length < 3) return NextResponse.json({ error: "Write what needs to change" }, { status: 400 });
      if (body.clientPoNumber !== undefined && poDetailsChanged(existing, body)) {
        return NextResponse.json({ error: "This purchase order was changed meanwhile. Look at it again before you decide." }, { status: 409 });
      }

      const printOnly = verified ? await supplierCopyProblem(existing) : null;
      if (printOnly) return NextResponse.json({ error: printOnly }, { status: 409 });
      const second = verified ? await refuseSecondPo(existing) : null;
      if (second) return second;

      const decided = await prisma.quotation.updateMany({
        where: { id: existing.id, poStatus: "TO_VERIFY", updatedAt: existing.updatedAt },
        data: verified
          ? { poStatus: "RECEIVED", clientStage: "CONFIRMED", confirmedAt: new Date() }
          : { poStatus: "AWAITING_PO", poRemarks: `Sent back by ${ctx.userName}: ${note}` },
      });
      if (!decided.count) return NextResponse.json({ error: "This purchase order is not waiting to be verified" }, { status: 409 });
      if (verified) await deselectOthers(existing);

      await recordApproval(ctx, { branchId: existing.branchId, entityType: "CLIENT_PO", entityId: existing.id, revision: existing.revision }, "PO_VERIFICATION", body, verified ? "APPROVED" : "REJECTED");
      await prisma.workflowTransitionLog.create({
        data: {
          companyId: ctx.companyId,
          branchId: existing.branchId,
          entityType: "QUOTATION_PO",
          entityId: existing.id,
          fromStage: "TO_VERIFY",
          toStage: verified ? "RECEIVED" : "AWAITING_PO",
          changedById: ctx.userId,
          changedBy: ctx.userName,
          comments: note || `PO verified: ${existing.clientPoNumber}`,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, verified ? "APPROVE" : "REJECT", "Quotation", existing.id, `${verified ? "Verified" : "Sent back"} client PO ${existing.clientPoNumber} for ${existing.quoteNo}${note ? `: ${note}` : ""}`);
      return NextResponse.json({ ok: true });
    }

    // Older jobs can hold more than one received PO. The person says which one is real, and the others are set aside.
    if (entity === "po_choose") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      if (!canApproveQuotation(ctx.role, ctx.isSystemAdmin)) return NextResponse.json({ error: `Role ${ctx.role} cannot choose the client's purchase order` }, { status: 403 });
      if (!isPoReceived(existing)) return NextResponse.json({ error: `${existing.quoteNo} has no verified PO` }, { status: 409 });
      if (await otherHasWork(existing)) return NextResponse.json({ error: "Work already started on another quotation of this job" }, { status: 409 });
      const overall = isOverallQuote(existing) ? null : (await overallQuotes(ctx.companyId, [existing.estimationId])).find((o) => hasClientPo(o));
      if (overall) return NextResponse.json({ error: `The client's PO is on the overall quotation ${overall.quoteNo}` }, { status: 409 });
      await deselectOthers(existing);
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Quotation", existing.id, `Chose ${existing.quoteNo} as the job's client PO. The other quotations are marked as not selected.`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "po_revise") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const remarks = String(body.remarks || "").trim();
      if (remarks.length < 3) {
        return NextResponse.json({ error: "Revision remarks are required before returning to Estimation" }, { status: 400 });
      }

      await prisma.quotation.update({
        where: { id: existing.id },
        data: {
          poStatus: "REVISED",
          poRemarks: remarks,
          clientStage: "OPEN",
          approvalStatus: "DRAFT",
        },
      });
      await reselectOthers(existing);
      const followUpRecord = await findFollowUpRecord(ctx.companyId, "QUOTATION", existing.id);
      if (followUpRecord) await cancelFollowUps(followUpRecord);

      if (existing.estimationId) {
        await prisma.estimation.updateMany({
          where: { id: existing.estimationId, companyId: ctx.companyId },
          data: { status: "REVISED", rejectionReason: remarks },
        });
      }

      if (existing.enquiryId) {
        await prisma.enquiry.updateMany({
          where: { id: existing.enquiryId, companyId: ctx.companyId },
          data: { status: "ESTIMATED" },
        });
      }

      await prisma.workflowTransitionLog.create({
        data: {
          companyId: ctx.companyId,
          branchId: existing.branchId,
          entityType: "PO_REVISE",
          entityId: existing.id,
          fromStage: existing.poStatus,
          toStage: "REVISED_TO_ESTIMATION",
          changedById: ctx.userId,
          changedBy: ctx.userName,
          comments: remarks,
        },
      });

      await logAudit(ctx.companyId, ctx.userId, "REVISE", "Quotation", existing.id, `PO Revise back to Estimation: ${remarks}`);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unsupported patch entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}

export const DELETE = logged(withPortfolio(deleteHandler));

async function deleteHandler(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "crm", action: "delete" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const url = new URL(req.url);
  const entity = url.searchParams.get("entity") || "";
  const id = url.searchParams.get("id") || "";
  if (!entity || !id) return NextResponse.json({ error: "entity and id are required" }, { status: 400 });

  const remove = (model: BinModel, record: { id: string; branchId: string | null }, name: string, client?: string | null) =>
    prisma.$transaction((tx) => deleteWithCopy(tx, ctx, { model, id: record.id, label: client ? `${name}, ${client}` : name, branchId: record.branchId }), { timeout: 30_000 });

  try {
    const elsewhere = await refuseOtherRecords(ctx, entity, { id });
    if (elsewhere) return elsewhere;
    if (entity === "lead") {
      const lead = await prisma.lead.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
      await remove("Lead", lead, `Lead ${lead.leadNo}`, lead.companyName || lead.senderName);
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Lead", id, `Deleted lead ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "vendor") {
      const updated = await prisma.vendor.updateMany({ where: { id, companyId: ctx.companyId }, data: { isActive: false } });
      if (updated.count === 0) return NextResponse.json({ error: "Vendor not found" }, { status: 404 });
      await logAudit(ctx.companyId, ctx.userId, "ARCHIVE", "Vendor", id, `Archived vendor ${id}`);
      return NextResponse.json({ ok: true, mode: "archived" });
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
      await remove("Enquiry", existing, `Enquiry ${existing.inquiryNo}`, existing.companyName);
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Enquiry", id, `Deleted enquiry ${id}`);
      return NextResponse.json({ ok: true, mode: "deleted" });
    }
    if (entity === "inspection") {
      const existing = await prisma.siteInspection.findFirst({ where: { id, companyId: ctx.companyId }, include: { enquiry: { select: { inquiryNo: true, companyName: true } } } });
      if (!existing) return NextResponse.json({ error: "Inspection not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await remove("SiteInspection", existing, `Site inspection for ${existing.enquiry.inquiryNo}`, existing.enquiry.companyName);
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "SiteInspection", id, `Deleted inspection ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "bor") {
      const existing = await prisma.bor.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "BOR not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await remove("Bor", existing, `BOR ${existing.borNo}`, existing.companyName);
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "BOR", id, `Deleted BOR ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "estimation") {
      const existing = await prisma.estimation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Estimation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await remove("Estimation", existing, `Estimation ${existing.estNo}`, existing.companyName);
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Estimation", id, `Deleted estimation ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "boq") {
      const existing = await prisma.boq.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "BOQ/POQ not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await remove("Boq", existing, `${existing.docType} ${existing.boqNo}`, existing.companyName);
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "BOQ", id, `Deleted BOQ/POQ ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "quotation") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      await remove("Quotation", existing, `Quotation ${existing.quoteNo}`, existing.companyName);
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Quotation", id, `Deleted quotation ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "quotation_group") {
      const existing = await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      if (!canAccessBranchRecord(ctx, existing.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });
      const group = existing.estimationId ? await prisma.quotation.findMany({ where: { companyId: ctx.companyId, estimationId: existing.estimationId } }) : [existing];
      for (const quote of group) await remove("Quotation", quote, `Quotation ${quote.quoteNo}`, quote.companyName);
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "Quotation", id, `Deleted quotation group for ${existing.quoteNo}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "activity") {
      const existing = await prisma.activity.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Follow-up not found" }, { status: 404 });
      if (existing.status !== "OPEN") return NextResponse.json({ error: "Closed follow-ups are kept as history" }, { status: 409 });
      await prisma.activity.update({ where: { id: existing.id }, data: { status: "CANCELLED" } });
      await logAudit(ctx.companyId, ctx.userId, "CANCEL", "Activity", id, `Cancelled follow-up ${existing.title}`);
      return NextResponse.json({ ok: true, mode: "cancelled" });
    }
    return NextResponse.json({ error: "Unsupported delete entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}
