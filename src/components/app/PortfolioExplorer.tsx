"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Check, ChevronDown, Copy, Search, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { useTenantApi } from "@/lib/useTenantApi";
import { cn, formatMoney } from "@/lib/utils";
import { Button, Card, Modal, Skeleton, Tabs } from "@/components/ui/primitives";
import { JobNumberText } from "@/components/app/JobCode";
import { closeJob, openJob, useJobPopup } from "@/lib/jobPopup";

type Outcome = "ACTIVE" | "WON" | "CLOSED";
type FieldValue = string | number | boolean | null;

interface DealSummary {
  id: string;
  /** The job number, such as L10-E45-SI5-B1-ES1-Q1-PO26/1. */
  code: string;
  hash: string;
  companyName: string;
  title: string | null;
  stage: string;
  stagesReached: string[];
  statusText: string;
  outcome: Outcome;
  blockCount: number;
  lastChangeAt: string;
}

interface Block {
  index: number;
  stage: string;
  recordKey: string;
  event: string;
  ref: string | null;
  actor: string;
  at: string;
  hash: string;
  shortHash: string;
  prevHash: string;
  restricted: boolean;
  fields: Record<string, FieldValue> | null;
  changed: string[];
}

interface DealDetail {
  id: string;
  code: string;
  revisions: { code: string; stage: string; index: number }[];
  hash: string;
  shortHash: string;
  headHash: string;
  headShortHash: string;
  companyName: string;
  title: string | null;
  contactName: string | null;
  contactPhone: string | null;
  stage: string;
  statusText: string;
  outcome: Outcome;
  verified: boolean;
  brokenAt: number | null;
  currency: string;
  stages: { id: string; label: string; restricted: boolean; state: "done" | "current" | "skipped" | "waiting" }[];
  blocks: Block[];
}

const STAGE_LABELS: [string, string][] = [
  ["LEAD", "Lead"],
  ["ENQUIRY", "Enquiry"],
  ["INSPECTION", "Site inspection"],
  ["REPORT", "Report"],
  ["BOR", "BOR"],
  ["ESTIMATION", "Estimation"],
  ["QUOTATION", "Quotation"],
  ["PURCHASE_ORDER", "Purchase order"],
  ["WORK_ORDER", "Work order"],
  ["SITE_VISIT", "Site visit"],
  ["PROJECT", "Project"],
];
const RECENT_BLOCKS = 8;
const stageLabel = (id: string) => STAGE_LABELS.find(([s]) => s === id)?.[1] ?? id;

const MONEY_FIELDS = new Set([
  "total", "purchase", "labour", "overhead", "other", "costTotal", "proposedQuote", "subtotal", "discount", "tax", "grandTotal", "value", "quotedValue", "budget",
]);
const FIELD_LABELS: Record<string, string> = { poNumber: "PO number", poDate: "PO date", gmApprovedBy: "GM approved by", clientPo: "Client PO" };

function fieldLabel(key: string): string {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  const spaced = key.replace(/([A-Z])/g, " $1").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function fieldText(key: string, value: FieldValue, currency: string): string {
  if (value === null || value === "") return "Not recorded";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (MONEY_FIELDS.has(key)) return formatMoney(value, currency);
  if (key === "status") {
    const text = String(value).replace(/_/g, " ").toLowerCase();
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  return String(value);
}

function formatWhen(value: string): string {
  return new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** A bar pattern drawn from the hash itself, so the same hash always looks the same and a changed one does not. */
function HashMark({ hash, className }: { hash: string; className?: string }) {
  const bars = hash.slice(0, 16).split("").map((c) => parseInt(c, 16));
  return (
    <svg viewBox="0 0 64 24" aria-hidden="true" className={cn("shrink-0 text-brand-700 dark:text-brand-400", className)}>
      {bars.map((v, i) => {
        const h = 4 + (v / 15) * 20;
        return <rect key={i} x={i * 4} y={(24 - h) / 2} width={2.5} height={h} rx={1.25} fill="currentColor" opacity={v % 2 ? 1 : 0.45} />;
      })}
    </svg>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          setCopied(false);
        }
      }}
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-stone-100"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-brand-600 dark:text-brand-400" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

function OutcomePill({ outcome, text }: { outcome: Outcome; text: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap",
        outcome === "WON" && "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
        outcome === "ACTIVE" && "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
        outcome === "CLOSED" && "bg-stone-200 text-stone-600 dark:bg-zinc-800 dark:text-zinc-400",
      )}
    >
      {text}
    </span>
  );
}

/** One job in a pop-up over any page. It is in the page frame once; openJob() opens it. */
export function JobPopup({ companySlug }: { companySlug: string }) {
  const { apiFetch } = useTenantApi(companySlug);
  const job = useJobPopup();
  const [detail, setDetail] = useState<DealDetail | null>(null);
  const [error, setError] = useState("");
  const popupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!job) return;
    let isCurrent = true;
    setDetail(null);
    setError("");
    const params = new URLSearchParams(job.id ? { id: job.id } : { code: job.code ?? "" });
    apiFetch(`/api/v1/portfolio?${params}`).then((json: DealDetail) => {
      if (!isCurrent) return;
      setDetail(json);
      job.onLoaded?.(json.code);
    }, (e: unknown) => isCurrent && setError(e instanceof Error ? e.message : "This portfolio could not be opened"));
    return () => {
      isCurrent = false;
    };
  }, [apiFetch, job]);

  // While the pop-up is open the page behind stays still, and closing returns to what opened it.
  const isOpen = job !== null;
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    popupRef.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      opener?.focus({ preventScroll: true });
    };
  }, [isOpen]);

  // It belongs to the page it was opened on.
  const pathname = usePathname();
  useEffect(() => () => closeJob(), [pathname]);

  return (
    <Modal open={isOpen} onClose={closeJob} title={detail?.companyName ?? job?.name ?? "Portfolio"} maxWidth="max-w-5xl" zIndexClass="z-[90]">
      <div ref={popupRef} tabIndex={-1} className="focus:outline-none">
        {error ? <p role="alert" className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p> : detail ? <DealView key={detail.id} deal={detail} /> : <Skeleton className="h-96" />}
      </div>
    </Modal>
  );
}

/** With inAddress the open job is in the address, so the link to it can be shared. */
export function PortfolioExplorer({ companySlug, openHash, inAddress }: { companySlug: string; openHash: string | null; inAddress?: boolean }) {
  const { apiFetch } = useTenantApi(companySlug);
  const [query, setQuery] = useState(openHash ?? "");
  const [stage, setStage] = useState<string | null>(null);
  const [deals, setDeals] = useState<DealSummary[] | null>(null);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [indexing, setIndexing] = useState(0);
  const [error, setError] = useState("");
  const listRequest = useRef(0);
  const autoOpen = useRef(openHash);

  const openDeal = useCallback(
    (id: string, name?: string) =>
      openJob({
        id,
        name,
        onLoaded: (code) => {
          if (inAddress) window.history.replaceState(null, "", `#portfolio/${code.replace(/^#/, "")}`);
        },
        onClosed: () => {
          // A link to one deal fills the search with its number; closing it brings every deal back.
          setQuery((q) => (q === openHash ? "" : q));
          if (inAddress && window.location.hash.startsWith("#portfolio/")) window.history.replaceState(null, "", "#portfolio");
        },
      }),
    [inAddress, openHash],
  );

  const loadList = useCallback(
    async (skip = 0) => {
      const request = ++listRequest.current;
      setError("");
      const params = new URLSearchParams({ q: query, skip: String(skip) });
      if (stage) params.set("stage", stage);
      try {
        const json = await apiFetch(`/api/v1/portfolio?${params}`);
        if (request !== listRequest.current) return;
        setDeals((prev) => (skip > 0 && prev ? [...prev, ...json.deals] : json.deals));
        setTotal(json.total);
        setCounts(json.stageCounts);
        setIndexing(json.indexing);
        if (autoOpen.current && json.indexing === 0) {
          autoOpen.current = null;
          if (json.deals.length === 1) openDeal(json.deals[0].id, json.deals[0].companyName);
        }
      } catch (e) {
        if (request !== listRequest.current) return;
        setError(e instanceof Error ? e.message : "The portfolio could not be loaded");
      }
    },
    [apiFetch, openDeal, query, stage],
  );

  useEffect(() => {
    const timer = setTimeout(() => loadList(), 250);
    return () => clearTimeout(timer);
  }, [loadList]);

  // The first visit builds chains for existing deals in batches; keep going until all are in.
  useEffect(() => {
    if (indexing === 0) return;
    const timer = setTimeout(() => loadList(), 100);
    return () => clearTimeout(timer);
  }, [indexing, deals, loadList]);

  const allCount = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-4">
      <Card className="p-4 sm:p-5">
        <label htmlFor="portfolio-search" className="block text-lg font-extrabold tracking-tight text-slate-900 dark:text-stone-100">
          Find any job
        </label>
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-stone-400" />
          <input
            id="portfolio-search"
            type="text"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Job number (L10-E45), client, phone, quotation, PO or project"
            className="w-full rounded-2xl border border-stone-200 bg-white py-3.5 pl-12 pr-12 text-base text-slate-900 placeholder:text-stone-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/25 dark:border-zinc-700 dark:bg-zinc-900 dark:text-stone-100 dark:placeholder:text-zinc-500"
          />
          {query && (
            <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter by current stage">
          {[["", "All", allCount] as const, ...STAGE_LABELS.map(([id, label]) => [id, label, counts[id] ?? 0] as const)].map(([id, label, count]) => {
            const active = (stage ?? "") === id;
            if (count === 0 && id && !active) return null;
            return (
              <button
                key={id || "all"}
                type="button"
                aria-pressed={active}
                onClick={() => setStage(id || null)}
                className={cn(
                  "rounded-full px-3 py-1.5 text-xs font-semibold transition",
                  active
                    ? "bg-[#181b1a] text-white dark:bg-white dark:text-zinc-900"
                    : "bg-stone-100 text-stone-600 hover:bg-stone-200 dark:bg-zinc-800 dark:text-stone-300 dark:hover:bg-zinc-700",
                )}
              >
                {label} <span className="tabular-nums opacity-70">{count}</span>
              </button>
            );
          })}
        </div>
      </Card>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <span>{error}</span>
          <Button size="sm" variant="secondary" onClick={() => loadList()}>Try again</Button>
        </div>
      )}
      {indexing > 0 && (
        <p role="status" className="text-sm text-stone-600 dark:text-zinc-400">Reading existing jobs. {indexing} left.</p>
      )}

      {deals?.length === 0 && indexing === 0 ? (
        <Card className="p-6 text-sm text-stone-600 dark:text-zinc-400">
          {query || stage ? "No job matches. Try part of the client name, or clear the stage filter." : "No jobs yet. The first lead or enquiry you add starts one here."}
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {deals === null && !error && Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-56" />)}
          {deals?.map((d) => <DealCard key={d.id} deal={d} onOpen={() => openDeal(d.id, d.companyName)} />)}
        </div>
      )}
      {deals && deals.length < total && (
        <Button variant="secondary" className="w-full" onClick={() => loadList(deals.length)}>Show more ({total - deals.length} left)</Button>
      )}
    </div>
  );
}

function DealCard({ deal, onOpen }: { deal: DealSummary; onOpen: () => void }) {
  const reached = new Set(deal.stagesReached);
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onOpen}
      className="flex h-full w-full min-w-0 flex-col rounded-3xl border border-stone-200/80 bg-white/85 p-5 text-left transition hover:-translate-y-0.5 hover:border-brand-600 hover:bg-white hover:shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 motion-reduce:transform-none dark:border-zinc-800 dark:bg-zinc-900/80 dark:hover:border-brand-400 dark:hover:bg-zinc-900"
    >
      <span className="block w-full font-mono text-base font-bold leading-snug tracking-tight text-brand-700 dark:text-brand-400"><JobNumberText code={deal.code} /></span>
      <span className="mt-4 block w-full truncate text-base font-bold text-slate-900 dark:text-stone-100">{deal.companyName}</span>
      {deal.title && <span className="mt-0.5 line-clamp-2 w-full break-words text-sm text-stone-500 dark:text-zinc-400">{deal.title}</span>}
      <span className="mt-auto block w-full pt-5">
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-semibold text-slate-700 dark:text-stone-300">{stageLabel(deal.stage)}</span>
          <OutcomePill outcome={deal.outcome} text={deal.statusText} />
        </span>
        <span className="mt-3 flex gap-0.5" aria-hidden="true">
          {STAGE_LABELS.map(([id]) => (
            <span key={id} className={cn("h-1.5 flex-1 rounded-full", reached.has(id) ? "bg-brand-600 dark:bg-brand-400" : "bg-stone-200 dark:bg-zinc-800")} />
          ))}
        </span>
        <span className="mt-3 flex items-center justify-between gap-2 text-xs text-stone-500 dark:text-zinc-400">
          <span>{deal.blockCount} {deal.blockCount === 1 ? "change" : "changes"}</span>
          <span className="truncate">{formatWhen(deal.lastChangeAt)}</span>
        </span>
      </span>
    </button>
  );
}

type DealViewId = "details" | "timeline" | "revisions" | "history";

function DealView({ deal }: { deal: DealDetail }) {
  const [view, setView] = useState<DealViewId>(deal.verified ? "details" : "history");
  // Steps that a role may not read are left out everywhere, not shown as locked.
  const stages = deal.stages.filter((s) => !s.restricted);
  const blocks = deal.blocks.filter((b) => !b.restricted);

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 p-5 sm:p-6">
          <div className="min-w-0">
            {deal.title && <p className="max-w-prose text-sm text-stone-600 dark:text-zinc-400">{deal.title}</p>}
            {(deal.contactName || deal.contactPhone) && (
              <p className="mt-1 text-sm text-stone-600 dark:text-zinc-400">{[deal.contactName, deal.contactPhone].filter(Boolean).join(", ")}</p>
            )}
          </div>
          <OutcomePill outcome={deal.outcome} text={`${stageLabel(deal.stage)}: ${deal.statusText}`} />
        </div>
        <div className="bg-brand-950 p-5 text-white sm:px-6">
          <p className="text-xs text-emerald-100/75">Job number</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <p className="font-mono text-xl font-bold tracking-tight sm:text-2xl"><JobNumberText code={deal.code} /></p>
            <CopyButton value={deal.code} label="Copy job number" />
          </div>
        </div>
      </Card>

      <Tabs
        active={view}
        onChange={(id) => setView(id as DealViewId)}
        tabs={[
          { id: "details", label: "Details" },
          { id: "timeline", label: "Timeline" },
          { id: "revisions", label: "Revisions", count: revisedParts(deal).length },
          { id: "history", label: "History", count: blocks.length },
        ]}
      />

      {view === "details" && <DetailsView deal={deal} stages={stages} />}
      {view === "timeline" && <TimelineView deal={deal} stages={stages} blocks={blocks} />}
      {view === "revisions" && <RevisionsView deal={deal} />}
      {view === "history" && <HistoryView deal={deal} blocks={blocks} />}
    </div>
  );
}

function DetailsView({ deal, stages }: { deal: DealDetail; stages: DealDetail["stages"] }) {
  const [stageId, setStageId] = useState(deal.stage);
  const stage = stages.find((s) => s.id === stageId) ?? stages.findLast((s) => s.state === "done") ?? stages[0];

  /** The newest block of each record is that record's present state. */
  const records = useMemo(() => {
    const latest = new Map<string, Block>();
    for (const b of deal.blocks) latest.set(b.recordKey, b);
    return [...latest.values()].filter((b) => b.stage === stage?.id);
  }, [deal.blocks, stage?.id]);

  if (!stage) return <Card className="p-5 text-sm text-stone-600 dark:text-zinc-400">Your role has no part in this job.</Card>;
  return (
    <Card className="p-5 sm:p-6">
      <div className="-mx-1 overflow-x-auto px-1 pb-2">
        <ol className="flex" style={{ minWidth: stages.length * 74 }}>
          {stages.map((s, i) => {
            const filled = s.state === "done" || s.state === "current";
            return (
              <li key={s.id} className="relative flex-1">
                {i > 0 && (
                  <span aria-hidden="true" className={cn("absolute right-1/2 top-[13px] h-0.5 w-full", filled || s.state === "skipped" ? "bg-brand-600 dark:bg-brand-400" : "bg-stone-200 dark:bg-zinc-800")} />
                )}
                <button
                  type="button"
                  aria-pressed={s.id === stage.id}
                  onClick={() => setStageId(s.id)}
                  className="group relative z-10 flex w-full flex-col items-center gap-2 rounded-lg px-0.5 text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  <span
                    className={cn(
                      "flex h-7 w-7 items-center justify-center rounded-lg border-2 text-[11px] font-bold transition group-hover:scale-110",
                      s.state === "done" && "border-brand-600 bg-brand-600 text-white dark:border-brand-400 dark:bg-brand-400 dark:text-zinc-950",
                      s.state === "current" && "border-brand-600 bg-white text-brand-700 ring-4 ring-brand-500/20 dark:border-brand-400 dark:bg-zinc-900 dark:text-brand-400",
                      s.state === "skipped" && "border-brand-600 border-dashed bg-white text-stone-400 dark:border-brand-400 dark:bg-zinc-900",
                      s.state === "waiting" && "border-stone-200 bg-white text-stone-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-500",
                    )}
                  >
                    {s.state === "done" ? <Check className="h-3.5 w-3.5" /> : i + 1}
                  </span>
                  <span className={cn("text-[11px] leading-tight", s.id === stage.id ? "font-bold text-slate-900 underline decoration-2 underline-offset-4 dark:text-stone-100" : "font-medium text-stone-500 dark:text-zinc-400")}>
                    {s.label}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="mt-4 space-y-4">
        {records.length === 0 ? (
          <p className="rounded-xl bg-stone-100 p-4 text-sm text-stone-600 dark:bg-zinc-800 dark:text-stone-300">
            {stage.state === "skipped" ? `This job moved on without a ${stage.label === "BOR" ? "BOR" : stage.label.toLowerCase()}.` : `${stage.label} has not started.`}
          </p>
        ) : (
          records.map((r) => <RecordView key={r.recordKey} record={r} currency={deal.currency} />)
        )}
      </div>
    </Card>
  );
}

/** When each step of the job was reached, oldest first. */
function TimelineView({ deal, stages, blocks }: { deal: DealDetail; stages: DealDetail["stages"]; blocks: Block[] }) {
  const moves = blocks.filter((b, i) => {
    const before = blocks.slice(0, i).findLast((x) => x.recordKey === b.recordKey);
    return !before || before.fields?.status !== b.fields?.status;
  });
  const steps = stages.map((s) => ({ ...s, moves: moves.filter((b) => b.stage === s.id) })).filter((s) => s.moves.length > 0);
  return (
    <Card className="p-5 sm:p-6">
      <ol>
        {steps.map((s, i) => (
          <li key={s.id} className="relative pb-5 pl-9 last:pb-0">
            {i < steps.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[11px] top-6 w-0.5 bg-brand-600/35 dark:bg-brand-400/35" />}
            <span aria-hidden="true" className={cn("absolute left-0 top-0 flex h-6 w-6 items-center justify-center rounded-md", s.id === deal.stage ? "border-2 border-brand-600 dark:border-brand-400" : "bg-brand-700 text-white dark:bg-brand-800")}>
              {s.id !== deal.stage && <Check className="h-3.5 w-3.5" />}
            </span>
            <h3 className="text-sm font-bold leading-6 text-slate-900 dark:text-stone-100">{s.label}</h3>
            <ul className="mt-1 space-y-1.5">
              {s.moves.map((b) => (
                <li key={b.hash} className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
                  <span className="text-slate-900 dark:text-stone-100">
                    {fieldText("status", b.fields?.status ?? null, deal.currency)} {b.ref && <span className="font-mono text-xs text-stone-500 dark:text-zinc-400">{b.ref}</span>}
                  </span>
                  <span className="text-xs text-stone-500 dark:text-zinc-400">{b.actor}, {formatWhen(b.at)}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** Everything after the first version of a document, such as Q2 and Q3. */
const revisedParts = (deal: DealDetail) => deal.revisions.filter((r) => !/^(B|ES|Q)1$|\/1$/.test(r.code));

function RevisionsView({ deal }: { deal: DealDetail }) {
  const revised = new Set(revisedParts(deal).map((r) => r.stage));
  const groups = STAGE_LABELS.filter(([id]) => revised.has(id)).map(([id, label]) => ({ id, label, versions: deal.revisions.filter((r) => r.stage === id).reverse() }));
  if (groups.length === 0) return <Card className="p-5 text-sm text-stone-600 dark:text-zinc-400">Nothing in this job was revised yet.</Card>;
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <Card key={g.id} className="p-5 sm:p-6">
          <h3 className="text-base font-bold text-slate-900 dark:text-stone-100">{g.label}</h3>
          <ol className="mt-3 divide-y divide-stone-200/80 dark:divide-zinc-800">
            {g.versions.map((v, i) => {
              const b = deal.blocks.find((x) => x.index === v.index);
              return (
                <li key={v.code} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-3 text-sm">
                  <span className={cn("w-16 shrink-0 font-mono font-bold", i === 0 ? "text-brand-700 dark:text-brand-400" : "text-stone-500 dark:text-zinc-400")}>{v.code}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-slate-900 dark:text-stone-100">{b?.event} {b?.ref && <span className="font-mono text-xs font-medium text-stone-500 dark:text-zinc-400">{b.ref}</span>}</span>
                    {b && b.changed.length > 0 && (
                      <span className="mt-0.5 block break-words text-stone-600 dark:text-zinc-400">{b.changed.filter((k) => k !== "status").map((k) => `${fieldLabel(k)}: ${fieldText(k, b.fields?.[k] ?? null, deal.currency)}`).join(" · ")}</span>
                    )}
                  </span>
                  {b && <span className="text-xs text-stone-500 dark:text-zinc-400">{b.actor}, {formatWhen(b.at)}</span>}
                </li>
              );
            })}
          </ol>
        </Card>
      ))}
    </div>
  );
}

/** Every recorded change, with the linked hashes that show nothing was altered afterwards. */
function HistoryView({ deal, blocks }: { deal: DealDetail; blocks: Block[] }) {
  const [showAll, setShowAll] = useState(!deal.verified);
  const newestFirst = [...blocks].reverse();
  return (
    <Card className="p-5 sm:p-6">
      <p className={cn("flex items-center gap-2 text-sm font-semibold", deal.verified ? "text-emerald-700 dark:text-emerald-300" : "rounded-xl bg-rose-50 p-3 text-rose-700")}>
        {deal.verified ? <ShieldCheck className="h-4 w-4 shrink-0" /> : <ShieldAlert className="h-4 w-4 shrink-0" />}
        {deal.verified ? "Record intact. No recorded change was altered." : `Record broken at change ${(deal.brokenAt ?? 0) + 1}. A recorded step was changed or removed outside the CRM.`}
      </p>
      <div className="mt-3"><HashLine label={`Record hash (${deal.shortHash})`} value={deal.hash} /></div>
      <ol className="mt-4">
        {(showAll ? newestFirst : newestFirst.slice(0, RECENT_BLOCKS)).map((b, i, shown) => (
          <ChainBlock key={b.hash} block={b} currency={deal.currency} broken={deal.brokenAt !== null && b.index >= deal.brokenAt} last={i === shown.length - 1} />
        ))}
      </ol>
      {!showAll && newestFirst.length > RECENT_BLOCKS && (
        <Button variant="secondary" className="mt-2 w-full" onClick={() => setShowAll(true)}>Show all {newestFirst.length} changes</Button>
      )}
    </Card>
  );
}

function RecordView({ record, currency }: { record: Block; currency: string }) {
  const { status, ...fields } = record.fields ?? {};
  const filled = Object.entries(fields).filter(([, v]) => v !== null && v !== "");
  return (
    <section className="rounded-xl border border-stone-200 p-4 dark:border-zinc-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-sm font-bold text-slate-900 dark:text-stone-100">{record.ref}</p>
        <span className="text-sm font-semibold text-brand-700 dark:text-brand-400">{fieldText("status", status ?? null, currency)}</span>
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
        {filled.map(([k, v]) => (
          <div key={k} className={cn("min-w-0", String(v).length > 60 && "sm:col-span-2 xl:col-span-3")}>
            <dt className="text-xs text-stone-500 dark:text-zinc-400">{fieldLabel(k)}</dt>
            <dd className="mt-0.5 whitespace-pre-line break-words text-sm font-medium text-slate-900 dark:text-stone-100">{fieldText(k, v, currency)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ChainBlock({ block, currency, broken, last }: { block: Block; currency: string; broken: boolean; last: boolean }) {
  const [open, setOpen] = useState(false);
  const shown = block.changed.length > 0 ? block.changed : Object.keys(block.fields ?? {}).filter((k) => block.fields?.[k] !== null);
  return (
    <li className="relative pb-3 pl-9">
      {!last && <span aria-hidden="true" className={cn("absolute bottom-0 left-[11px] top-6 w-0.5", broken ? "bg-rose-400" : "bg-brand-600/35 dark:bg-brand-400/35")} />}
      <span
        aria-hidden="true"
        className={cn("absolute left-0 top-3 flex h-6 w-6 items-center justify-center rounded-md text-[10px] font-bold tabular-nums text-white", broken ? "bg-rose-600" : "bg-brand-700 dark:bg-brand-800")}
      >
        {block.index + 1}
      </span>
      <div className={cn("rounded-xl border", broken ? "border-rose-300" : "border-stone-200 dark:border-zinc-800")}>
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left hover:bg-stone-50 dark:hover:bg-zinc-800/50">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-slate-900 dark:text-stone-100">
              {block.event} {block.ref && <span className="font-mono text-xs font-medium text-stone-500 dark:text-zinc-400">{block.ref}</span>}
            </span>
            <span className="mt-0.5 block text-xs text-stone-500 dark:text-zinc-400">{block.actor}, {formatWhen(block.at)}</span>
          </span>
          <HashMark hash={block.hash} className="hidden h-4 w-11 sm:block" />
          <span className="font-mono text-xs font-bold text-brand-700 dark:text-brand-400">{block.shortHash}</span>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-stone-400 transition-transform", open && "rotate-180")} />
        </button>
        {open && (
          <div className="space-y-3 border-t border-stone-200 px-4 py-3 text-sm dark:border-zinc-800">
            <HashLine label="Full hash" value={block.hash} />
            {block.index > 0 ? <HashLine label="Hash of the change before it" value={block.prevHash} /> : <p className="text-xs text-stone-500 dark:text-zinc-400">First change of this job.</p>}
              <div>
                <p className="text-xs text-stone-500 dark:text-zinc-400">{block.changed.length > 0 ? "What changed" : "What was recorded"}</p>
                <ul className="mt-1 space-y-1">
                  {shown.map((k) => (
                    <li key={k} className="break-words">
                      <span className="text-stone-500 dark:text-zinc-400">{fieldLabel(k)}:</span>{" "}
                      <span className="font-medium text-slate-900 dark:text-stone-100">{fieldText(k, block.fields?.[k] ?? null, currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
          </div>
        )}
      </div>
    </li>
  );
}

function HashLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-stone-500 dark:text-zinc-400">{label}</p>
        <p className="break-all font-mono text-xs text-slate-900 dark:text-stone-100">{value}</p>
      </div>
      <CopyButton value={value} label={`Copy ${label.toLowerCase()}`} />
    </div>
  );
}
