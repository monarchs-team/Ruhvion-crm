"use client";

import { Plus, Trash2 } from "lucide-react";
import { SUPPLY_LABELS, type CheckedMaterial, type Supply } from "@/lib/initiation";
import { lastFinish, nextActivityCode, type Activity } from "@/lib/schedule";
import { Button, Input, Select } from "@/components/ui/primitives";

const today = () => new Date().toISOString().slice(0, 10);

export function Checked({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold text-slate-900 dark:text-stone-100">
      <input type="checkbox" required className="h-5 w-5 accent-brand-600" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

/** The materials of the BOR, each with where it comes from. */
export function MaterialCheck({ materials, onChange }: { materials: CheckedMaterial[]; onChange: (materials: CheckedMaterial[]) => void }) {
  if (materials.length === 0) return <p className="text-sm text-stone-600 dark:text-zinc-400">The BOR has no material list. Write what is needed below.</p>;
  return (
    <>
      {materials.some((m) => !m.supply) && <Button type="button" size="sm" variant="secondary" onClick={() => onChange(materials.map((m) => ({ ...m, supply: m.supply || "STOCK" })))}>Mark the rest as in stock</Button>}
      <ul className="divide-y divide-stone-200/80 dark:divide-zinc-800">
        {materials.map((m, i) => (
          <li key={`${m.name}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0 flex-1 text-sm text-slate-900 dark:text-stone-100">{m.name} <span className="whitespace-nowrap text-stone-600 dark:text-zinc-400">{m.qty} {m.unit}</span></span>
            <Select required aria-label={`Where ${m.name} comes from`} className="w-40" value={m.supply} onChange={(e) => onChange(materials.map((x, n) => (n === i ? { ...x, supply: e.target.value as Supply } : x)))}>
              <option value="">Choose</option>
              {Object.entries(SUPPLY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The first schedule of the work, line by line. */
export function PlanRows({ activities, onChange }: { activities: Activity[]; onChange: (activities: Activity[]) => void }) {
  const change = (code: string, patch: Partial<Activity>) => onChange(activities.map((a) => (a.code === code ? { ...a, ...patch } : a)));
  const add = () => {
    const from = lastFinish(activities) || today();
    onChange([...activities, { code: nextActivityCode(activities), phase: "", name: "", startDate: from, finishDate: from }]);
  };
  return (
    <>
      <ul className="space-y-3">
        {activities.map((a, i) => (
          <li key={a.code} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.5rem] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_9.5rem_9.5rem_2.5rem]">
            <Input required minLength={2} className="col-span-3 sm:col-span-1" aria-label={`Work ${i + 1}`} placeholder="Work, for example cutting and welding" value={a.name} onChange={(e) => change(a.code, { name: e.target.value })} />
            <Input required type="date" aria-label={`Start of work ${i + 1}`} value={a.startDate} onChange={(e) => change(a.code, { startDate: e.target.value, ...(a.finishDate < e.target.value ? { finishDate: e.target.value } : {}) })} />
            <Input required type="date" aria-label={`Finish of work ${i + 1}`} min={a.startDate} value={a.finishDate} onChange={(e) => change(a.code, { finishDate: e.target.value })} />
            <Button type="button" size="sm" variant="ghost" aria-label={`Remove work ${i + 1}`} disabled={activities.length === 1} onClick={() => onChange(activities.filter((x) => x.code !== a.code))}><Trash2 className="h-3.5 w-3.5" /></Button>
          </li>
        ))}
      </ul>
      <Button type="button" size="sm" variant="secondary" onClick={add}><Plus className="h-3.5 w-3.5" /> Add work</Button>
    </>
  );
}
