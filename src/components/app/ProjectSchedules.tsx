"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, FileText, Plus, Trash2 } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import { DocumentButtons } from "@/components/app/DocumentButtons";
import { inboxChanged } from "@/lib/useInbox";
import {
  durationDays, lastFinish, moveFinish, moveLaterWork, nextActivityCode, isDay, SCHEDULE_STATUS_LABELS, SETUP_LABELS, SETUP_STEPS, setupStep, scheduleProblem,
  type Activity, type ScheduleStatus, type SetupStep,
} from "@/lib/schedule";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, Select, TableRecordsSkeleton, Textarea } from "@/components/ui/primitives";
import { FormDraft } from "@/components/app/FormDraft";
import { JobCode } from "@/components/app/JobCode";

type Api = (url: string, init?: RequestInit) => Promise<any>;

interface Schedule {
  id: string;
  version: number;
  status: ScheduleStatus;
  reason: string | null;
  documentName: string | null;
  documentUrl: string | null;
  preparedByName: string;
  isMine: boolean;
  activities: Activity[];
  decisions: { id: string; by: string; decision: string; note: string | null; at: string }[];
}

interface ScheduledProject {
  id: string;
  projectCode: string;
  name: string;
  clientName: string;
  status: string;
  dueDate: string | null;
  projectEngineer: string | null;
  readinessConfirmedAt: string | null;
  readinessConfirmedBy: string | null;
  can: { lead: boolean; prepare: boolean; approve: boolean; accept: boolean };
  schedules: Schedule[];
}

const URL = "/api/v1/projects/setup";
const stepsDone: Record<SetupStep, number> = { READINESS: 0, SCHEDULE: 1, REVIEW: 2, APPROVAL: 2, ACCEPTANCE: 3, READY: 4 };
const EDITABLE: ScheduleStatus[] = ["DRAFT", "SENT_BACK"];
const linkClass = "inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline dark:text-emerald-400";

const inUse = (p: ScheduledProject) => p.schedules.find((s) => s.status === "ACTIVE");
const unfinished = (p: ScheduledProject) => p.schedules.find((s) => s.status !== "ACTIVE" && s.status !== "SUPERSEDED");

/** What this person can do next on a project, or null when it waits for somebody else. */
function nextAction(p: ScheduledProject): string | null {
  const open = unfinished(p);
  if (open) {
    if (open.status === "PENDING_REVIEW") return p.can.prepare ? `Review S${open.version}` : null;
    if (open.status === "PENDING_APPROVAL") return p.can.approve ? `Decide on S${open.version}` : null;
    if (open.status === "APPROVED") return p.can.accept ? `Accept S${open.version}` : null;
    return p.can.prepare || open.isMine ? `Continue S${open.version}` : null;
  }
  if (inUse(p) || !(p.can.prepare || p.can.lead)) return null;
  return p.readinessConfirmedAt ? "Prepare the schedule" : "Check readiness";
}

/** A real finish day from site work, to start a date change with. */
type NewDates = { code: string; finishDate: string } | null;

export function ProjectSchedules({ apiFetch, openId, newDates, onOpen, onChanged }: { apiFetch: Api; openId: string | null; newDates: NewDates; onOpen: (id: string | null) => void; onChanged: (message: string) => void }) {
  const [data, setData] = useState<{ projects: ScheduledProject[]; needsReason: boolean; showMilestones: boolean } | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await apiFetch(URL));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The schedules could not be loaded");
    }
  }, [apiFetch]);

  useEffect(() => {
    load();
  }, [load]);

  if (error) return <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>;
  if (!data) return <TableRecordsSkeleton rows={4} columns={4} />;
  if (data.projects.length === 0) return <EmptyState title="No open projects" description="A project appears here after its site visit, when its project initiation is done." />;

  const selected = data.projects.find((p) => p.id === openId) ?? null;
  return (
    <>
      <div className="space-y-3">
        {data.projects.map((p) => {
          const step = setupStep(p);
          const open = unfinished(p);
          const active = inUse(p);
          const action = nextAction(p);
          const current = active ?? open;
          const details = [
            p.readinessConfirmedAt ? `${p.readinessConfirmedBy}, ${formatDate(p.readinessConfirmedAt)}` : "People, materials, timing",
            current ? `S${current.version}, ${current.activities.length} ${current.activities.length === 1 ? "activity" : "activities"}` : "",
            step === "REVIEW" || step === "APPROVAL" ? SCHEDULE_STATUS_LABELS[open!.status] : "",
            p.projectEngineer || "No project engineer",
          ];
          return (
            <Card key={p.id} className="p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-base font-bold text-slate-900 dark:text-stone-100">{p.name}</p>
                  <p className="mt-0.5 text-xs text-stone-500 dark:text-zinc-400"><span className="font-mono">{p.projectCode}</span> · {p.clientName}</p>
                  <JobCode id={p.id} className="mt-0.5 max-w-none" />
                  <p className="mt-1.5 text-sm text-slate-700 dark:text-stone-300">
                    {active && open ? `S${active.version} is in use. S${open.version} status: ${SCHEDULE_STATUS_LABELS[open.status]}` : active ? `S${active.version} is in use, last day ${formatDate(lastFinish(active.activities))}` : open?.status === "SENT_BACK" ? `S${open.version} was sent back` : p.status !== "OPEN" && !open ? "Work started without a schedule" : SETUP_LABELS[step]}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {(active || (open && !action)) && <Button size="sm" variant="secondary" onClick={() => onOpen(p.id)}>View schedule</Button>}
                  {action && <Button size="sm" onClick={() => onOpen(p.id)}>{action}</Button>}
                </div>
              </div>
              <ol className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-4">
                {SETUP_STEPS.map((label, i) => (
                  <li key={label} className={cn("border-t-2 pt-2.5", i < stepsDone[step] ? "border-brand-600 dark:border-brand-400" : "border-stone-200 dark:border-zinc-700")}>
                    <p className={cn("flex items-center gap-1.5 text-xs font-bold", i <= stepsDone[step] ? "text-slate-900 dark:text-stone-100" : "text-stone-500 dark:text-zinc-400")}>
                      {i < stepsDone[step] && <Check className="h-3.5 w-3.5 text-brand-600 dark:text-brand-400" />}
                      {label}
                    </p>
                    {details[i] && <p className="mt-1 text-xs text-stone-500 dark:text-zinc-400">{details[i]}</p>}
                  </li>
                ))}
              </ol>
            </Card>
          );
        })}
      </div>

      <Modal open={Boolean(selected)} onClose={() => onOpen(null)} title={selected ? `${selected.projectCode}: ${selected.name}` : ""} maxWidth="max-w-4xl">
        {selected && (
          <ProjectSchedule
            key={selected.id}
            project={selected}
            newDates={newDates}
            needsReason={data.needsReason}
            showMilestones={data.showMilestones}
            send={async (body, message, stay) => {
              await apiFetch(URL, { method: "PATCH", body: JSON.stringify(body) });
              await load();
              if (!stay) onOpen(null);
              inboxChanged();
              onChanged(message);
            }}
          />
        )}
      </Modal>
    </>
  );
}

type Send = (body: Record<string, unknown>, message: string, stay?: boolean) => Promise<void>;

function ProjectSchedule({ project, newDates, needsReason, showMilestones, send }: { project: ScheduledProject; newDates: NewDates; needsReason: boolean; showMilestones: boolean; send: Send }) {
  const open = unfinished(project);
  const active = inUse(project);
  const [shownId, setShownId] = useState<string | null>(null);
  const [changing, setChanging] = useState(Boolean(newDates && active && !open));

  if (!project.readinessConfirmedAt && !active) {
    return project.can.prepare || project.can.lead ? <ReadinessForm project={project} send={send} /> : <EmptyState title="Waiting for the readiness check" description="The project engineer or the Branch Admin confirms people, materials and timing first." />;
  }
  if (open && EDITABLE.includes(open.status) && (project.can.prepare || open.isMine) && (!shownId || shownId === open.id)) {
    return <ScheduleForm project={project} schedule={open} base={active} showMilestones={showMilestones} send={send} />;
  }
  if (changing || project.schedules.length === 0) {
    if (!active && !project.can.prepare && !project.can.lead) return <EmptyState title="Waiting for the schedule" description="The project engineer or the Branch Admin prepares it next." />;
    return <ScheduleForm project={project} base={active} newDates={newDates} showMilestones={showMilestones} send={send} onCancel={changing ? () => setChanging(false) : undefined} />;
  }

  const shown = project.schedules.find((s) => s.id === shownId) ?? open ?? active ?? project.schedules[0];
  const previous = project.schedules.find((s) => s.version < shown.version);
  const before = new Map(previous?.activities.map((a) => [a.code, a]));
  const removed = previous?.activities.filter((a) => !shown.activities.some((b) => b.code === a.code)) ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {project.schedules.length > 1 ? (
            <Select aria-label="Version" className="w-auto" value={shown.id} onChange={(e) => setShownId(e.target.value)}>
              {project.schedules.map((s) => <option key={s.id} value={s.id}>S{s.version}: {SCHEDULE_STATUS_LABELS[s.status]}</option>)}
            </Select>
          ) : (
            <><span className="text-base font-bold text-slate-900 dark:text-stone-100">S{shown.version}</span><Badge status={shown.status} label={SCHEDULE_STATUS_LABELS[shown.status]} /></>
          )}
          {shown.documentUrl && <a href={shown.documentUrl} target="_blank" rel="noreferrer" className={linkClass}><FileText className="h-3.5 w-3.5" /> {shown.documentName || "Official schedule"}</a>}
          <DocumentButtons type="schedule" id={shown.id} number={`S${shown.version}`} label="Print" />
        </div>
        {active && !open && (project.can.prepare || project.can.lead) && <Button size="sm" variant="secondary" onClick={() => setChanging(true)}>{project.can.prepare ? "Change dates" : "Ask for new dates"}</Button>}
      </div>
      {shown.reason && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"><span className="font-bold">Why the dates change:</span> {shown.reason}</p>}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-stone-200 text-xs text-stone-500 dark:border-zinc-700 dark:text-zinc-400">
              <th className="py-2 pr-3">No.</th><th className="py-2 pr-3">Activity</th><th className="py-2 pr-3">Start</th><th className="py-2 pr-3">Finish</th><th className="py-2 text-right">Days</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/80 dark:divide-zinc-800">
            {shown.activities.map((a) => {
              const old = before.get(a.code);
              return (
                <tr key={a.code} className="align-top">
                  <td className="py-2.5 pr-3 font-mono text-xs whitespace-nowrap">{a.code}</td>
                  <td className="py-2.5 pr-3">
                    <p className="font-semibold text-slate-900 dark:text-stone-100">{a.name}</p>
                    <p className="text-xs text-stone-500 dark:text-zinc-400">{[a.phase !== "General" && a.phase, a.isInvoiceMilestone && "Invoice when finished", previous && !old && "New"].filter(Boolean).join(" · ")}</p>
                  </td>
                  <DateCell now={a.startDate} before={old?.startDate} />
                  <DateCell now={a.finishDate} before={old?.finishDate} />
                  <td className="py-2.5 text-right tabular-nums">{durationDays(a)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {removed.length > 0 && <p className="text-sm text-stone-600 dark:text-zinc-400">Removed since S{previous!.version}: {removed.map((a) => a.name).join(", ")}</p>}
      <DueDateNote project={project} activities={shown.activities} />

      <ul className="space-y-1 text-xs text-stone-500 dark:text-zinc-400">
        <li>Prepared by {shown.preparedByName}</li>
        {shown.decisions.map((d) => <li key={d.id}>{d.decision === "APPROVED" ? "Approved" : "Sent back"} by {d.by}, {formatDate(d.at)}{d.note ? `: ${d.note}` : ""}</li>)}
      </ul>

      {shown.id === open?.id && <DecisionForm project={project} schedule={shown} needsReason={needsReason} send={send} />}
    </div>
  );
}

function DateCell({ now, before }: { now: string; before?: string }) {
  return (
    <td className="py-2.5 pr-3 whitespace-nowrap">
      <span className={cn(before && before !== now && "font-bold text-slate-900 dark:text-stone-100")}>{formatDate(now)}</span>
      {before && before !== now && <s className="block text-xs text-stone-500 dark:text-zinc-400"><span className="sr-only">Before: </span>{formatDate(before)}</s>}
    </td>
  );
}

function DueDateNote({ project, activities }: { project: ScheduledProject; activities: Activity[] }) {
  const due = project.dueDate?.slice(0, 10);
  const last = lastFinish(activities.filter((a) => isDay(a.finishDate)));
  if (!due || !last || last <= due) return null;
  return <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">The last activity finishes on {formatDate(last)}, after the project&apos;s due date of {formatDate(due)}.</p>;
}

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

const ErrorNote = ({ text }: { text: string }) => (text ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{text}</p> : null);

function ReadinessForm({ project, send }: { project: ScheduledProject; send: Send }) {
  const [ticks, setTicks] = useState({ people: false, materials: false, timing: false });
  const { busy, error, run } = useSubmit();
  const checks = [
    ["people", "People are available", "Enough manpower for the planned dates"],
    ["materials", "Materials are arranged", "In stock, or arriving in time"],
    ["timing", "The client's dates can be met", project.dueDate ? `The project is due on ${formatDate(project.dueDate)}` : "This project has no due date yet"],
  ] as const;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => send({ action: "confirm_readiness", projectId: project.id, ...ticks }, `${project.projectCode} is ready for its schedule.`, true));
      }}
    >
      <p className="text-sm text-stone-600 dark:text-stone-300">Confirm all three before you make the schedule.</p>
      <div className="divide-y divide-stone-200/80 dark:divide-zinc-800">
        {checks.map(([key, label, note]) => (
          <label key={key} className="flex cursor-pointer items-start gap-3 py-3">
            <input type="checkbox" className="mt-0.5 h-5 w-5 accent-brand-600" checked={ticks[key]} onChange={(e) => setTicks({ ...ticks, [key]: e.target.checked })} />
            <span>
              <span className="block text-sm font-bold text-slate-900 dark:text-stone-100">{label}</span>
              <span className="block text-xs text-stone-500 dark:text-zinc-400">{note}</span>
            </span>
          </label>
        ))}
      </div>
      <ErrorNote text={error} />
      <FormDraft id={`readiness-${project.id}`} value={ticks} onChange={setTicks} />
      <div className="flex justify-end"><Button type="submit" disabled={busy || !Object.values(ticks).every(Boolean)}>{busy ? "Saving..." : "Confirm readiness"}</Button></div>
    </form>
  );
}

const emptyActivity = (activities: Activity[], used: Activity[]): Activity => {
  const after = lastFinish(activities);
  return { code: nextActivityCode([...activities, ...used]), phase: "", name: "", startDate: after, finishDate: after, isInvoiceMilestone: false };
};

/** Pushes or pulls the work after one activity by a chosen number of days. */
function MoveLaterWork({ plan, activities, onMove }: { plan: Activity[]; activities: Activity[]; onMove: (activities: Activity[]) => void }) {
  const anchors = plan.filter((a) => activities.some((x) => x.code === a.code) && moveLaterWork(activities, plan, a.code, 1).some((x, i) => x !== activities[i]));
  const [code, setCode] = useState(anchors[0]?.code ?? "");
  const [direction, setDirection] = useState<"push" | "pull">("push");
  const [days, setDays] = useState("1");
  const [done, setDone] = useState("");
  if (anchors.length === 0) return null;

  const anchor = anchors.find((a) => a.code === code) ?? anchors[0];
  const count = Number(days);
  const valid = Number.isInteger(count) && count >= 1 && count <= 365;
  const move = () => {
    const next = moveLaterWork(activities, plan, anchor.code, direction === "push" ? count : -count);
    const moved = next.filter((a, i) => a !== activities[i]).length;
    onMove(next);
    setDone(`${moved} ${moved === 1 ? "activity" : "activities"} moved ${count} ${count === 1 ? "day" : "days"} ${direction === "push" ? "later" : "earlier"}.`);
  };
  return (
    <fieldset className="space-y-2 rounded-2xl border border-stone-200 p-4 dark:border-zinc-700">
      <legend className="px-1 text-sm font-semibold text-slate-900 dark:text-stone-100">Push or pull later activities</legend>
      <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_6rem_auto]">
        <div className="col-span-2 sm:col-span-1">
          <Field label="All work after">
            <Select value={anchor.code} onChange={(e) => setCode(e.target.value)}>{anchors.map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</Select>
          </Field>
        </div>
        <Field label="Direction">
          <Select value={direction} onChange={(e) => setDirection(e.target.value as "push" | "pull")}>
            <option value="push">Push later</option>
            <option value="pull">Pull earlier</option>
          </Select>
        </Field>
        <Field label="Days"><Input type="number" inputMode="numeric" min={1} max={365} step={1} value={days} onChange={(e) => setDays(e.target.value)} /></Field>
        <Button type="button" variant="secondary" className="col-span-2 sm:col-span-1" disabled={!valid} onClick={move}>Move</Button>
      </div>
      <p role="status" className="text-xs text-stone-600 dark:text-zinc-400">{done || "Every moved activity keeps its length. You can still change single dates below."}</p>
    </fieldset>
  );
}

/** The activity list to fill in. After S1 it starts from the version in use, and an engineer changes dates only. */
function ScheduleForm({ project, schedule, base, newDates, showMilestones, send, onCancel }: { project: ScheduledProject; schedule?: Schedule; base?: Schedule; newDates?: NewDates; showMilestones: boolean; send: Send; onCancel?: () => void }) {
  const [activities, setActivities] = useState<Activity[]>(() => {
    if (base && newDates && !schedule) return moveFinish(base.activities, newDates.code, newDates.finishDate);
    return (schedule ?? base)?.activities ?? [emptyActivity([], [])];
  });
  const [reason, setReason] = useState(schedule?.reason ?? "");
  const [file, setFile] = useState({ name: schedule?.documentName ?? "", url: schedule?.documentUrl ?? "" });
  const [moveLater, setMoveLater] = useState(true);
  const { busy, error, setError, run } = useSubmit();
  const datesOnly = Boolean(base) && !project.can.prepare;
  const version = schedule?.version ?? (base ? Math.max(...project.schedules.map((s) => s.version)) + 1 : 1);
  const sentBack = schedule?.status === "SENT_BACK" ? [...schedule.decisions].reverse().find((d) => d.decision !== "APPROVED") : undefined;
  const planned = new Map(base?.activities.map((a) => [a.code, a]));

  const change = (code: string, patch: Partial<Activity>) => setActivities((list) => list.map((a) => (a.code === code ? { ...a, ...patch } : a)));
  const changeFinish = (a: Activity, finishDate: string) => {
    if (base && moveLater && isDay(finishDate) && isDay(a.finishDate)) setActivities((list) => moveFinish(list, a.code, finishDate));
    else change(a.code, { finishDate });
  };

  const save = (submit: boolean) => {
    const problem = scheduleProblem(activities);
    if (problem) return setError(problem);
    if (submit && base && reason.trim().length < 3) return setError("Write why the dates change");
    const to = project.can.prepare ? "the Manager" : "the Branch Admin";
    run(() => send({ action: "save_schedule", projectId: project.id, activities, reason: reason.trim(), documentName: file.name, documentUrl: file.url, submit }, submit ? `S${version} sent to ${to}.` : `Draft of S${version} saved.`));
  };

  const upload = (chosen: File | undefined) => {
    if (!chosen) return;
    run(async () => {
      const body = new FormData();
      body.append("file", chosen);
      const res = await fetch("/api/v1/files", { method: "POST", body });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "The file could not be uploaded");
      setFile({ name: chosen.name, url: json.url });
    });
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save(true);
      }}
    >
      {sentBack && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200"><span className="font-bold">Sent back by {sentBack.by}:</span> {sentBack.note}</p>}
      <p className="text-sm text-stone-600 dark:text-stone-300">
        {!base
          ? project.can.prepare ? "List the work with its first and last day. The Manager approves it, then the project engineer accepts it." : "List the work with its first and last day. The Branch Admin checks it, then the Manager approves it."
          : `This makes S${version}. S${base.version} stays in use until S${version} is approved, and is kept after that.`}
      </p>
      {base && (
        <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-900 dark:text-stone-100">
          <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={moveLater} onChange={(e) => setMoveLater(e.target.checked)} />
          When I change a finish date, move all later activities by the same days
        </label>
      )}
      {base && <MoveLaterWork plan={base.activities} activities={activities} onMove={setActivities} />}

      <ul className="divide-y divide-stone-200/80 dark:divide-zinc-800">
        {activities.map((a, i) => {
          const old = planned.get(a.code);
          const moved = old && (old.startDate !== a.startDate || old.finishDate !== a.finishDate);
          return (
            <li key={a.code} className="grid grid-cols-2 items-start gap-x-3 gap-y-2 py-3 sm:grid-cols-[3rem_minmax(0,1fr)_9.5rem_9.5rem_2.5rem]">
              <span className="col-span-2 pt-2 font-mono text-xs text-stone-500 sm:col-span-1 dark:text-zinc-400">{a.code}</span>
              <div className="col-span-2 space-y-1.5 sm:col-span-1">
                {datesOnly ? <p className="pt-1.5 text-sm font-semibold text-slate-900 dark:text-stone-100">{a.name}</p> : (
                  <>
                    <Input aria-label={`Activity ${i + 1}`} placeholder="Activity, for example soil compaction" value={a.name} onChange={(e) => change(a.code, { name: e.target.value })} />
                    <div className="flex flex-wrap items-center gap-3">
                      <Input aria-label={`Phase of activity ${i + 1}`} className="w-40" placeholder="Phase (optional)" value={a.phase === "General" ? "" : a.phase} onChange={(e) => change(a.code, { phase: e.target.value })} />
                      {showMilestones && (
                        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-700 dark:text-stone-300">
                          <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={Boolean(a.isInvoiceMilestone)} onChange={(e) => change(a.code, { isInvoiceMilestone: e.target.checked })} />
                          Invoice when finished
                        </label>
                      )}
                    </div>
                  </>
                )}
                {moved && <p className="text-xs text-amber-800 dark:text-amber-300">S{base!.version}: {formatDate(old.startDate)} to {formatDate(old.finishDate)}</p>}
              </div>
              <Input type="date" aria-label={`Start of ${a.name || `activity ${i + 1}`}`} value={a.startDate} onChange={(e) => change(a.code, { startDate: e.target.value, ...(a.finishDate < e.target.value ? { finishDate: e.target.value } : {}) })} />
              <Input type="date" aria-label={`Finish of ${a.name || `activity ${i + 1}`}`} min={base && moveLater ? undefined : a.startDate} value={a.finishDate} onChange={(e) => changeFinish(a, e.target.value)} />
              {!datesOnly && <Button type="button" size="sm" variant="ghost" aria-label={`Remove activity ${i + 1}`} disabled={activities.length === 1} onClick={() => setActivities(activities.filter((x) => x.code !== a.code))}><Trash2 className="h-3.5 w-3.5" /></Button>}
            </li>
          );
        })}
      </ul>
      {!datesOnly && <Button type="button" size="sm" variant="secondary" onClick={() => setActivities([...activities, emptyActivity(activities, base?.activities ?? [])])}><Plus className="h-3.5 w-3.5" /> Add activity</Button>}
      <DueDateNote project={project} activities={activities} />

      {base && <Field label="Why do the dates change?" required><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: soil compaction finished two days late because of rain" /></Field>}
      <Field label="Official schedule document (optional)">
        <div className="flex flex-wrap items-center gap-3">
          <input type="file" aria-label="Official schedule document" className="text-sm" accept=".pdf,.png,.jpg,.jpeg,.xlsx,.docx" onChange={(e) => upload(e.target.files?.[0])} />
          {file.url && <span className="flex items-center gap-2 text-sm"><a href={file.url} target="_blank" rel="noreferrer" className={linkClass}><FileText className="h-3.5 w-3.5" /> {file.name || "Document"}</a><button type="button" className="text-xs font-semibold text-rose-700 hover:underline" onClick={() => setFile({ name: "", url: "" })}>Remove</button></span>}
        </div>
      </Field>

      <ErrorNote text={error} />
      <FormDraft
        id={`schedule-${project.id}-${schedule?.id ?? `S${version}`}`}
        value={{ activities, reason, file }}
        onChange={(v) => { setActivities(v.activities); setReason(v.reason); setFile(v.file); }}
        saveButton={false}
      />
      <div className="flex flex-wrap justify-end gap-2">
        {schedule && <Button type="button" variant="ghost" className="mr-auto text-rose-700" disabled={busy} onClick={() => run(() => send({ action: "withdraw", scheduleId: schedule.id }, `S${version} was withdrawn.`))}>Withdraw S{version}</Button>}
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>}
        <Button type="button" variant="secondary" data-draft-send disabled={busy} onClick={() => save(false)}>Save draft</Button>
        <Button type="submit" disabled={busy}>{busy ? "Saving..." : project.can.prepare ? "Send for approval" : "Send to Branch Admin"}</Button>
      </div>
    </form>
  );
}

/** Approve, accept or send back, for the person whose turn it is. */
function DecisionForm({ project, schedule, needsReason, send }: { project: ScheduledProject; schedule: Schedule; needsReason: boolean; send: Send }) {
  const [comments, setComments] = useState("");
  const { busy, error, setError, run } = useSubmit();
  const { can } = project;
  const { status, version } = schedule;
  const mayDecide = status === "PENDING_REVIEW" ? can.prepare : status === "PENDING_APPROVAL" ? can.approve : status === "APPROVED" && can.accept;
  if (!mayDecide) return <p className="text-sm text-stone-600 dark:text-zinc-400">{SCHEDULE_STATUS_LABELS[status]}.</p>;

  const standsIn = status === "PENDING_APPROVAL" ? needsReason : status === "APPROVED" && !can.lead;
  const verb = status === "APPROVED" ? "Accept" : "Approve";
  const decide = (decision: "APPROVE" | "SEND_BACK") => {
    if ((decision === "SEND_BACK" || standsIn) && comments.trim().length < 3) {
      return setError(decision === "SEND_BACK" ? "Write what needs to change" : `Write why you decide in place of ${status === "APPROVED" ? "the engineer" : "the approver"}`);
    }
    run(() => send({ action: "decide", scheduleId: schedule.id, status, decision, comments: comments.trim() }, `S${version} ${decision === "SEND_BACK" ? "sent back" : status === "APPROVED" ? "accepted" : "approved"}.`));
  };
  return (
    <form
      className="space-y-3 border-t border-stone-200 pt-4 dark:border-zinc-700"
      onSubmit={(e) => {
        e.preventDefault();
        decide("APPROVE");
      }}
    >
      <Field label={standsIn ? `Reason. You are deciding in place of ${status === "APPROVED" ? "the project engineer" : "the approver"}.` : "Note (needed when you send it back)"} required={standsIn}>
        <Textarea rows={2} value={comments} onChange={(e) => setComments(e.target.value)} />
      </Field>
      <ErrorNote text={error} />
      <FormDraft id={`schedule-decision-${schedule.id}-${status}`} value={comments} onChange={setComments} />
      <div className="flex justify-end gap-2">
        <Button type="button" data-draft-send variant="secondary" disabled={busy} onClick={() => decide("SEND_BACK")}>Send back</Button>
        <Button type="submit" disabled={busy}>{busy ? "Saving..." : `${verb} S${version}`}</Button>
      </div>
    </form>
  );
}
