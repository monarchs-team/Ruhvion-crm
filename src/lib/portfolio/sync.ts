import { splitTranscript, voiceLanguageName } from "@/lib/voice";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  GENESIS_PREV_HASH,
  hashBlock,
  hashSnapshot,
  humanize,
  Snapshot,
  STAGES,
  StageId,
} from "./chain";
import { isPoReceived } from "../clientPo";
import { INSPECTION_REF } from "./jobCode";

type Tx = Prisma.TransactionClient;

/** What a deal starts from. A quotation is a root only when it has no enquiry. */
export type DealRoot = { kind: "lead" | "enquiry" | "quotation" | "portfolio"; id: string };

export const AUTO_ACTOR = "Recorded automatically";

/** A record older than this when first seen existed before the chain did, so nobody is named as its author. */
const EXISTING_AFTER_MS = 2 * 60_000;

interface DealRecord {
  stage: StageId;
  entityId: string;
  ref: string | null;
  status: string;
  createdAt: Date;
  snapshot: Snapshot;
}

const money = (v: Prisma.Decimal | number | null | undefined) => new Prisma.Decimal(v ?? 0).toFixed(2);
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const text = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
const stageOrder = (stage: string) => STAGES.findIndex((s) => s.id === stage);

async function gatherDeal(tx: Tx, companyId: string, seed: { leadId: string | null; enquiryId: string | null; quotationIds: string[]; workOrderIds: string[]; projectIds: string[] }) {
  const enquiry = seed.enquiryId
    ? await tx.enquiry.findFirst({
        where: { id: seed.enquiryId, companyId },
        include: { clarifications: { select: { status: true } }, inspections: true, bors: { include: { _count: { select: { lines: true } } } }, estimations: true },
      })
    : null;
  const lead = seed.leadId ? await tx.lead.findFirst({ where: { id: seed.leadId, companyId } }) : null;
  const quotations = await tx.quotation.findMany({
    where: { companyId, OR: [{ id: { in: seed.quotationIds } }, ...(seed.enquiryId ? [{ enquiryId: seed.enquiryId }] : [])] },
  });
  const quotationIds = quotations.map((q) => q.id);
  const projects = await tx.project.findMany({
    where: { companyId, OR: [{ id: { in: seed.projectIds } }, { quotationId: { in: quotationIds } }] },
    include: {
      projectEngineer: { select: { fullName: true } },
      siteEngineer: { select: { fullName: true } },
      technicalEngineer: { select: { fullName: true } },
    },
  });
  const workOrders = await tx.workOrder.findMany({
    where: {
      companyId,
      OR: [{ id: { in: seed.workOrderIds } }, { quotationId: { in: quotationIds } }, { projectId: { in: projects.map((p) => p.id) } }],
    },
    include: { siteVisits: true, project: { select: { projectCode: true } } },
  });

  const records: DealRecord[] = [];
  const add = (stage: StageId, row: { id: string; createdAt: Date }, ref: string | null, status: string, fields: Snapshot) =>
    records.push({ stage, entityId: row.id, ref, status, createdAt: row.createdAt, snapshot: { status, ...fields } });

  if (lead) {
    add("LEAD", lead, lead.leadNo, lead.status, {
      company: text(lead.companyName),
      contact: text(lead.pocName),
      mobile: text(lead.pocMobile),
      email: text(lead.pocEmail || lead.senderEmail),
      location: text(lead.location),
      subject: text(lead.subject),
      scope: text(lead.scopeOfWorks),
      source: humanize(lead.source),
      received: day(lead.receivedAt),
      reviewedBy: text(lead.reviewedBy),
      holdReason: text(lead.holdReason),
      closeReason: text(lead.closeReason),
    });
  }
  if (enquiry) {
    add("ENQUIRY", enquiry, enquiry.inquiryNo, enquiry.isFinalized && enquiry.status === "RECEIVED" ? "FINALIZED" : enquiry.status, {
      company: enquiry.companyName,
      contact: text(enquiry.pocName),
      mobile: text(enquiry.pocMobile),
      email: text(enquiry.pocEmail),
      location: text(enquiry.location),
      siteAddress: text(enquiry.address),
      projectTitle: text(enquiry.projectTitle),
      scope: text(enquiry.scopeOfWorks),
      enquiryDate: day(enquiry.enquiryDate),
      deadline: day(enquiry.deadlineDate),
      openQuestions: enquiry.clarifications.filter((c) => c.status === "OPEN").length,
      finalizedBy: text(enquiry.finalizedBy),
      lostReason: text(enquiry.lostReason),
    });
    for (const i of enquiry.inspections) {
      const reported = Boolean(i.reportCreatedAt || i.reportSentAt || ["REPORT_CREATED", "VERIFIED"].includes(i.status));
      // The report has a stage of its own, so its statuses count as a completed inspection here.
      add("INSPECTION", i, enquiry.inquiryNo, reported ? "COMPLETED" : i.status, {
        inspector: i.inspectorName,
        scheduled: day(i.scheduledAt),
        visited: day(i.actualDate),
        measurements: text(i.measurements),
        siteConditions: text(i.siteConditions),
        requirements: text(i.requirements),
        rescheduleReason: text(i.rescheduleReason),
      });
      if (reported) {
        add("REPORT", { id: i.id, createdAt: i.reportCreatedAt ?? i.updatedAt }, text(i.reportPdfName) || enquiry.inquiryNo, i.status === "VERIFIED" ? "VERIFIED" : i.reportSentAt ? "SENT" : "REPORT_CREATED", {
          findings: text(i.findings),
          // Only where somebody spoke, so the records of the other reports stay as they are.
          ...(i.voiceTranscriptNative ? { transcript: `${voiceLanguageName(i.voiceNoteLang)}: ${i.voiceTranscriptNative}` } : {}),
          ...(i.voiceTranscriptEn ? { spokenNotesInEnglish: i.voiceTranscriptEn } : {}),
          createdBy: text(i.reportCreatedBy),
          sent: day(i.reportSentAt),
          clientConfirmedScope: text(i.clientConfirmedScope),
          confirmedBy: text(i.clientConfirmMethod),
          verifiedBy: text(i.verifiedBy),
        });
      }
    }
    for (const b of enquiry.bors) {
      add("BOR", b, b.borNo, b.status, {
        revision: b.revision,
        items: b._count.lines,
        total: money(b.totalAmount),
        finalizedBy: text(b.finalizedBy),
        notes: text(b.notes),
      });
    }
    for (const e of enquiry.estimations) {
      add("ESTIMATION", e, e.estNo, e.status, {
        version: e.version,
        purchase: money(e.purchaseTotal),
        labour: money(e.labourTotal),
        overhead: money(e.overheadTotal),
        other: money(e.miscTotal),
        costTotal: money(e.grandTotal),
        proposedQuote: money(e.proposedQuoteValue),
        managerApprovedBy: text(e.managerApprovedBy),
        gmApprovedBy: text(e.gmApprovedBy),
        returnReason: text(e.rejectionReason),
      });
    }
  }
  for (const q of quotations) {
    const status = q.clientStage !== "OPEN" ? q.clientStage : q.approvalStatus;
    add("QUOTATION", q, q.quoteNo, status, {
      revision: q.revision,
      subject: text(q.subject),
      subtotal: money(q.subtotal),
      discount: money(q.discountAmount),
      tax: money(q.taxAmount),
      grandTotal: money(q.grandTotal),
      validityDays: q.validityDays,
      approval: humanize(q.approvalStatus),
      approvedBy: text(q.approvedBy),
      sent: day(q.sentAt),
      returnReason: text(q.rejectionReason),
    });
    const received = isPoReceived(q);
    if (received || q.poStatus !== "NONE") {
      add("PURCHASE_ORDER", { id: q.id, createdAt: q.confirmedAt ?? q.sentAt ?? q.updatedAt }, text(q.clientPoNumber) || q.quoteNo, received ? "RECEIVED" : q.poStatus, {
        quotation: q.quoteNo,
        poNumber: text(q.clientPoNumber),
        poDate: day(q.clientPoDate),
        value: money(q.grandTotal),
        document: text(q.clientPoUrl) ? "Attached" : null,
        remarks: text(q.poRemarks),
      });
    }
  }
  for (const w of workOrders) {
    add("WORK_ORDER", w, w.iwoNo, w.status, {
      assignedTo: text(w.assignedTo),
      clientPo: text(w.clientPoNumber),
      starts: day(w.commenceDate),
      ends: day(w.completionDate),
      site: text(w.siteLocation),
      scope: text(w.scopeOfWorks),
      exclusions: text(w.exclusions),
      paymentTerm: text(w.paymentTerm),
      project: w.project?.projectCode ?? null,
    });
    for (const v of w.siteVisits) {
      const { description, languageName, spoken } = splitTranscript(v.findings);
      add("SITE_VISIT", v, v.visitNo, v.status, {
        workOrder: w.iwoNo,
        visitor: v.visitorName,
        scheduled: day(v.scheduledAt),
        visited: day(v.visitedAt),
        siteConditions: text(v.siteConditions),
        measurements: text(v.measurements),
        findings: text(description),
        ...(spoken ? { transcript: `${languageName}: ${spoken}` } : {}),
        readyToStart: v.readyToStart,
      });
    }
  }
  for (const p of projects) {
    add("PROJECT", p, p.projectCode, p.status, {
      name: p.name,
      client: p.clientName,
      site: text(p.siteLocation),
      projectEngineer: p.projectEngineer?.fullName ?? null,
      siteEngineer: p.siteEngineer?.fullName ?? null,
      technicalEngineer: p.technicalEngineer?.fullName ?? null,
      starts: day(p.startDate),
      due: day(p.dueDate),
      progress: `${p.progressPct}%`,
      quotedValue: money(p.quotedValue),
      budget: money(p.boqBudget),
    });
  }
  records.sort((a, b) => stageOrder(a.stage) - stageOrder(b.stage) || a.createdAt.getTime() - b.createdAt.getTime() || a.entityId.localeCompare(b.entityId));

  const contactPhone = text(enquiry?.pocMobile) || text(lead?.pocMobile);
  const company = [enquiry?.companyName, lead?.companyName, quotations[0]?.companyName, lead?.senderName, lead?.senderEmail].map(text).find(Boolean);
  return {
    records,
    header: {
      branchId: enquiry?.branchId ?? quotations[0]?.branchId ?? lead?.branchId ?? null,
      companyName: company || "Unnamed lead",
      title: text(enquiry?.projectTitle) || text(enquiry?.scopeOfWorks) || text(lead?.scopeOfWorks) || text(lead?.subject) || text(quotations[0]?.subject),
      contactName: text(enquiry?.pocName) || text(lead?.pocName),
      contactPhone,
      contactDigits: contactPhone ? contactPhone.replace(/\D+/g, "") : null,
    },
  };
}

/** Where the deal stands now. A PO sent back for revision puts the deal back at estimation. */
export function summarizeDeal(records: Pick<DealRecord, "stage" | "status" | "createdAt">[]) {
  const live = records.filter((r) => r.status !== "CANCELLED");
  const quotes = live.filter((r) => r.stage === "QUOTATION");
  const revisedPos = live.filter((r) => r.stage === "PURCHASE_ORDER" && r.status === "REVISED").length;
  const sentBack = revisedPos > 0 && revisedPos >= quotes.length;
  const counted = live.filter((r) => {
    if (r.stage === "PURCHASE_ORDER") return r.status !== "REVISED";
    return !(sentBack && r.stage === "QUOTATION");
  });
  const stagesReached = STAGES.map((s) => s.id).filter((id) => counted.some((r) => r.stage === id));
  const stage: StageId = stagesReached[stagesReached.length - 1] ?? "LEAD";
  const latest = counted.filter((r) => r.stage === stage).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const status = latest?.status ?? "REMOVED";

  const won = counted.some((r) => r.stage === "PROJECT" || (r.stage === "PURCHASE_ORDER" && r.status === "RECEIVED"));
  const enquiryStatus = live.find((r) => r.stage === "ENQUIRY")?.status;
  const closed =
    records.length === 0 ||
    (!won &&
      (["CLOSED", "REJECTED"].includes(enquiryStatus ?? "") ||
        (stage === "LEAD" && status === "CLOSED") ||
        (quotes.length > 0 && quotes.every((q) => q.status === "DECLINED"))));
  return { stage, stagesReached, statusText: humanize(status), outcome: won ? "WON" : closed ? "CLOSED" : "ACTIVE" };
}

/** Site inspections have no number of their own in the CRM, so the job's record gives them one and remembers it. */
async function nextInspectionRef(tx: Tx, companyId: string): Promise<string> {
  const seq = await tx.numberSequence.upsert({
    where: { companyId_docType: { companyId, docType: "SITE_INSPECTION" } },
    create: { companyId, docType: "SITE_INSPECTION", prefix: "SI-", nextNo: 2, padding: 4 },
    update: { nextNo: { increment: 1 } },
  });
  return `SI-${String(seq.nextNo - 1).padStart(4, "0")}`;
}

function describeEvent(record: DealRecord, previous: Snapshot | null, existing: boolean): string {
  const label = STAGES[stageOrder(record.stage)].label;
  if (!previous && !existing && record.stage === "PURCHASE_ORDER") {
    return record.status === "RECEIVED" ? "Purchase order: Received" : record.status === "TO_VERIFY" ? "Purchase order: To verify" : "Waiting for the client's purchase order";
  }
  if (!previous) return existing ? `${label} added from existing records` : `${label} created`;
  if (previous.status !== record.snapshot.status) return `${label}: ${humanize(record.status)}`;
  return `${label} updated`;
}

/**
 * Compares a deal's records with the last block written for each one and appends a block for every difference.
 * Running it again with nothing changed writes nothing.
 */
export async function syncDeal(companyId: string, root: DealRoot, actorName: string): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      // One writer per company at a time, so two requests can never append the same block number.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`portfolio:${companyId}`}))`;
      const syncedAt = new Date();

      const linkedLead =
        root.kind === "enquiry" ? await tx.lead.findFirst({ where: { companyId, enquiryId: root.id }, select: { id: true } }) : null;
      const portfolio = await tx.dealPortfolio.findFirst({
        where:
          root.kind === "portfolio"
            ? { companyId, id: root.id }
            : root.kind === "lead"
              ? { companyId, leadId: root.id }
              : root.kind === "quotation"
                ? { companyId, quotationId: root.id }
                : { companyId, OR: [{ enquiryId: root.id }, ...(linkedLead ? [{ leadId: linkedLead.id, enquiryId: null }] : [])] },
        orderBy: { createdAt: "asc" },
      });
      if (root.kind === "portfolio" && !portfolio) return;

      const blocks = portfolio
        ? await tx.portfolioBlock.findMany({
            where: { portfolioId: portfolio.id },
            orderBy: { blockIndex: "asc" },
            select: { entityType: true, entityId: true, entityRef: true, event: true, stage: true, contentHash: true, snapshot: true },
          })
        : [];
      const lastByEntity = new Map(blocks.map((b) => [`${b.entityType}:${b.entityId}`, b]));
      const known = (type: StageId) => [...lastByEntity.values()].filter((b) => b.entityType === type).map((b) => b.entityId);

      const leadId = portfolio?.leadId ?? (root.kind === "lead" ? root.id : (linkedLead?.id ?? null));
      const enquiryId = root.kind === "enquiry" ? root.id : (portfolio?.enquiryId ?? null);
      const quotationId = root.kind === "quotation" ? root.id : (portfolio?.quotationId ?? null);

      const { records, header } = await gatherDeal(tx, companyId, {
        leadId,
        enquiryId,
        quotationIds: [...known("QUOTATION"), ...(quotationId ? [quotationId] : [])],
        workOrderIds: known("WORK_ORDER"),
        projectIds: known("PROJECT"),
      });

      const pending: { stage: string; event: string; actorName: string; entityType: string; entityId: string; entityRef: string | null; snapshot: Snapshot; contentHash: string }[] = [];
      const seen = new Set<string>();
      let allExisting = true;
      let onlyNumbered = true;
      for (const r of records) {
        const key = `${r.stage}:${r.entityId}`;
        seen.add(key);
        const last = lastByEntity.get(key);
        const contentHash = hashSnapshot(r.snapshot);
        const same = last?.contentHash === contentHash;
        const given = r.stage === "INSPECTION" && INSPECTION_REF.test(last?.entityRef ?? "") ? last!.entityRef : null;
        const ref = r.stage !== "INSPECTION" ? r.ref : (given ?? (await nextInspectionRef(tx, companyId)));
        if (same && (r.stage !== "INSPECTION" || given)) continue;
        onlyNumbered &&= same;
        const existing = !last && syncedAt.getTime() - r.createdAt.getTime() > EXISTING_AFTER_MS;
        allExisting &&= existing;
        pending.push({
          stage: r.stage,
          event: same ? "Site inspection got its number" : describeEvent(r, last ? (last.snapshot as Snapshot) : null, existing),
          actorName: existing || same ? AUTO_ACTOR : actorName,
          entityType: r.stage,
          entityId: r.entityId,
          entityRef: ref,
          snapshot: r.snapshot,
          contentHash,
        });
      }
      for (const [key, last] of lastByEntity) {
        if (seen.has(key) || (last.snapshot as Snapshot).status === "REMOVED") continue;
        const snapshot: Snapshot = { status: "REMOVED" };
        allExisting = false;
        onlyNumbered = false;
        pending.push({
          stage: last.stage,
          event: `${STAGES[stageOrder(last.stage)].label} deleted`,
          actorName,
          entityType: last.entityType,
          entityId: last.entityId,
          entityRef: last.entityRef,
          snapshot,
          contentHash: hashSnapshot(snapshot),
        });
      }

      if (pending.length === 0) {
        if (portfolio) await tx.dealPortfolio.update({ where: { id: portfolio.id }, data: { syncedAt } });
        return;
      }

      const portfolioId = portfolio?.id ?? crypto.randomUUID();
      let prevHash = portfolio?.headHash ?? GENESIS_PREV_HASH;
      const start = portfolio?.blockCount ?? 0;
      const rows = pending.map((p, n) => {
        const content = { ...p, portfolioId, blockIndex: start + n, recordedAt: syncedAt, prevHash };
        const hash = hashBlock(content);
        prevHash = hash;
        return { ...content, hash };
      });

      // After a delete the live records may be gone; keep the last known names so the deal can still be found.
      const data = {
        ...(records.length > 0 ? header : {}),
        ...summarizeDeal(records),
        leadId,
        enquiryId,
        quotationId,
        headHash: prevHash,
        blockCount: start + rows.length,
        syncedAt,
        lastChangeAt: portfolio && onlyNumbered ? portfolio.lastChangeAt : allExisting ? records.reduce((max, r) => (r.createdAt > max ? r.createdAt : max), new Date(0)) : syncedAt,
      };
      if (portfolio) await tx.dealPortfolio.update({ where: { id: portfolio.id }, data });
      else await tx.dealPortfolio.create({ data: { id: portfolioId, companyId, genesisHash: rows[0].hash, ...header, ...data } });
      await tx.portfolioBlock.createMany({ data: rows });
    },
    { timeout: 20_000, maxWait: 20_000 },
  );
}

const rootOf = (r: { enquiryId: string | null; id: string }, fallback: "lead" | "quotation"): DealRoot =>
  r.enquiryId ? { kind: "enquiry", id: r.enquiryId } : { kind: fallback, id: r.id };

/** Finds the deals that the given record ids belong to, including records that no longer exist. */
export async function findDealRoots(companyId: string, ids: string[]): Promise<DealRoot[]> {
  if (ids.length === 0) return [];
  const id = { in: ids };
  const viaQuotation = { select: { id: true, enquiryId: true } };
  const [recorded, leads, enquiries, inspections, bors, estimations, quotations, workOrders, siteVisits, projects] = await Promise.all([
    prisma.portfolioBlock.findMany({ where: { entityId: id, portfolio: { companyId } }, distinct: ["portfolioId"], select: { portfolioId: true } }),
    prisma.lead.findMany({ where: { companyId, id }, select: { id: true, enquiryId: true } }),
    prisma.enquiry.findMany({ where: { companyId, id }, select: { id: true } }),
    prisma.siteInspection.findMany({ where: { companyId, id }, select: { enquiryId: true } }),
    prisma.bor.findMany({ where: { companyId, id, enquiryId: { not: null } }, select: { enquiryId: true } }),
    prisma.estimation.findMany({ where: { companyId, id }, select: { enquiryId: true } }),
    prisma.quotation.findMany({ where: { companyId, id }, select: { id: true, enquiryId: true } }),
    prisma.workOrder.findMany({ where: { companyId, id }, select: { quotation: viaQuotation, project: { select: { quotation: viaQuotation } } } }),
    prisma.siteVisit.findMany({ where: { companyId, id }, select: { workOrder: { select: { quotation: viaQuotation, project: { select: { quotation: viaQuotation } } } } } }),
    prisma.project.findMany({ where: { companyId, id }, select: { quotation: viaQuotation } }),
  ]);

  const quotationRows = [
    ...quotations,
    ...[...workOrders, ...siteVisits.map((v) => v.workOrder)].map((w) => w.quotation ?? w.project?.quotation),
    ...projects.map((p) => p.quotation),
  ].filter((q): q is { id: string; enquiryId: string | null } => Boolean(q));

  // A quotation whose enquiry was deleted still belongs to the chain that already recorded it.
  const orphanIds = quotationRows.filter((q) => !q.enquiryId).map((q) => q.id);
  const orphanHomes = orphanIds.length
    ? await prisma.portfolioBlock.findMany({
        where: { entityType: "QUOTATION", entityId: { in: orphanIds }, portfolio: { companyId } },
        select: { portfolioId: true, entityId: true },
      })
    : [];
  const homeOf = new Map(orphanHomes.map((b) => [b.entityId, b.portfolioId]));

  const enquiryIds = [
    ...enquiries.map((e) => e.id),
    ...[...inspections, ...bors, ...estimations].map((r) => r.enquiryId).filter((x): x is string => Boolean(x)),
  ];
  const roots: DealRoot[] = [
    ...leads.map((l) => rootOf(l, "lead")),
    ...enquiryIds.map((e): DealRoot => ({ kind: "enquiry", id: e })),
    ...quotationRows.map((q): DealRoot => {
      const home = q.enquiryId ? undefined : homeOf.get(q.id);
      return home ? { kind: "portfolio", id: home } : rootOf(q, "quotation");
    }),
    ...recorded.map((b): DealRoot => ({ kind: "portfolio", id: b.portfolioId })),
  ];
  return [...new Map(roots.map((r) => [`${r.kind}:${r.id}`, r])).values()];
}

const CATCH_UP_BATCH = 60;
const OVERLAP_MS = 60_000;

/**
 * Records changes that did not come through a wrapped request: emailed leads, supplier replies, and everything that
 * existed before the portfolio did. Returns how many deals are still waiting, so a large first run can go in batches.
 */
export async function catchUpPortfolios(companyId: string): Promise<{ remaining: number }> {
  const state = await prisma.portfolioSyncState.findUnique({ where: { companyId } });
  const startedAt = new Date();
  const since = state ? new Date(state.syncedAt.getTime() - OVERLAP_MS) : new Date(0);
  const where = { companyId, updatedAt: { gte: since } };
  const pick = { id: true, updatedAt: true } as const;

  const rows = (
    await Promise.all([
      prisma.lead.findMany({ where, select: pick }),
      prisma.enquiry.findMany({ where, select: pick }),
      prisma.siteInspection.findMany({ where, select: pick }),
      prisma.bor.findMany({ where, select: pick }),
      prisma.estimation.findMany({ where, select: pick }),
      prisma.quotation.findMany({ where, select: pick }),
      prisma.workOrder.findMany({ where, select: pick }),
      prisma.siteVisit.findMany({ where, select: pick }),
      prisma.project.findMany({ where, select: pick }),
    ])
  ).flat();
  if (rows.length === 0) return { remaining: 0 };

  // Records already covered by a sync that ran after their last change need no work.
  const covered = new Map<string, Date>();
  const recorded = await prisma.portfolioBlock.findMany({
    where: { portfolio: { companyId, syncedAt: { gte: since } } },
    distinct: ["entityId"],
    select: { entityId: true, portfolio: { select: { syncedAt: true } } },
  });
  for (const b of recorded) covered.set(b.entityId, b.portfolio.syncedAt);
  const stale = rows.filter((r) => {
    const at = covered.get(r.id);
    return !at || at <= r.updatedAt;
  });

  const roots = await findDealRoots(companyId, stale.map((r) => r.id));
  for (const root of roots.slice(0, CATCH_UP_BATCH)) {
    await syncDeal(companyId, root, AUTO_ACTOR);
  }
  const remaining = Math.max(0, roots.length - CATCH_UP_BATCH);
  if (remaining === 0) {
    await prisma.portfolioSyncState.upsert({
      where: { companyId },
      create: { companyId, syncedAt: startedAt },
      update: { syncedAt: startedAt },
    });
  }
  return { remaining };
}
