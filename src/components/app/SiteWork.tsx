"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, FileText, Video } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import { DocumentButtons } from "@/components/app/DocumentButtons";
import { inboxChanged } from "@/lib/useInbox";
import { activityState, clash, localToday, type ActivityState, type BusyPeriod, type SiteFile } from "@/lib/siteWork";
import { daysBetween, lastFinish } from "@/lib/schedule";
import { DailyReportForm } from "@/components/app/DailyReportForm";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, TableRecordsSkeleton, Tabs, Textarea } from "@/components/ui/primitives";
import { FormDraft } from "@/components/app/FormDraft";
import { JobCode } from "@/components/app/JobCode";

type Api = (url: string, init?: RequestInit) => Promise<any>;
export type Send = (body: Record<string, unknown>, message: string) => Promise<void>;

export interface SiteActivity { code: string; name: string; startDate: string; finishDate: string; progressPct: number; finishedOn: string | null; isInvoiceMilestone?: boolean }
interface CrewMember { id: string; employeeId: string; name: string; designation: string; startDate: string; finishDate: string }
interface ManpowerRequest { id: string; status: "PENDING" | "CONFIRMED" | "SENT_BACK"; note: string | null; answer: string | null; requestedByName: string; decidedByName: string | null; people: CrewMember[] }
export interface ReportPerson { employeeId: string; name: string; designation: string; status: string; timeIn: string | null; timeOut: string | null; hours: number; overtime: number }
export interface DailyReport { id: string; date: string; workDone: string; problems: string | null; activities: { code: string; name: string; progressPct: number }[]; files: SiteFile[]; submittedByName: string; people: ReportPerson[] }
export interface SiteProject {
  id: string; projectCode: string; name: string; clientName: string; siteLocation: string | null; status: string; progressPct: number; projectEngineer: string | null;
  can: { work: boolean; correct: boolean };
  version: number | null;
  startProblem: string | null;
  activities: SiteActivity[];
  requests: ManpowerRequest[];
  reports: DailyReport[];
}
interface Employee { id: string; fullName: string; designation: string }
interface SiteData { confirms: boolean; projects: SiteProject[]; employees: Employee[]; busy: BusyPeriod[] }

const URL = "/api/v1/site-work";
type Section = "people" | "activities" | "reports";
const linkClass = "font-semibold text-brand-700 hover:underline dark:text-emerald-400";
const muted = "text-xs text-stone-500 dark:text-zinc-400";
const strong = "font-semibold text-slate-900 dark:text-stone-100";
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** Where the project stands on site, in one line. */
function statusLine(p: SiteProject, today: string): string {
  const waiting = p.requests.find((r) => r.status !== "CONFIRMED");
  if (p.status === "ON_HOLD") return "On hold";
  if (p.status === "OPEN") {
    if (!p.startProblem) return "Ready to start";
    if (waiting?.status === "PENDING") return "Waiting for HR to confirm the people";
    if (waiting) return "HR asks for a change in the people";
    if (p.requests.length > 0) return p.startProblem;
    return p.version ? "The project engineer asks for people next" : "Waiting for an accepted schedule";
  }
  const late = p.activities.filter((a) => activityState(a, today) === "LATE").length;
  const last = p.reports[0];
  return [`${p.progressPct}% done`, late ? `${late} late` : null, last ? `last report ${formatDate(last.date)}` : "no report yet"].filter(Boolean).join(", ");
}

/** People, activities and daily reports of the projects on site, for the engineer's phone and for HR. */
export function SiteWork({ apiFetch, openId, onOpen, onChanged, onNewDates }: { apiFetch: Api; openId: string | null; onOpen: (id: string | null) => void; onChanged: (message: string) => void; onNewDates?: (projectId: string, code: string, finishDate: string) => void }) {
  const [data, setData] = useState<SiteData | null>(null);
  const [error, setError] = useState("");
  const [reportFor, setReportFor] = useState<{ projectId: string; date: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await apiFetch(URL));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Site work could not be loaded");
    }
  }, [apiFetch]);

  useEffect(() => {
    load();
  }, [load]);

  if (error) return <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>;
  if (!data) return <TableRecordsSkeleton rows={4} columns={4} />;
  if (data.projects.length === 0) return <EmptyState title="No site work yet" description="A project appears here when its schedule is approved and the project engineer has accepted it." />;

  const today = localToday();
  const send: Send = async (body, message) => {
    await apiFetch(URL, { method: "PATCH", body: JSON.stringify(body) });
    await load();
    inboxChanged();
    onChanged(message);
  };
  const selected = data.projects.find((p) => p.id === openId);
  const reporting = data.projects.find((p) => p.id === reportFor?.projectId);

  return (
    <>
      <div className="space-y-3">
        {data.projects.map((p) => {
          const toConfirm = data.confirms && p.requests.some((r) => r.status === "PENDING");
          return (
            <Card key={p.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div className="min-w-0">
                <p className="text-base font-bold text-slate-900 dark:text-stone-100">{p.name}</p>
                <p className={muted}><span className="font-mono">{p.projectCode}</span> · {p.clientName}{p.siteLocation ? ` · ${p.siteLocation}` : ""}</p>
                <JobCode id={p.id} className="mt-0.5 max-w-none" />
                <p className="mt-1.5 text-sm text-slate-700 dark:text-stone-300">{statusLine(p, today)}</p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {p.can.work && p.status === "IN_PROGRESS" && <Button size="sm" onClick={() => setReportFor({ projectId: p.id, date: today })}>{p.reports.some((r) => r.date === today) ? "Change today's report" : "Today's report"}</Button>}
                <Button size="sm" variant={toConfirm || (p.can.work && p.status === "OPEN") ? "primary" : "secondary"} onClick={() => onOpen(p.id)}>{toConfirm ? "Answer the request" : "Open"}</Button>
              </div>
            </Card>
          );
        })}
      </div>

      <Modal open={Boolean(selected) && !reporting} onClose={() => onOpen(null)} title={selected ? `${selected.projectCode}: ${selected.name}` : ""} maxWidth="max-w-3xl">
        {selected && <ProjectSite key={selected.id} project={selected} data={data} today={today} send={send} onReport={(date) => setReportFor({ projectId: selected.id, date })} onNewDates={onNewDates} />}
      </Modal>
      <Modal open={Boolean(reporting)} onClose={() => setReportFor(null)} title={reporting ? `Daily report: ${reporting.name}` : ""} maxWidth="max-w-2xl">
        {reporting && reportFor && (
          <DailyReportForm
            project={reporting}
            firstDate={reportFor.date}
            today={today}
            crewOn={(date) => crewOn(reporting, date)}
            send={async (body, message) => {
              await send(body, message);
              setReportFor(null);
            }}
          />
        )}
      </Modal>
    </>
  );
}

/** Everyone HR confirmed for this day. */
function crewOn(p: SiteProject, date: string): CrewMember[] {
  const seen = new Set<string>();
  return p.requests
    .filter((r) => r.status === "CONFIRMED")
    .flatMap((r) => r.people)
    .filter((x) => x.startDate <= date && x.finishDate >= date && !seen.has(x.employeeId) && seen.add(x.employeeId));
}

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

const ErrorNote = ({ text }: { text: string }) => (text ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{text}</p> : null);

function ProjectSite({ project: p, data, today, send, onReport, onNewDates }: { project: SiteProject; data: SiteData; today: string; send: Send; onReport: (date: string) => void; onNewDates?: (projectId: string, code: string, finishDate: string) => void }) {
  const [section, setSection] = useState<Section>(p.status === "IN_PROGRESS" && !p.requests.some((r) => r.status !== "CONFIRMED") ? "activities" : "people");
  const { busy, error, run } = useAction();
  return (
    <div className="space-y-5">
      {p.status === "OPEN" && p.can.work && !p.startProblem && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-emerald-50 p-4 dark:bg-emerald-950/40">
          <p className="text-sm text-emerald-900 dark:text-emerald-200">The schedule is accepted and the people are confirmed.</p>
          <Button disabled={busy} onClick={() => run(() => send({ action: "start_work", projectId: p.id }, `Work on ${p.projectCode} has started.`))}>Start work</Button>
        </div>
      )}
      {p.status === "OPEN" && p.startProblem && p.requests.some((r) => r.status === "CONFIRMED") && <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{p.startProblem}</p>}
      <ErrorNote text={error} />
      <Tabs
        active={section}
        onChange={(id) => setSection(id as Section)}
        tabs={[{ id: "people", label: "People", count: crewOn(p, today).length }, { id: "activities", label: "Activities", count: p.activities.length }, { id: "reports", label: "Daily reports", count: p.reports.length }]}
      />
      {section === "people" && <People project={p} data={data} today={today} send={send} />}
      {section === "activities" && <Activities project={p} today={today} send={send} onNewDates={onNewDates} />}
      {section === "reports" && <Reports project={p} today={today} onReport={onReport} />}
    </div>
  );
}

const REQUEST_LABELS = { PENDING: "Waiting for HR", CONFIRMED: "Confirmed", SENT_BACK: "Change needed" } as const;

function People({ project: p, data, today, send }: { project: SiteProject; data: SiteData; today: string; send: Send }) {
  const [asking, setAsking] = useState<ManpowerRequest | "new" | null>(null);
  const [comments, setComments] = useState("");
  const { busy, error, setError, run } = useAction();
  const waiting = p.requests.some((r) => r.status !== "CONFIRMED");

  if (asking) return <PeopleForm project={p} request={asking === "new" ? undefined : asking} data={data} today={today} send={send} onDone={() => setAsking(null)} />;

  return (
    <div className="space-y-4">
      {p.requests.length === 0 && <p className="text-sm text-stone-600 dark:text-zinc-400">{p.version ? "Nobody has been asked for yet." : "People are asked for after the schedule is accepted."}</p>}
      {p.requests.map((r) => (
        <section key={r.id} className="space-y-3 rounded-2xl border border-stone-200 p-4 dark:border-zinc-700">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm"><span className={strong}>{people(r.people.length)}</span> <span className={muted}>asked by {r.requestedByName}</span></p>
            <Badge status={r.status === "SENT_BACK" ? "REWORK_REQUIRED" : r.status === "CONFIRMED" ? "APPROVED" : "PENDING"} label={REQUEST_LABELS[r.status]} />
          </div>
          {r.note && <p className="text-sm text-slate-700 dark:text-stone-300">{r.note}</p>}
          {r.status === "SENT_BACK" && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200"><span className="font-bold">{r.decidedByName}:</span> {r.answer}</p>}
          <ul className="divide-y divide-stone-200/80 dark:divide-zinc-800">
            {r.people.map((x) => {
              const problem = r.status === "PENDING" ? clash(data.busy, x.employeeId, x.startDate, x.finishDate, r.id) : null;
              return (
                <li key={x.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className={cn("text-sm", strong)}>{x.name}</p>
                    <p className={muted}>{x.designation} · {formatDate(x.startDate)} to {formatDate(x.finishDate)}</p>
                    {problem && <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">Not free: {problem}</p>}
                  </div>
                  {r.status === "CONFIRMED" && (p.can.work || data.confirms) && x.finishDate > today && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => run(() => send({ action: "release_person", requestId: r.id, employeeId: x.employeeId, lastDay: today }, x.startDate > today ? `${x.name} is no longer planned here.` : `${x.name} is free from tomorrow.`))}
                    >
                      Release
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {r.status === "PENDING" && data.confirms && (
            <div data-draft-scope className="space-y-3 border-t border-stone-200 pt-3 dark:border-zinc-700">
              <Field label="Note (needed when you ask for a change)"><Textarea rows={2} value={comments} onChange={(e) => setComments(e.target.value)} /></Field>
              <FormDraft id={`people-decision-${r.id}`} value={comments} onChange={setComments} />
              <div className="flex justify-end gap-2">
                <Button data-draft-send variant="secondary" disabled={busy} onClick={() => (comments.trim().length < 3 ? setError("Write what needs to change") : run(() => send({ action: "decide_people", requestId: r.id, decision: "SEND_BACK", comments: comments.trim() }, "The engineer is asked for a change.")))}>Ask for a change</Button>
                <Button data-draft-send disabled={busy} onClick={() => run(() => send({ action: "decide_people", requestId: r.id, decision: "CONFIRM", comments: comments.trim() }, `${people(r.people.length)} confirmed for ${p.projectCode}.`))}>Confirm people</Button>
              </div>
            </div>
          )}
          {r.status !== "CONFIRMED" && p.can.work && (
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => send({ action: "cancel_request", requestId: r.id }, "The request was withdrawn."))}>Withdraw</Button>
              {r.status === "SENT_BACK" && <Button size="sm" onClick={() => setAsking(r)}>Change the request</Button>}
            </div>
          )}
        </section>
      ))}
      <ErrorNote text={error} />
      {p.can.work && p.version && !waiting && <Button variant={p.requests.length ? "secondary" : "primary"} onClick={() => setAsking("new")}>{p.requests.length ? "Ask for more people" : "Ask for people"}</Button>}
    </div>
  );
}

/** The company's employees to choose from. Somebody who is busy on these days can't be chosen, and the list says why. */
export function PeoplePicker({ employees, busy, from, to, requestId, chosen, onChange }: { employees: Employee[]; busy: BusyPeriod[]; from: string; to: string; requestId?: string; chosen: string[]; onChange: (ids: string[]) => void }) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const shown = employees.filter((e) => !query || `${e.fullName} ${e.designation}`.toLowerCase().includes(query));
  return (
    <>
      <Field label="Find by name or trade"><Input type="search" value={search} placeholder="For example: welder" onChange={(e) => setSearch(e.target.value)} /></Field>
      <ul className="max-h-80 divide-y divide-stone-200/80 overflow-y-auto rounded-2xl border border-stone-200 px-3 dark:divide-zinc-800 dark:border-zinc-700">
        {shown.map((e) => {
          const busyText = clash(busy, e.id, from, to, requestId);
          return (
            <li key={e.id}>
              <label className={cn("flex min-h-12 items-center gap-3 py-2", busyText ? "opacity-60" : "cursor-pointer")}>
                <input type="checkbox" className="h-5 w-5 accent-brand-600" disabled={Boolean(busyText)} checked={!busyText && chosen.includes(e.id)} onChange={(ev) => onChange(ev.target.checked ? [...chosen, e.id] : chosen.filter((x) => x !== e.id))} />
                <span className="min-w-0">
                  <span className={cn("block text-sm", strong)}>{e.fullName}</span>
                  <span className={cn("block", muted)}>{e.designation}{busyText ? `. ${busyText}` : ""}</span>
                </span>
              </label>
            </li>
          );
        })}
        {shown.length === 0 && <li className="py-4 text-sm text-stone-500">Nobody found</li>}
      </ul>
    </>
  );
}

function PeopleForm({ project: p, request, data, today, send, onDone }: { project: SiteProject; request?: ManpowerRequest; data: SiteData; today: string; send: Send; onDone: () => void }) {
  const firstStart = p.activities.reduce((first, a) => (a.startDate < first ? a.startDate : first), p.activities[0]?.startDate ?? today);
  const [from, setFrom] = useState(request?.people[0]?.startDate ?? (firstStart > today ? firstStart : today));
  const [to, setTo] = useState(request?.people[0]?.finishDate ?? lastFinishOf(p, today));
  const [chosen, setChosen] = useState<string[]>(request?.people.map((x) => x.employeeId) ?? []);
  const [note, setNote] = useState(request?.note ?? "");
  const { busy, error, setError, run } = useAction();

  const reason = new Map(data.employees.map((e) => [e.id, clash(data.busy, e.id, from, to, request?.id)]));
  const free = chosen.filter((id) => !reason.get(id));

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (to < from) return setError("The last day is before the first day");
        if (free.length === 0) return setError("Choose at least one person");
        if (await run(() => send({ action: "request_people", projectId: p.id, requestId: request?.id, employeeIds: free, startDate: from, finishDate: to, note: note.trim() }, `${people(free.length)} asked for. HR confirms next.`))) onDone();
      }}
    >
      {request?.answer && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200"><span className="font-bold">{request.decidedByName}:</span> {request.answer}</p>}
      <div className="grid grid-cols-2 gap-3">
        <Field label="First day" required><Input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Last day" required><Input type="date" required min={from} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <PeoplePicker employees={data.employees} busy={data.busy} from={from} to={to} requestId={request?.id} chosen={chosen} onChange={setChosen} />
      <Field label="Note for HR (optional)"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <ErrorNote text={error} />
      <FormDraft
        id={`people-${p.id}-${request?.id ?? "new"}`}
        value={{ from, to, chosen, note }}
        onChange={(v) => { setFrom(v.from); setTo(v.to); setChosen(v.chosen); setNote(v.note); }}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={busy}>{busy ? "Sending..." : `Ask HR for ${people(free.length)}`}</Button>
      </div>
    </form>
  );
}

const lastFinishOf = (p: SiteProject, today: string) => {
  const last = lastFinish(p.activities.map((a) => ({ ...a, phase: "" })));
  return last > today ? last : today;
};

const STATE_LABELS: Record<ActivityState, string> = { DONE: "Finished", LATE: "Late", RUNNING: "In progress", PLANNED: "Planned" };

/** "2 days late", "1 day early", or null when it finished on the planned day. */
function difference(planned: string, real: string): string | null {
  const days = daysBetween(planned, real);
  return days === 0 ? null : `${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"} ${days > 0 ? "late" : "early"}`;
}

function Activities({ project: p, today, send, onNewDates }: { project: SiteProject; today: string; send: Send; onNewDates?: (projectId: string, code: string, finishDate: string) => void }) {
  const [finishing, setFinishing] = useState<{ code: string; date: string } | null>(null);
  const { busy, error, run } = useAction();
  if (p.activities.length === 0) return <p className="text-sm text-stone-600 dark:text-zinc-400">This project has no accepted schedule yet.</p>;
  return (
    <div className="space-y-3">
      <ErrorNote text={error} />
      <ul className="divide-y divide-stone-200/80 dark:divide-zinc-800">
        {p.activities.map((a) => {
          const state = activityState(a, today);
          const off = a.finishedOn ? difference(a.finishDate, a.finishedOn) : null;
          const works = p.can.work && p.status === "IN_PROGRESS";
          return (
            <li key={a.code} className="space-y-2 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className={cn("text-sm", strong)}>{a.name}</p>
                  <p className={muted}>
                    Planned {formatDate(a.startDate)} to {formatDate(a.finishDate)}
                    {a.finishedOn && `, finished ${formatDate(a.finishedOn)}${off ? ` (${off})` : ""}`}
                    {a.isInvoiceMilestone && " · Invoice when finished"}
                  </p>
                </div>
                <Badge status={state === "DONE" ? "COMPLETED" : state === "LATE" ? "REJECTED" : state === "RUNNING" ? "IN_PROGRESS" : "DRAFT"} label={state === "RUNNING" || state === "LATE" ? `${STATE_LABELS[state]}, ${a.progressPct}%` : STATE_LABELS[state]} />
              </div>
              {finishing?.code === a.code ? (
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (await run(() => send({ action: "finish_activity", projectId: p.id, code: a.code, finishedOn: finishing.date }, `"${a.name}" is finished.`))) setFinishing(null);
                  }}
                >
                  <Field label="Finished on"><Input type="date" required max={today} value={finishing.date} onChange={(e) => setFinishing({ code: a.code, date: e.target.value })} /></Field>
                  <Button type="submit" size="sm" disabled={busy}>Confirm</Button>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setFinishing(null)}>Cancel</Button>
                </form>
              ) : works && (
                <div className="flex flex-wrap gap-2">
                  {!a.finishedOn && state !== "PLANNED" && <Button size="sm" variant="secondary" onClick={() => setFinishing({ code: a.code, date: today })}><Check className="h-3.5 w-3.5" /> Mark finished</Button>}
                  {off && onNewDates && <Button size="sm" onClick={() => onNewDates(p.id, a.code, a.finishedOn!)}>{p.can.correct ? "Move the later dates" : "Ask for new dates"}</Button>}
                  {a.finishedOn && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => send({ action: "reopen_activity", projectId: p.id, code: a.code }, `"${a.name}" is open again.`))}>Not finished yet</Button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const ATTENDANCE_LABELS: Record<string, string> = { PRESENT: "Present", HALF_DAY: "Half day", ABSENT: "Absent", LEAVE: "On leave" };

function Reports({ project: p, today, onReport }: { project: SiteProject; today: string; onReport: (date: string) => void }) {
  return (
    <div className="space-y-4">
      {p.can.work && p.status === "IN_PROGRESS" && <Button onClick={() => onReport(today)}>{p.reports.some((r) => r.date === today) ? "Change today's report" : "Write today's report"}</Button>}
      {p.reports.length === 0 && <p className="text-sm text-stone-600 dark:text-zinc-400">{p.status === "IN_PROGRESS" ? "No reports yet." : "Reports start when the work starts."}</p>}
      {p.reports.map((r) => {
        const present = r.people.filter((x) => x.status === "PRESENT" || x.status === "HALF_DAY");
        return (
          <article key={r.id} className="space-y-3 rounded-2xl border border-stone-200 p-4 dark:border-zinc-700">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-stone-100">{formatDate(r.date)}</h4>
                <p className={muted}>By {r.submittedByName}. {present.length} of {people(r.people.length)} present</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
              <DocumentButtons type="daily-report" id={r.id} number={formatDate(r.date)} />
              {p.can.work && p.status === "IN_PROGRESS" && r.date !== today && (p.can.correct || daysBetween(r.date, today) <= 2) && <Button size="sm" variant="ghost" onClick={() => onReport(r.date)}>Correct</Button>}
              </div>
            </div>
            <p className="whitespace-pre-wrap text-sm text-slate-800 dark:text-stone-200">{r.workDone}</p>
            {r.problems && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"><span className="font-bold">Problem:</span> {r.problems}</p>}
            {r.activities.length > 0 && <p className="text-sm text-slate-700 dark:text-stone-300">{r.activities.map((a) => `${a.name} ${a.progressPct}%`).join(", ")}</p>}
            <SiteFiles files={r.files} />
            {r.people.length > 0 && (
              <details>
                <summary className={cn("cursor-pointer text-sm", linkClass)}>Attendance</summary>
                <ul className="mt-2 divide-y divide-stone-200/80 dark:divide-zinc-800">
                  {r.people.map((x) => (
                    <li key={x.employeeId} className="flex justify-between gap-3 py-2 text-sm">
                      <span className="min-w-0"><span className={strong}>{x.name}</span> <span className={muted}>{x.designation}</span></span>
                      <span className="shrink-0 text-right">
                        {ATTENDANCE_LABELS[x.status] ?? x.status}
                        {x.hours > 0 && <span className={cn("block", muted)}>{x.timeIn} to {x.timeOut}, {x.hours} h{x.overtime > 0 ? ` + ${x.overtime} h overtime` : ""}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </article>
        );
      })}
    </div>
  );
}

export function SiteFiles({ files, onRemove }: { files: SiteFile[]; onRemove?: (url: string) => void }) {
  if (files.length === 0) return null;
  const remove = (f: SiteFile) => onRemove && <button type="button" className="text-xs font-semibold text-rose-700 hover:underline dark:text-rose-300" onClick={() => onRemove(f.url)}>Remove</button>;
  const photos = files.filter((f) => f.kind === "photo");
  const others = files.filter((f) => f.kind !== "photo");
  return (
    <div className="space-y-3">
      {photos.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {photos.map((f) => (
            <li key={f.url} className="space-y-1">
              <a href={f.url} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element -- a private file, not an asset Next.js can resize */}
                <img src={f.url} alt={f.name} loading="lazy" className="aspect-square w-full rounded-xl object-cover" />
              </a>
              {remove(f)}
            </li>
          ))}
        </ul>
      )}
      {others.map((f) => (
        <div key={f.url} className="flex flex-wrap items-center gap-3 text-sm">
          {f.kind === "voice" ? <audio controls preload="none" src={f.url} className="h-10 max-w-full" aria-label={f.name} /> : (
            <a href={f.url} target="_blank" rel="noreferrer" className={cn("inline-flex min-w-0 items-center gap-2", linkClass)}>
              {f.kind === "video" ? <Video className="h-4 w-4 shrink-0" /> : <FileText className="h-4 w-4 shrink-0" />} <span className="min-w-0 break-all">{f.name}</span>
            </a>
          )}
          {remove(f)}
        </div>
      ))}
    </div>
  );
}
