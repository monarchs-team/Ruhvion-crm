"use client";

import { useState } from "react";
import { Button, Field, Input, Textarea } from "@/components/ui/primitives";
import { FormDraft } from "@/components/app/FormDraft";
import { dateSteps, dateWaitsFor, type DateSide } from "@/lib/visitDate";
import { formatDate } from "@/lib/utils";

const ACTIONS = { PLANNED: "planned", ACCEPTED: "accepted", ASKED: "asked for" };

/** The agreed or proposed date of a visit, with the buttons to accept it or ask for another one. */
export function VisitDate({ id, visit, person, side, onAnswer }: {
  id: string;
  visit: { scheduledAt: string; dateStatus: string | null; dateWith: string | null; dateLog?: unknown };
  /** Who goes to the site. */
  person: string;
  /** The side of the person who is looking, or null when they only look. */
  side: DateSide | null;
  onAnswer: (answer: { accept: boolean; date?: string; reason?: string }) => Promise<unknown>;
}) {
  const [form, setForm] = useState<{ date: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const waitsFor = dateWaitsFor(visit);
  const steps = dateSteps(visit);
  const state = !waitsFor ? (visit.dateStatus ? `Date agreed with ${person}` : "") : waitsFor === "VISITOR" ? `Waiting for ${person} to accept` : `${person} asked for this date. The office answers.`;

  async function answer(values: { accept: boolean; date?: string; reason?: string }) {
    setBusy(true);
    try {
      if (await onAnswer(values)) setForm(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 text-xs">
      <p>
        <span className="font-semibold text-slate-900 dark:text-stone-100">{formatDate(visit.scheduledAt)}</span>
        {state && <span className={waitsFor ? "ml-2 text-amber-800 dark:text-amber-300" : "ml-2 text-emerald-700 dark:text-emerald-400"}>{state}</span>}
      </p>
      {side && !form && (
        <div className="flex flex-wrap gap-2">
          {waitsFor && (side === "OFFICE" || waitsFor === "VISITOR") && (
            <Button size="sm" disabled={busy} onClick={() => answer({ accept: true })}>{side === "OFFICE" && waitsFor === "VISITOR" ? `Accept for ${person}` : "Accept date"}</Button>
          )}
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => setForm({ date: "", reason: "" })}>Ask for another date</Button>
        </div>
      )}
      {form && (
        <form className="space-y-2 rounded-xl border border-stone-200 p-3 dark:border-zinc-700" onSubmit={(e) => { e.preventDefault(); answer({ accept: false, ...form }); }}>
          <Field label="Date you want" required><Input type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
          <Field label="Why" required><Textarea required minLength={3} rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <FormDraft id={`visit-date-${id}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setForm(null)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={busy}>Send</Button>
          </div>
        </form>
      )}
      {steps.length > 1 && (
        <details>
          <summary className="cursor-pointer text-stone-500 dark:text-zinc-400">Date history ({steps.length})</summary>
          <ul className="mt-1 space-y-1 text-stone-600 dark:text-zinc-400">
            {steps.map((s, i) => <li key={i}>{s.by} {ACTIONS[s.action]} {formatDate(s.date)}{s.reason ? `: ${s.reason}` : ""}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
