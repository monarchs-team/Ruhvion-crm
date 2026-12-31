"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import { DocumentButtons } from "@/components/app/DocumentButtons";
import { inboxChanged } from "@/lib/useInbox";
import {
  budgetLeft, CATEGORY_LABELS, COST_CATEGORIES, stageAmounts, stagesProblem, STAGE_LABELS, sumCategories, TRIGGER_LABELS,
  type CostCategory, type ProjectCosts, type StageInput, type StageState, type StageTrigger,
} from "@/lib/projectMoney";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, Select, TableRecordsSkeleton, Textarea } from "@/components/ui/primitives";
import { FormDraft } from "@/components/app/FormDraft";
import { JobCode } from "@/components/app/JobCode";

type Api = (url: string, init?: RequestInit) => Promise<any>;
type Send = (body: Record<string, unknown>, message: string) => Promise<void>;

interface Stage extends StageInput { id: string; state: StageState; amount: number; invoice: { invoiceNo: string; dueDate: string | null; grandTotal: number; paidAmount: number } | null }
interface BudgetRequest { id: string; category: CostCategory; amount: number; reason: string; status: "PENDING" | "APPROVED" | "REJECTED"; requestedByName: string; decidedByName: string | null; answer: string | null }
interface MoneyProject {
  id: string; projectCode: string; name: string; clientName: string; status: string; progressPct: number; quoteNo: string | null; paymentTerms: string | null;
  contract: number; invoiced: number; invoicedWithVat: number; collected: number; outstanding: number; unpaidCosts: number;
  costs: ProjectCosts;
  stages: Stage[];
  suggestedStages: StageInput[];
  activities: { code: string; name: string; isInvoiceMilestone: boolean }[];
  budgetRequests: BudgetRequest[];
}
interface MoneyData { currency: string; canEdit: boolean; canApproveBudget: boolean; needsReason: boolean; projects: MoneyProject[] }

const URL = "/api/v1/finance/projects";
const muted = "text-xs text-stone-500 dark:text-zinc-400";
const strong = "font-semibold text-slate-900 dark:text-stone-100";
const good = "text-emerald-700 dark:text-emerald-400";
const bad = "text-rose-700 dark:text-rose-300";
const money = (n: number) => formatMoney(n, "");

/** Billing stages or budget and profit, project by project. */
export function ProjectMoney({ view, apiFetch, openId, onOpen, onChanged }: { view: "billing" | "pnl"; apiFetch: Api; openId: string | null; onOpen: (id: string | null) => void; onChanged: (message: string) => void }) {
  const [data, setData] = useState<MoneyData | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await apiFetch(URL));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The project amounts could not be loaded");
    }
  }, [apiFetch]);

  useEffect(() => {
    load();
  }, [load]);

  if (error) return <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>;
  if (!data) return <TableRecordsSkeleton rows={4} columns={5} />;
  if (data.projects.length === 0) return <EmptyState title="No projects yet" description="A project appears here when it is created from a client PO." />;

  const send: Send = async (body, message) => {
    await apiFetch(URL, { method: "PATCH", body: JSON.stringify(body) });
    await load();
    inboxChanged();
    onChanged(message);
  };
  const selected = data.projects.find((p) => p.id === openId);

  return (
    <>
      <Card className="divide-y divide-stone-200/80 dark:divide-zinc-800">
        {data.projects.map((p) => (
          <button key={p.id} type="button" onClick={() => onOpen(p.id)} className="flex w-full flex-col gap-2 p-4 text-left hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:bg-zinc-800/50 sm:flex-row sm:items-center sm:justify-between">
            <span className="min-w-0">
              <span className={cn("block text-sm", strong)}>{p.name}</span>
              <span className={cn("block", muted)}><span className="font-mono">{p.projectCode}</span> · {p.clientName}</span>
              <JobCode id={p.id} plain className="mt-0.5 max-w-none" />
            </span>
            {view === "billing" ? <BillingSummary project={p} /> : <ProfitSummary project={p} />}
          </button>
        ))}
      </Card>
      <p className={muted}>Amounts in {data.currency}, without VAT unless it says so.</p>

      <Modal open={Boolean(selected)} onClose={() => onOpen(null)} title={selected ? `${selected.projectCode}: ${selected.name}` : ""} maxWidth="max-w-3xl">
        {selected && (view === "billing" ? <Billing key={selected.id} project={selected} canEdit={data.canEdit} send={send} /> : <Profit key={selected.id} project={selected} data={data} send={send} />)}
      </Modal>
    </>
  );
}

const STAGE_BADGES: Record<StageState, string> = { WAITING: "DRAFT", DUE: "PENDING", INVOICED: "IN_PROGRESS", PAID: "PAID" };

function BillingSummary({ project: p }: { project: MoneyProject }) {
  if (p.stages.length === 0) return <span className="shrink-0"><Badge status="PENDING" label="Set the stages" /></span>;
  const due = p.stages.filter((s) => s.state === "DUE");
  const next = due[0] ?? p.stages.find((s) => s.state === "INVOICED") ?? p.stages.find((s) => s.state === "WAITING");
  return (
    <span className="flex shrink-0 items-center gap-3 text-sm">
      {next ? <><span className="text-slate-700 dark:text-stone-300">{next.label}, {money(next.amount)}</span><Badge status={STAGE_BADGES[next.state]} label={STAGE_LABELS[next.state]} /></> : <Badge status="PAID" label="All paid" />}
    </span>
  );
}

function Billing({ project: p, canEdit, send }: { project: MoneyProject; canEdit: boolean; send: Send }) {
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useAction();
  if (canEdit && (editing || p.stages.length === 0)) return <StagesForm project={p} send={send} onDone={() => setEditing(false)} onCancel={p.stages.length ? () => setEditing(false) : undefined} />;

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-700 dark:text-stone-300">Contract {money(p.contract)}{p.quoteNo ? ` (${p.quoteNo})` : ""}. Invoiced {money(p.invoicedWithVat)} with VAT, received {money(p.collected)}, still open {money(p.outstanding)}.</p>
      {p.stages.length === 0 && <p className="text-sm text-stone-600 dark:text-zinc-400">The Accountant sets the billing stages.</p>}
      <ul className="divide-y divide-stone-200/80 dark:divide-zinc-800">
        {p.stages.map((s) => (
          <li key={s.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className={cn("text-sm", strong)}>{s.label}: {s.percent}%, {money(s.amount)}</p>
              <p className={muted}>
                {s.invoice
                  ? `${s.invoice.invoiceNo}, received ${money(s.invoice.paidAmount)} of ${money(s.invoice.grandTotal)} with VAT${s.state === "INVOICED" && s.invoice.dueDate ? `, due ${formatDate(s.invoice.dueDate)}` : ""}`
                  : s.trigger === "ACTIVITY" ? `When "${p.activities.find((a) => a.code === s.activityCode)?.name ?? s.activityCode}" is finished` : TRIGGER_LABELS[s.trigger]}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {s.state === "DUE" && canEdit ? <Button size="sm" disabled={busy} onClick={() => run(() => send({ action: "create_invoice", projectId: p.id, stageId: s.id }, `The invoice for "${s.label}" was created.`))}>Create invoice</Button> : <Badge status={STAGE_BADGES[s.state]} label={STAGE_LABELS[s.state]} />}
            </div>
          </li>
        ))}
      </ul>
      <ErrorNote text={error} />
      {canEdit && p.stages.length > 0 && <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>Change the stages</Button>}
    </div>
  );
}

type StageRow = StageInput & { id?: string; locked: boolean; key: number };

function StagesForm({ project: p, send, onDone, onCancel }: { project: MoneyProject; send: Send; onDone: () => void; onCancel?: () => void }) {
  const [rows, setRows] = useState<StageRow[]>(() => {
    const start: (StageInput & { id?: string; state?: StageState })[] = p.stages.length ? p.stages : p.suggestedStages.length ? p.suggestedStages : [{ label: "Advance", percent: 50, trigger: "BEFORE_START" }, { label: "Closure", percent: 50, trigger: "COMPLETION" }];
    const milestones = p.activities.filter((a) => a.isInvoiceMilestone);
    let used = 0;
    return start.map((s, key) => ({
      id: s.id, key, label: s.label, percent: s.percent, trigger: s.trigger, locked: s.state === "INVOICED" || s.state === "PAID",
      activityCode: s.activityCode ?? (s.trigger === "ACTIVITY" ? milestones[used++]?.code ?? null : null),
    }));
  });
  const { busy, error, setError, run } = useAction();
  const change = (key: number, patch: Partial<StageRow>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const total = Math.round(rows.reduce((sum, r) => sum + (Number(r.percent) || 0), 0) * 100) / 100;
  const amounts = stageAmounts(p.contract, rows.map((r) => Number(r.percent) || 0));

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const stages = rows.map(({ id, label, percent, trigger, activityCode }) => ({ id, label, percent: Number(percent) || 0, trigger, activityCode }));
        const problem = stagesProblem(stages);
        if (problem) return setError(problem);
        if (await run(() => send({ action: "save_stages", projectId: p.id, stages }, `The billing stages of ${p.projectCode} were saved.`))) onDone();
      }}
    >
      {p.paymentTerms && <p className="whitespace-pre-wrap rounded-xl bg-stone-100 p-3 text-sm text-slate-800 dark:bg-zinc-800 dark:text-stone-200"><span className="font-bold">Payment terms in {p.quoteNo}:</span> {p.paymentTerms}</p>}
      <ul className="space-y-3">
        {rows.map((r, i) => (
          <li key={r.key} className="grid grid-cols-[1fr_5.5rem] gap-3 rounded-2xl border border-stone-200 p-3 dark:border-zinc-700 sm:grid-cols-[1fr_5.5rem_1fr_2.5rem] sm:items-end">
            <Field label="Stage"><Input required disabled={r.locked} value={r.label} onChange={(e) => change(r.key, { label: e.target.value })} /></Field>
            <Field label="Percent"><Input type="number" inputMode="decimal" min={0} max={100} step="0.01" required disabled={r.locked} value={r.percent || ""} onChange={(e) => change(r.key, { percent: Number(e.target.value) })} /></Field>
            <Field label="Invoice">
              <Select disabled={r.locked} value={r.trigger} onChange={(e) => change(r.key, { trigger: e.target.value as StageTrigger })}>
                {(Object.keys(TRIGGER_LABELS) as StageTrigger[]).map((t) => <option key={t} value={t}>{TRIGGER_LABELS[t]}</option>)}
              </Select>
            </Field>
            {r.locked ? <span /> : <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${r.label || `stage ${i + 1}`}`} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}><Trash2 className="h-4 w-4" /></Button>}
            {r.trigger === "ACTIVITY" && (
              <div className="col-span-full">
                {p.activities.length === 0
                  ? <p className={muted}>This project has no accepted schedule yet. Choose another moment for now, and change it when the schedule is ready.</p>
                  : <Select aria-label={`Activity for ${r.label}`} disabled={r.locked} value={r.activityCode ?? ""} onChange={(e) => change(r.key, { activityCode: e.target.value || null })}><option value="">Choose the activity</option>{p.activities.map((a) => <option key={a.code} value={a.code}>{a.name}{a.isInvoiceMilestone ? " (invoice milestone)" : ""}</option>)}</Select>}
              </div>
            )}
            <p className={cn("col-span-full", muted)}>{r.locked ? "Already invoiced. " : ""}{money(amounts[i])}{r.trigger === "BEFORE_START" ? ". Work can't start before this is paid." : ""}</p>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" size="sm" variant="secondary" onClick={() => setRows([...rows, { key: Math.max(-1, ...rows.map((r) => r.key)) + 1, label: "", percent: Math.max(0, Math.round((100 - total) * 100) / 100), trigger: "ACTIVITY", activityCode: null, locked: false }])}><Plus className="h-4 w-4" /> Add a stage</Button>
        <p className={cn("text-sm font-bold", total === 100 ? good : bad)}>Total {total}%</p>
      </div>
      <ErrorNote text={error} />
      <FormDraft id={`billing-stages-${p.id}`} value={rows} onChange={setRows} />
      <div className="flex justify-end gap-2">
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save stages"}</Button>
      </div>
    </form>
  );
}

/** Planned and actual results. The plan is the estimation, without extra budget: more budget is less profit. */
function result(p: MoneyProject) {
  const actual = sumCategories(p.costs.actual);
  const planned = p.costs.planned ? sumCategories(p.costs.planned) : p.costs.total || null;
  return { actual, planned, plannedProfit: planned === null ? null : p.contract - planned, profit: p.contract - actual };
}

function ProfitSummary({ project: p }: { project: MoneyProject }) {
  const r = result(p);
  const final = p.status === "COMPLETED";
  return (
    <span className="shrink-0 text-sm sm:text-right">
      <span className={cn("block font-bold tabular-nums", r.profit >= 0 ? good : bad)}>{money(r.profit)}</span>
      <span className={cn("block", muted)}>{final ? "final result" : "contract minus costs so far"}</span>
    </span>
  );
}

function Profit({ project: p, data, send }: { project: MoneyProject; data: MoneyData; send: Send }) {
  const r = result(p);
  const planned = p.costs.planned;
  const pending = p.budgetRequests.filter((x) => x.status === "PENDING");
  const answered = p.budgetRequests.filter((x) => x.status !== "PENDING");
  return (
    <div className="space-y-6">
      <DocumentButtons type="project-profit" id={p.id} number={p.projectCode} label="Print" />
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
        {([["Contract", p.contract], ["Invoiced", p.invoiced], ["Received, with VAT", p.collected], ["Client still owes, with VAT", p.outstanding]] as const).map(([label, value]) => (
          <div key={label}><dt className={muted}>{label}</dt><dd className={cn("tabular-nums", strong)}>{money(value)}</dd></div>
        ))}
      </dl>

      <div className="overflow-x-auto">
        <table className="w-full text-right text-sm tabular-nums">
          <thead><tr className={cn("border-b border-stone-200 dark:border-zinc-700", muted)}><th className="py-2 text-left font-semibold">Cost</th><th className="py-2 pl-3 font-semibold">Estimated</th><th className="py-2 pl-3 font-semibold">Extra approved</th><th className="py-2 pl-3 font-semibold">Actual</th><th className="py-2 pl-3 font-semibold">Left</th></tr></thead>
          <tbody className="divide-y divide-stone-200/80 dark:divide-zinc-800">
            {COST_CATEGORIES.map((c) => {
              const left = planned ? budgetLeft(p.costs, c) : null;
              return (
                <tr key={c}>
                  <th scope="row" className={cn("py-2.5 text-left", strong)}>{CATEGORY_LABELS[c]}</th>
                  <td className="py-2.5 pl-3">{planned ? money(planned[c]) : "–"}</td>
                  <td className="py-2.5 pl-3">{p.costs.extra[c] ? money(p.costs.extra[c]) : "–"}</td>
                  <td className="py-2.5 pl-3">{money(p.costs.actual[c])}</td>
                  <td className={cn("py-2.5 pl-3 font-semibold", left !== null && left < 0 && bad)}>{left === null ? "–" : money(left)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className={cn("border-t border-stone-300 dark:border-zinc-600", strong)}><th scope="row" className="py-2.5 text-left">Total</th><td className="py-2.5 pl-3">{r.planned === null ? "–" : money(r.planned)}</td><td className="py-2.5 pl-3">{money(sumCategories(p.costs.extra))}</td><td className="py-2.5 pl-3">{money(r.actual)}</td><td className="py-2.5 pl-3">{r.planned === null ? "–" : money(r.planned + sumCategories(p.costs.extra) - r.actual)}</td></tr>
          </tfoot>
        </table>
      </div>
      {!planned && <p className={muted}>This project has no estimation, so its costs can&apos;t be compared by category.</p>}

      <div className="grid gap-3 rounded-2xl bg-stone-100 p-4 dark:bg-zinc-800/60 sm:grid-cols-2">
        <div><p className={muted}>Planned profit</p><p className={cn("text-lg tabular-nums", strong)}>{r.plannedProfit === null ? "–" : money(r.plannedProfit)}</p></div>
        <div><p className={muted}>{p.status === "COMPLETED" ? "Actual profit" : "Profit if no more costs come"}</p><p className={cn("text-lg font-bold tabular-nums", r.profit >= 0 ? good : bad)}>{money(r.profit)}</p></div>
      </div>
      {p.unpaidCosts > 0 && <p className="text-sm text-slate-700 dark:text-stone-300">{money(p.unpaidCosts)} of the costs, with VAT, is entered but not paid yet.</p>}

      {pending.map((x) => <Request key={x.id} project={p} request={x} data={data} send={send} />)}
      {data.canEdit && planned && <AskForm project={p} send={send} />}
      {answered.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-brand-700 hover:underline dark:text-emerald-400">Earlier budget requests</summary>
          <ul className="mt-2 divide-y divide-stone-200/80 text-sm dark:divide-zinc-800">
            {answered.map((x) => <li key={x.id} className="py-2"><span className={strong}>{CATEGORY_LABELS[x.category]}, {money(x.amount)}: {x.status === "APPROVED" ? "approved" : "refused"} by {x.decidedByName}</span><span className={cn("block", muted)}>{x.reason}{x.answer ? `. Answer: ${x.answer}` : ""}</span></li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

function Request({ project: p, request: x, data, send }: { project: MoneyProject; request: BudgetRequest; data: MoneyData; send: Send }) {
  const [comments, setComments] = useState("");
  const { busy, error, setError, run } = useAction();
  const decide = (decision: "APPROVE" | "REJECT") => {
    if ((decision === "REJECT" || data.needsReason) && comments.trim().length < 3) return setError("Write a reason");
    run(() => send({ action: "decide_budget", projectId: p.id, requestId: x.id, decision, comments: comments.trim() }, decision === "APPROVE" ? "The extra budget is approved." : "The extra budget is refused."));
  };
  return (
    <section data-draft-scope className="space-y-3 rounded-2xl border border-stone-200 p-4 dark:border-zinc-700">
      <p className="text-sm"><span className={strong}>{x.requestedByName} asks for {money(x.amount)} more for {CATEGORY_LABELS[x.category].toLowerCase()}.</span> {x.reason}</p>
      {data.canApproveBudget ? (
        <>
          <Field label={data.needsReason ? "Reason" : "Reason (needed to refuse)"}><Textarea rows={2} value={comments} onChange={(e) => setComments(e.target.value)} /></Field>
          <ErrorNote text={error} />
          <FormDraft id={`budget-decision-${x.id}`} value={comments} onChange={setComments} />
          <div className="flex justify-end gap-2"><Button data-draft-send variant="secondary" disabled={busy} onClick={() => decide("REJECT")}>Refuse</Button><Button data-draft-send disabled={busy} onClick={() => decide("APPROVE")}>Approve</Button></div>
        </>
      ) : <p className={muted}>Waiting for the Manager</p>}
    </section>
  );
}

function AskForm({ project: p, send }: { project: MoneyProject; send: Send }) {
  const [form, setForm] = useState<{ category: CostCategory; amount: string; reason: string } | null>(null);
  const { busy, error, run } = useAction();
  if (!form) return <Button size="sm" variant="secondary" onClick={() => setForm({ category: "PURCHASE", amount: "", reason: "" })}>Ask for more budget</Button>;
  return (
    <form className="space-y-3 rounded-2xl border border-stone-200 p-4 dark:border-zinc-700" onSubmit={async (e) => { e.preventDefault(); if (await run(() => send({ action: "ask_budget", projectId: p.id, ...form }, "The Manager was asked for more budget."))) setForm(null); }}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Category"><Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as CostCategory })}>{COST_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}</Select></Field>
        <Field label="Amount" required><Input type="number" inputMode="decimal" min={0.01} step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
      </div>
      <Field label="Why is it needed?" required><Textarea rows={2} required minLength={3} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
      <ErrorNote text={error} />
      <FormDraft id={`ask-budget-${p.id}`} value={form} onChange={setForm} />
      <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button type="submit" disabled={busy}>Ask for more budget</Button></div>
    </form>
  );
}

const ErrorNote = ({ text }: { text: string }) => (text ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{text}</p> : null);

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}
