import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenant, TenantContext } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { canViewCosts, canPerform, canViewDirectory, canViewPrices, getAllowedCrmPanels } from "@/lib/permissions";
import { orderFields, parseHashQuery, shortHash, Snapshot, STAGES, StageId, verifyChain } from "@/lib/portfolio/chain";
import { isPortfolioCostField, isPortfolioPriceField } from "@/lib/redact";
import { catchUpPortfolios } from "@/lib/portfolio/sync";
import { jobCodes } from "@/lib/portfolio/jobCodes";
import { jobNumber, matchJobNumber } from "@/lib/portfolio/jobCode";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 40;

/** Steps whose details this person may read. The others still appear in the chain, without their contents. */
function readableStages(ctx: TenantContext): Set<string> {
  const panels = new Set<string>(getAllowedCrmPanels(ctx.role, ctx.extraAccess));
  if (canPerform(ctx.role, "projects", "view")) panels.add("projects");
  return new Set(STAGES.filter((s) => panels.has(s.panel)).map((s) => s.id));
}

/** Leads are shared by the whole company until an enquiry places them in a branch, as in the CRM panel. */
function branchScope(ctx: TenantContext): Prisma.DealPortfolioWhereInput {
  if (ctx.allBranchesAccess) return {};
  return { OR: [{ branchId: { in: ctx.allowedBranchIds } }, { branchId: null, enquiryId: null, quotationId: null }] };
}

function searchFilter(query: string, readable: Set<string>): Prisma.DealPortfolioWhereInput {
  const contains = { contains: query, mode: "insensitive" as const };
  const digits = query.replace(/\D+/g, "");
  const hashPrefix = parseHashQuery(query);
  const seesContact = readable.has("LEAD") || readable.has("ENQUIRY");
  return {
    OR: [
      { companyName: contains },
      { title: contains },
      { blocks: { some: { stage: { in: [...readable] }, entityRef: contains } } },
      ...(seesContact ? [{ contactName: contains }] : []),
      ...(seesContact && digits.length >= 5 && /^[\d\s+()-]+$/.test(query) ? [{ contactDigits: { contains: digits } }] : []),
      ...(hashPrefix ? [{ blocks: { some: { hash: { startsWith: hashPrefix } } } }] : []),
    ],
  };
}

export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "crm", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  if (!canViewDirectory(ctx.role, ctx.isSystemAdmin)) return NextResponse.json({ error: "You see your own inspections in CRM & Sales" }, { status: 403 });
  const params = new URL(req.url).searchParams;
  const readable = readableStages(ctx);

  try {
    const id = params.get("id");
    if (id) return await getOne(ctx, id, readable);

    const { remaining } = await catchUpPortfolios(ctx.companyId);
    const code = params.get("code")?.trim();
    if (code) return await getOne(ctx, await findByCode(ctx, code), readable);
    const query = (params.get("q") || "").trim().slice(0, 100);
    const stage = STAGES.find((s) => s.id === params.get("stage"))?.id;
    const skip = Math.max(0, Number(params.get("skip")) || 0);

    const jobs = await jobCodes(ctx.companyId);
    const codeOf = new Map(jobs.map((j) => [j.id, j.code]));
    const byNumber = matchJobNumber(query, jobs);

    const base: Prisma.DealPortfolioWhereInput = {
      companyId: ctx.companyId,
      AND: [branchScope(ctx), ...(query ? [byNumber?.length ? { id: { in: byNumber.map((j) => j.id) } } : searchFilter(query, readable)] : [])],
    };
    const [counts, total, deals] = await Promise.all([
      prisma.dealPortfolio.groupBy({ by: ["stage"], where: base, _count: { _all: true } }),
      prisma.dealPortfolio.count({ where: { ...base, stage } }),
      prisma.dealPortfolio.findMany({ where: { ...base, stage }, orderBy: [{ lastChangeAt: "desc" }, { id: "asc" }], take: PAGE_SIZE, skip }),
    ]);

    return NextResponse.json({
      indexing: remaining,
      total,
      stageCounts: Object.fromEntries(counts.map((c) => [c.stage, c._count._all])),
      deals: deals.map((d) => ({
        id: d.id,
        hash: d.genesisHash,
        code: codeOf.get(d.id) || shortHash(d.genesisHash),
        companyName: d.companyName,
        title: d.title,
        stage: d.stage,
        stagesReached: d.stagesReached,
        statusText: d.statusText,
        outcome: d.outcome,
        blockCount: d.blockCount,
        lastChangeAt: d.lastChangeAt,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/** The job with this number. An older number, or the first part of its hash, still finds it. */
async function findByCode(ctx: TenantContext, code: string): Promise<string> {
  const jobs = await jobCodes(ctx.companyId);
  const found = jobs.find((j) => j.code === code) ?? matchJobNumber(code, jobs)?.[0];
  if (found) return found.id;
  const hash = parseHashQuery(code);
  const deal = hash ? await prisma.dealPortfolio.findFirst({ where: { companyId: ctx.companyId, genesisHash: { startsWith: hash } }, select: { id: true } }) : null;
  return deal?.id ?? "";
}

async function getOne(ctx: TenantContext, id: string, readable: Set<string>) {
  const deal = await prisma.dealPortfolio.findFirst({
    where: { id, companyId: ctx.companyId, AND: [branchScope(ctx)] },
    include: { blocks: { orderBy: { blockIndex: "asc" } } },
  });
  if (!deal) return NextResponse.json({ error: "Portfolio not found" }, { status: 404 });

  const chain = deal.blocks.map((b) => ({ ...b, snapshot: orderFields(b.snapshot as Snapshot) }));
  const check = verifyChain(chain, deal);

  const showPrices = canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);
  const showCosts = canViewCosts(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);
  const visible = (key: string) => (showPrices || !isPortfolioPriceField(key)) && (showCosts || !isPortfolioCostField(key));
  const previous = new Map<string, Snapshot>();
  const blocks = chain.map((b) => {
    const key = `${b.entityType}:${b.entityId}`;
    const before = previous.get(key);
    previous.set(key, b.snapshot);
    const open = readable.has(b.stage);
    return {
      index: b.blockIndex,
      stage: b.stage,
      recordKey: key,
      event: open ? b.event : "Step recorded",
      ref: open ? b.entityRef : null,
      actor: b.actorName,
      at: b.recordedAt,
      hash: b.hash,
      shortHash: shortHash(b.hash),
      prevHash: b.prevHash,
      restricted: !open,
      fields: open ? Object.fromEntries(Object.entries(b.snapshot).filter(([k]) => visible(k))) : null,
      changed: open && before ? Object.keys(b.snapshot).filter((k) => visible(k) && b.snapshot[k] !== before[k]) : [],
    };
  });

  const number = jobNumber(
    chain.map((b) => {
      const text = (key: string) => (typeof b.snapshot[key] === "string" ? (b.snapshot[key] as string) : null);
      const version = b.snapshot.revision ?? b.snapshot.version;
      return { index: b.blockIndex, stage: b.stage, entityId: b.entityId, entityRef: b.entityRef, status: text("status") ?? "", version: typeof version === "number" ? version : null, subject: text("subject"), poDate: text("poDate"), recordedAt: b.recordedAt };
    }),
  );

  const seesContact = readable.has("LEAD") || readable.has("ENQUIRY");
  const reached = new Set(deal.stagesReached);
  const currentIndex = STAGES.findIndex((s) => s.id === deal.stage);
  return NextResponse.json({
    id: deal.id,
    code: number.code || shortHash(deal.genesisHash),
    revisions: number.revisions.filter((r) => readable.has(r.stage)),
    hash: deal.genesisHash,
    shortHash: shortHash(deal.genesisHash),
    headHash: deal.headHash,
    headShortHash: shortHash(deal.headHash),
    companyName: deal.companyName,
    title: deal.title,
    contactName: seesContact ? deal.contactName : null,
    contactPhone: seesContact ? deal.contactPhone : null,
    stage: deal.stage as StageId,
    statusText: deal.statusText,
    outcome: deal.outcome,
    lastChangeAt: deal.lastChangeAt,
    verified: check.ok,
    brokenAt: check.brokenAt,
    currency: ctx.currency,
    stages: STAGES.map((s, i) => ({
      id: s.id,
      label: s.label,
      restricted: !readable.has(s.id),
      state: s.id === deal.stage ? "current" : reached.has(s.id) ? "done" : i < currentIndex ? "skipped" : "waiting",
    })),
    blocks,
  });
}
