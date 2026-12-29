"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Copy, Lock, Search, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { useTenantApi } from "@/lib/useTenantApi";
import { cn, formatMoney } from "@/lib/utils";
import { Button, Card, Modal, Skeleton } from "@/components/ui/primitives";

type Outcome = "ACTIVE" | "WON" | "CLOSED";
type FieldValue = string | number | boolean | null;

interface DealSummary {
  id: string;
  shortHash: string;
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

export function PortfolioExplorer({ companySlug, openHash }: { companySlug: string; openHash: string | null }) {
  const { apiFetch } = useTenantApi(companySlug);
  const [query, setQuery] = useState(openHash ?? "");
  const [stage, setStage] = useState<string | null>(null);
  const [deals, setDeals] = useState<DealSummary[] | null>(null);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [indexing, setIndexing] = useState(0);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<DealDetail | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const listRequest = useRef(0);
  const detailRequest = useRef(0);
  const autoOpen = useRef(openHash);

  const openDeal = useCallback(
    async (id: string) => {
      const request = ++detailRequest.current;
      setSelectedId(id);
      setDetail(null);
      try {
        const json: DealDetail = await apiFetch(`/api/v1/portfolio?id=${encodeURIComponent(id)}`);
        if (request !== detailRequest.current) return;
        setDetail(json);
        window.history.replaceState(null, "", `#portfolio/${json.shortHash.slice(1)}`);
      } catch (e) {
        if (request !== detailRequest.current) return;
        setSelectedId(null);
        setError(e instanceof Error ? e.message : "This portfolio could not be opened");
      }
    },
    [apiFetch],
  );

  const closeDeal = useCallback(() => {
    detailRequest.current++;
    setSelectedId(null);
    setDetail(null);
    // A link to one deal fills the search with its hash; closing it brings every deal back.
    setQuery((q) => (q === openHash ? "" : q));
    window.history.replaceState(null, "", "#portfolio");
  }, [openHash]);

  // While the pop-up is open the page behind stays still, and closing returns to the card that opened it.
  const popupRef = useRef<HTMLDivElement>(null);
  const popupOpen = selectedId !== null;
  useEffect(() => {
    if (!popupOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    popupRef.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      opener?.focus();
    };
  }, [popupOpen]);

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
          if (json.deals.length === 1) openDeal(json.deals[0].id);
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
          Find any deal
        </label>
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-stone-400" />
          <input
            id="portfolio-search"
            type="text"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Hash, client, phone, or a lead, quotation, PO or project number"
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
        <p role="status" className="text-sm text-stone-600 dark:text-zinc-400">Building hash chains for existing deals. {indexing} left.</p>
      )}

      {deals?.length === 0 && indexing === 0 ? (
        <Card className="p-6 text-sm text-stone-600 dark:text-zinc-400">
          {query || stage ? "No deal matches. Try part of the client name, or clear the stage filter." : "No deals yet. The first lead or enquiry you add starts a hash chain here."}
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {deals === null && !error && Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-56" />)}
          {deals?.map((d) => <DealCard key={d.id} deal={d} onOpen={() => openDeal(d.id)} />)}
        </div>
      )}
      {deals && deals.length < total && (
        <Button variant="secondary" className="w-full" onClick={() => loadList(deals.length)}>Show more ({total - deals.length} left)</Button>
      )}

      <Modal
        open={popupOpen}
        onClose={closeDeal}
        title={detail?.companyName ?? deals?.find((d) => d.id === selectedId)?.companyName ?? "Portfolio"}
        maxWidth="max-w-5xl"
      >
        <div ref={popupRef} tabIndex={-1} className="focus:outline-none">
          {detail ? <DealView key={detail.id} deal={detail} /> : <Skeleton className="h-96" />}
        </div>
      </Modal>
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
      <span className="flex w-full items-center justify-between gap-3">
        <span className="font-mono text-lg font-bold tracking-tight text-brand-700 dark:text-brand-400">{deal.shortHash}</span>
        <HashMark hash={deal.hash} className="h-6 w-16" />
      </span>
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
          <span>{deal.blockCount} {deal.blockCount === 1 ? "block" : "blocks"}</span>
          <span className="truncate">{formatWhen(deal.lastChangeAt)}</span>
        </span>
      </span>
    </button>
  );
}

function DealView({ deal }: { deal: DealDetail }) {
  const [stageId, setStageId] = useState(deal.stage);
  const [showAll, setShowAll] = useState(!deal.verified);
  const newestFirst = [...deal.blocks].reverse();
  const stage = deal.stages.find((s) => s.id === stageId) ?? deal.stages[0];

  /** The newest block of each record is that record's present state. */
  const records = useMemo(() => {
    const latest = new Map<string, Block>();
    for (const b of deal.blocks) latest.set(b.recordKey, b);
    return [...latest.values()].filter((b) => b.stage === stage.id);
  }, [deal.blocks, stage.id]);

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              {deal.title && <p className="max-w-prose text-sm text-stone-600 dark:text-zinc-400">{deal.title}</p>}
              {(deal.contactName || deal.contactPhone) && (
                <p className="mt-1 text-sm text-stone-600 dark:text-zinc-400">{[deal.contactName, deal.contactPhone].filter(Boolean).join(", ")}</p>
              )}
            </div>
            <OutcomePill outcome={deal.outcome} text={`${stageLabel(deal.stage)}: ${deal.statusText}`} />
          </div>
        </div>

        {/* Identity: short hash to read out, full hash to prove */}
        <div className="grid gap-x-6 gap-y-3 bg-brand-950 p-5 text-white sm:grid-cols-[auto_1fr] sm:items-center sm:px-6">
          <div className="flex items-center gap-3">
            <HashMark hash={deal.hash} className="h-10 w-[104px] text-brand-400" />
            <div>
              <p className="text-xs text-emerald-100/75">Short hash</p>
              <p className="font-mono text-2xl font-bold tracking-tight">{deal.shortHash}</p>
            </div>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <p className="text-xs text-emerald-100/75">Full hash</p>
              <CopyButton value={deal.hash} label="Copy full hash" />
            </div>
            <p className="break-all font-mono text-xs leading-relaxed text-emerald-50">{deal.hash}</p>
          </div>
        </div>
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-2 gap-y-1 px-5 py-3 text-sm font-semibold sm:px-6",
            deal.verified ? "text-emerald-700 dark:text-emerald-300" : "bg-rose-50 text-rose-700",
          )}
        >
          {deal.verified ? <ShieldCheck className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
          {deal.verified
            ? `Chain intact. ${deal.blocks.length} ${deal.blocks.length === 1 ? "block" : "blocks"}, latest ${deal.headShortHash}.`
            : `Chain broken at block ${(deal.brokenAt ?? 0) + 1}. A recorded step was changed or removed outside the CRM.`}
        </div>
      </Card>

      <Card className="p-5 sm:p-6">
        <h3 className="text-base font-bold text-slate-900 dark:text-stone-100">Full status</h3>
        <div className="-mx-1 mt-4 overflow-x-auto px-1 pb-2">
          <ol className="flex min-w-[820px]">
            {deal.stages.map((s, i) => {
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
          {stage.restricted ? (
            <p className="flex items-center gap-2 rounded-xl bg-stone-100 p-4 text-sm text-stone-600 dark:bg-zinc-800 dark:text-stone-300">
              <Lock className="h-4 w-4 shrink-0" /> Your role cannot open {stage.label.toLowerCase()} details.
            </p>
          ) : records.length === 0 ? (
            <p className="rounded-xl bg-stone-100 p-4 text-sm text-stone-600 dark:bg-zinc-800 dark:text-stone-300">
              {stage.state === "skipped" ? `This deal moved on without a ${stage.label === "BOR" ? "BOR" : stage.label.toLowerCase()}.` : `${stage.label} has not started.`}
            </p>
          ) : (
            records.map((r) => <RecordView key={r.recordKey} record={r} currency={deal.currency} />)
          )}
        </div>
      </Card>

      <Card className="p-5 sm:p-6">
        <h3 className="text-base font-bold text-slate-900 dark:text-stone-100">Hash chain</h3>
        <p className="mt-1 text-sm text-stone-600 dark:text-zinc-400">Newest first. Each block carries the hash of the one below it.</p>
        <ol className="mt-4">
          {(showAll ? newestFirst : newestFirst.slice(0, RECENT_BLOCKS)).map((b) => (
            <ChainBlock key={b.hash} block={b} currency={deal.currency} broken={deal.brokenAt !== null && b.index >= deal.brokenAt} last={b.index === 0} />
          ))}
        </ol>
        {!showAll && newestFirst.length > RECENT_BLOCKS && (
          <Button variant="secondary" className="mt-2 w-full" onClick={() => setShowAll(true)}>Show all {newestFirst.length} blocks</Button>
        )}
      </Card>
    </div>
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
            {block.index > 0 ? <HashLine label="Previous block" value={block.prevHash} /> : <p className="text-xs text-stone-500 dark:text-zinc-400">First block of this deal.</p>}
            {block.restricted ? (
              <p className="flex items-center gap-2 text-stone-600 dark:text-stone-300"><Lock className="h-4 w-4" /> Your role cannot open this step.</p>
            ) : (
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
            )}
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
