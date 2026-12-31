"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Skeleton, Textarea } from "@/components/ui/primitives";
import { BorItems } from "@/components/app/HandoverDocuments";
import { PeoplePicker } from "@/components/app/SiteWork";
import { ReasonDialog } from "@/components/app/ReasonDialog";
import { VisitDate } from "@/components/app/VisitDate";
import { VisitFiles, VisitReport } from "@/components/app/VisitFiles";
import { dateWaitsFor } from "@/lib/visitDate";
import { isEngineerJob, isVisitingJob } from "@/lib/nameLists";
import { FormDraft } from "@/components/app/FormDraft";
import { JobCode } from "@/components/app/JobCode";
import { shortTitle } from "@/lib/jobScope";
import { firstPlan, isLabour, materialsOf, type CheckedMaterial } from "@/lib/initiation";
import { scheduleProblem } from "@/lib/schedule";
import { splitTranscript, withTranscript } from "@/lib/voice";
import { Checked, MaterialCheck, PlanRows } from "@/components/app/InitiationFields";
import { VoicePanel } from "@/components/app/VoicePanel";

type Api = (url: string, init?: RequestInit) => Promise<any>;
type Step = "submit_po" | "work_order" | "schedule_visit" | "record_visit" | "verify_visit" | "project";

const STEPS = ["Client PO", "Work order", "Site visit", "Project initiation"];

/** The next thing to do for a received PO, worked out from what exists already. */
export function nextStep(item: any): Step {
  if (!item.workOrder) return item.clientPoNumber ? "work_order" : "submit_po";
  const visit = item.workOrder.siteVisits[0];
  if (!visit) return "schedule_visit";
  if (visit.status === "SCHEDULED") return "record_visit";
  if (visit.status === "SUBMITTED") return "verify_visit";
  return visit.readyToStart ? "project" : "schedule_visit";
}

const doneCount: Record<Step, number> = { submit_po: 0, work_order: 1, schedule_visit: 2, record_visit: 2, verify_visit: 2, project: 3 };

const DEFAULT_WO_TERMS = `1. This Internal Work Order is issued for execution as per the approved scope of works and reference drawings.
2. All works shall comply with STARFAB quality, safety (HSE) and workmanship standards.
3. Any variation/additional work beyond the listed scope requires written approval before execution.
4. Materials shall be used as per approved specifications; any substitution needs prior approval.
5. Work duration and completion dates are to be strictly adhered to unless revised in writing.
6. Site handover, access and permits to be coordinated with the client / main contractor.
7. The assigned team shall maintain daily progress records and report to the project in-charge.`;

const ENGINEER_KEYS = ["projectEngineerId", "siteEngineerId", "technicalEngineerId"] as const;

const engineersOf = (wo: any) => Object.fromEntries(ENGINEER_KEYS.map((key) => [key, wo[key] || ""]));

function initialForm(step: Step, item: any, employees: { id: string; fullName: string }[]): Record<string, any> {
  const today = new Date().toISOString().slice(0, 10);
  const wo = item.workOrder;
  if (step === "work_order") {
    return {
      clientName: item.companyName || "",
      projectDetails: item.projectName || item.enquiry?.projectTitle || shortTitle(item.jobScope) || item.subject || "",
      clientPoNumber: item.clientPoNumber || "",
      clientPoUrl: item.clientPoUrl || "",
      poDate: item.clientPoDate ? String(item.clientPoDate).slice(0, 10) : today,
      engineerName: "",
      assignedTo: "",
      scopeOfWorks: item.jobScope || "",
      exclusions: item.scopeExcludes || "",
      siteLocation: item.enquiry?.address || item.enquiry?.location || "",
      paymentTerm: item.paymentTerms || "",
      commenceDate: today,
      completionDate: "",
      terms: item.termsConditions || DEFAULT_WO_TERMS,
      termsFileUrl: "",
      workLines: [{ description: item.subject || item.projectName || "", qty: "1", uom: "LOT", duration: "", completionDate: "" }],
    };
  }
  if (step === "schedule_visit") {
    const lead = employees.find((p) => (wo.projectEngineerId ? p.id === wo.projectEngineerId : p.fullName === wo.engineerName));
    return { ...engineersOf(wo), projectEngineerId: lead?.id || "", scheduledAt: today, visitorName: lead?.fullName || wo.assignedTo || "" };
  }
  if (step === "record_visit" || step === "verify_visit") {
    // A report that was sent back opens with what was written.
    const visit = wo.siteVisits[0];
    const saved = splitTranscript(visit.findings);
    return {
      visitedAt: visit.visitedAt ? String(visit.visitedAt).slice(0, 10) : today,
      readyToStart: visit.readyToStart === true ? "yes" : visit.readyToStart === false ? "no" : "",
      findings: saved.description, measurements: visit.measurements || "", siteConditions: visit.siteConditions || "",
      scopeOfWorks: visit.scopeOfWorks || wo.scopeOfWorks || "", files: visit.files || [], language: saved.language, spoken: saved.spoken,
    };
  }
  const visited = (wo.siteVisits || []).find((v: any) => v.status === "COMPLETED")?.scopeOfWorks;
  const start = wo.commenceDate ? formatDate(wo.commenceDate) : today;
  const due = wo.completionDate ? formatDate(wo.completionDate) : "";
  const name = shortTitle(wo.projectDetails) || item.projectName || item.enquiry?.projectTitle || item.subject || `${item.companyName}, ${item.quoteNo}`;
  return {
    name,
    jobType: "PROJECT",
    siteLocation: wo.siteLocation || "",
    scopeOfWorks: visited || wo.scopeOfWorks || item.jobScope || "",
    startDate: start,
    dueDate: due,
    materials: "",
    materialList: null,
    activities: firstPlan(wo.workLines, name, start, due),
    materialsChecked: false,
    labourChecked: false,
    scheduleChecked: false,
    team: [],
    ...engineersOf(wo),
  };
}

const TITLES: Record<Step, string> = {
  submit_po: "Submit the client's PO",
  work_order: "Start Work Order",
  schedule_visit: "Assign site visit",
  record_visit: "Fill in the visit report",
  verify_visit: "Verify the visit report",
  project: "Start project initiation",
};

export interface HandoverRights { isEngineer: boolean; canCreate: boolean; canEdit: boolean; canCreateProject: boolean }

const mayDo = (step: Step, r: HandoverRights) => (step === "record_visit" ? r.canEdit : step === "work_order" ? r.canCreate : step === "project" ? r.canCreateProject || r.isEngineer : r.canCreateProject);

/** The next button of a job, the same in every tab. Null when somebody else is next. */
export function jobAction(item: any, r: HandoverRights): { label: string; kind: "form" | "date" | "crm" | "choose" } | null {
  if (item.choices?.length) return r.canCreateProject ? { label: "Choose the real PO", kind: "choose" } : null;
  const step = nextStep(item);
  if (step === "submit_po") return r.canCreateProject ? { label: "Submit PO in CRM & Sales", kind: "crm" } : null;
  const waitsFor = step === "record_visit" && dateWaitsFor(item.workOrder.siteVisits[0]);
  if (waitsFor && r.isEngineer) return waitsFor === "VISITOR" ? { label: "Answer the visit date", kind: "date" } : null;
  if (waitsFor === "OFFICE" && r.canCreateProject) return { label: "Answer the visit date", kind: "date" };
  if (!mayDo(step, r)) return null;
  return { label: step === "record_visit" && !r.isEngineer ? "Record visit" : TITLES[step], kind: "form" };
}

/** Which engineers get an email about their new work, and who can't because no address is saved. */
function emailNote(res: { emailed?: number; noAddress?: string[] }): string {
  return [
    res.emailed ? `${res.emailed} ${res.emailed === 1 ? "engineer gets" : "engineers get"} an email.` : "",
    res.noAddress?.length ? `No email address is saved for ${res.noAddress.join(", ")}.` : "",
  ].filter(Boolean).join(" ");
}

export function PoHandover({
  items,
  waiting,
  employees,
  isEngineer,
  canCreate,
  canEdit,
  canCreateProject,
  canChoosePo,
  base,
  focusId,
  listed,
  request,
  apiFetch,
  reload,
  onDocuments,
  onDone,
}: {
  items: any[];
  /** Sent quotations whose PO is not in or not verified yet. */
  waiting: any[];
  /** A Project Engineer, who answers dates, reports the visit and creates the job order. */
  isEngineer: boolean;
  onDocuments: (workOrderId: string) => void;
  employees: { id: string; fullName: string; designation: string }[];
  canCreate: boolean;
  canEdit: boolean;
  canCreateProject: boolean;
  canChoosePo: boolean;
  base: string;
  focusId: string | null;
  /** False on the other tabs, which only use the forms of this one. */
  listed: boolean;
  /** A next button on another tab: the job whose form opens over that tab. */
  request: { id: string; at: number } | null;
  apiFetch: Api;
  reload: () => Promise<any>;
  onDone: (message: string) => void;
}) {
  // A link with the PO in the address leads straight into its form.
  const [asked] = useState<any>(() => {
    const po = canCreate && new URLSearchParams(window.location.search).get("po");
    return items.find((i) => i.id === po && i.clientPoNumber && !i.workOrder && !i.choices?.length) ?? null;
  });
  const [active, setActive] = useState<{ step: Step; item: any } | null>(() => asked && { step: nextStep(asked), item: asked });
  const [form, setForm] = useState<Record<string, any>>(() => (asked ? initialForm(nextStep(asked), asked, employees) : {}));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [sendingBack, setSendingBack] = useState(false);
  const [people, setPeople] = useState<{ employees: any[]; busy: any[] } | null>(null);
  const [job, setJob] = useState<any>(null);

  // Once opened, the address no longer asks for it, so closing the form keeps it closed.
  useEffect(() => {
    if (asked) window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  }, [asked]);

  const set = (key: string) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const handlePointEnter = (key: string) => (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey) return;
    const el = e.currentTarget;
    const val = el.value;
    const start = el.selectionStart ?? val.length;
    const end = el.selectionEnd ?? val.length;
    const before = val.slice(0, start);
    const after = val.slice(end);
    const lineStart = before.lastIndexOf("\n") + 1;
    const currentLine = before.slice(lineStart);

    const numMatch = currentLine.match(/^(\s*)(\d+)\.\s*(.*)$/);
    const bulletMatch = currentLine.match(/^(\s*[-*•])\s*(.*)$/);

    e.preventDefault();

    let nextValue = val;
    let nextCursor = start;

    if (numMatch) {
      const [, indent, numStr, rest] = numMatch;
      if (!rest.trim()) {
        nextValue = val.slice(0, lineStart) + after;
        nextCursor = lineStart;
      } else {
        const insert = `\n${indent}${Number(numStr) + 1}. `;
        nextValue = before + insert + after;
        nextCursor = before.length + insert.length;
      }
    } else if (bulletMatch) {
      const [, bullet, rest] = bulletMatch;
      if (!rest.trim()) {
        nextValue = val.slice(0, lineStart) + after;
        nextCursor = lineStart;
      } else {
        const insert = `\n${bullet} `;
        nextValue = before + insert + after;
        nextCursor = before.length + insert.length;
      }
    } else if (currentLine.trim()) {
      const needsFirstNum = lineStart === 0 && !/^\s*\d+\.\s/.test(currentLine);
      const prefix = needsFirstNum ? "1. " : "";
      const numberedBefore = before.slice(0, lineStart) + prefix + currentLine;
      const existingNums = numberedBefore.match(/^\s*\d+\./gm) || [];
      const nextNum = existingNums.length + 1;
      const insert = `\n${nextNum}. `;
      nextValue = numberedBefore + insert + after;
      nextCursor = numberedBefore.length + insert.length;
    } else {
      const existingNums = before.match(/^\s*\d+\./gm) || [];
      const nextNum = existingNums.length + 1;
      const insert = `${nextNum}. `;
      nextValue = before + insert + after;
      nextCursor = before.length + insert.length;
    }

    setForm((f) => ({ ...f, [key]: nextValue }));
    requestAnimationFrame(() => {
      el.setSelectionRange(nextCursor, nextCursor);
    });
  };

  function open(item: any, step = nextStep(item)) {
    setForm(initialForm(step, item, employees));
    setError("");
    setActive({ step, item });
    if (step !== "project") return;
    // Who is free, and what the BOR asks for.
    setPeople(null);
    setJob(null);
    apiFetch("/api/v1/site-work").then(setPeople).catch(() => setPeople({ employees: [], busy: [] }));
    apiFetch(`/api/v1/projects/documents?workOrderId=${encodeURIComponent(item.workOrder.id)}`).then((d) => {
      setJob(d.job ?? {});
    }).catch(() => setJob({}));
  }

  const rights = { isEngineer, canCreate, canEdit, canCreateProject };
  const allowed = (step: Step) => mayDo(step, rights);

  useEffect(() => {
    const wanted = request && items.find((i) => i.id === request.id);
    if (wanted) open(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each press of a button
  }, [request]);

  async function answerDate(visitId: string, answer: { accept: boolean; date?: string; reason?: string }) {
    try {
      await apiFetch("/api/v1/projects", { method: "PATCH", body: JSON.stringify({ entity: "site_visit_date", id: visitId, ...answer }) });
      await reload();
      setNote("");
      return true;
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not save. Try again.");
      return false;
    }
  }

  async function verifyVisit(visitId: string, approve: boolean, reason?: string) {
    setBusy(true);
    setError("");
    try {
      await apiFetch("/api/v1/projects", { method: "PATCH", body: JSON.stringify({ entity: "site_visit_verify", id: visitId, approve, reason }) });
      await reload();
      setActive(null);
      setSendingBack(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!active) return;
    const { step, item } = active;
    const wo = item.workOrder;
    const planProblem = step === "project" && scheduleProblem(form.activities || []);
    if (planProblem) return setError(planProblem);
    const { language, spoken, ...report } = form;
    // The original words stay under the English text, so a wrong translation can be checked.
    if (step === "record_visit") report.findings = withTranscript(String(report.findings || ""), language || "en", String(spoken || ""));
    const requests: Partial<Record<Step, [string, Record<string, any>]>> = {
      work_order: [
        "POST",
        {
          entity: "po_work_order",
          quotationId: item.id,
          ...form,
          workLines: Array.isArray(form.workLines) ? JSON.stringify(form.workLines) : form.workLines,
        },
      ],
      schedule_visit: ["POST", { entity: "site_visit", workOrderId: wo?.id, ...form }],
      record_visit: ["PATCH", { entity: "site_visit_complete", id: wo?.siteVisits[0]?.id, ...report, readyToStart: form.readyToStart === "yes" }],
      project: ["POST", { entity: "project_from_work_order", workOrderId: wo?.id, ...form, teamFrom: form.startDate, teamTo: form.dueDate,
        initiation: { materialsChecked: form.materialsChecked, labourChecked: form.labourChecked, scheduleChecked: form.scheduleChecked, materials: materials ?? [], activities: form.activities },
      }],
    };
    const request = requests[step];
    if (!request) return;
    const [method, body] = request;
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/api/v1/projects", { method, body: JSON.stringify(body) });
      const fresh = await reload();
      if (step === "project") {
        setActive(null);
        onDone([`${res.projectCode} is initiated.${form.team?.length ? " HR confirms the team." : ""} ${canCreateProject ? "The schedule now waits for approval." : "The Branch Admin now checks the schedule."}`, emailNote(res)].filter(Boolean).join(" "));
        return;
      }
      // Go straight to the next step, except after scheduling: the visit has to happen first.
      const updated = fresh.handover.find((h: any) => h.id === item.id);
      const upcoming = updated && nextStep(updated);
      if (updated && upcoming && step !== "schedule_visit" && step !== "record_visit" && allowed(upcoming)) open(updated, upcoming);
      else setActive(null);
      if (step === "schedule_visit") onDone([`${res.visitNo} is planned. The engineer now accepts the date.`, emailNote(res)].filter(Boolean).join(" "));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (listed && items.length === 0 && waiting.length === 0) {
    return <EmptyState title="No jobs waiting" description="A quotation appears here as soon as it is sent to the client, and stays until its project is initiated." />;
  }

  const step = active?.step;
  const item = active?.item;
  // The BOR's list, until the engineer has chosen something in it.
  const materials: CheckedMaterial[] | null = form.materialList ?? (job && materialsOf(job.bor?.items ?? []));
  return (
    <>
      {listed && <>
      {note && <p role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{note}</p>}
      <div className="space-y-3">
        {waiting.map((w) => (
          <Card key={w.id} className="flex flex-wrap items-start justify-between gap-3 p-4 sm:p-5">
            <div className="min-w-0">
              <p className="text-base font-bold text-slate-900 dark:text-stone-100">{w.companyName}</p>
              <p className="mt-0.5 text-xs text-stone-500 dark:text-zinc-400">
                <span className="font-mono">{[w.quoteNo, ...w.otherQuotes].join(", ")}</span>
                {w.sentAt && <span className="ml-2">Sent {formatDate(w.sentAt)}{w.sentOffline ? ` without email: ${w.sentNote}` : ""}</span>}
              </p>
              <JobCode id={w.id} className="mt-0.5 max-w-none text-xs" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge status="PENDING" label={w.stage} />
              {canCreateProject && <Link href={`${base}/crm#client-po/${w.id}`} className="text-xs font-semibold text-brand-700 hover:underline dark:text-brand-400">Open in CRM &amp; Sales</Link>}
            </div>
          </Card>
        ))}
        {items.map((it) => {
          if (it.choices?.length) return <ChoosePo key={it.id} item={it} canChoose={canChoosePo} apiFetch={apiFetch} reload={reload} />;
          const next = nextStep(it);
          const done = doneCount[next];
          const visit = it.workOrder?.siteVisits[0];
          const action = jobAction(it, rights);
          const details = [
            [it.clientPoNumber || "Not submitted", it.clientPoNumber ? formatDate(it.clientPoDate || it.confirmedAt) : ""],
            it.workOrder && [it.workOrder.iwoNo, it.workOrder.assignedTo || visit?.visitorName || "Nobody assigned"],
            visit && [visit.visitNo, visit.status === "SCHEDULED" ? `${visit.visitorName}, ${formatDate(visit.scheduledAt)}` : visit.status === "SUBMITTED" ? "Report to be verified" : visit.readyToStart ? "Verified, site is ready" : "Verified, site not ready"],
            null,
          ];
          return (
            <Card key={it.id} className={cn("p-4 sm:p-5", it.id === focusId && "border-brand-600 ring-2 ring-brand-500/20 dark:border-brand-400")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-base font-bold text-slate-900 dark:text-stone-100">{it.companyName}</p>
                  <p className="mt-0.5 text-xs text-stone-500 dark:text-zinc-400">
                    <span className="font-mono">{it.quoteNo}</span>
                  </p>
                  <JobCode id={it.id} className="mt-0.5 max-w-none text-xs" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge status={next === "submit_po" ? "PENDING" : "IN_PROGRESS"} label={it.stage} />
                  {it.workOrder && <Button size="sm" variant="secondary" onClick={() => onDocuments(it.workOrder.id)}>Job details</Button>}
                  {action?.kind === "crm" && <Link href={`${base}/crm#client-po/${it.id}`} className="text-xs font-semibold text-brand-700 hover:underline dark:text-brand-400">{action.label}</Link>}
                  {action?.kind === "form" && <Button size="sm" onClick={() => open(it)}>{action.label}</Button>}
                </div>
              </div>
              {visit?.status === "SCHEDULED" && (
                <div className="mt-3 rounded-xl bg-stone-50 p-3 dark:bg-zinc-800/60">
                  <VisitDate id={visit.id} visit={visit} person={visit.visitorName} side={isEngineer ? "VISITOR" : canCreateProject ? "OFFICE" : null} onAnswer={(answer) => answerDate(visit.id, answer)} />
                  {visit.returnReason && <p className="mt-2 text-xs font-semibold text-rose-700 dark:text-rose-300">Report sent back: {visit.returnReason}</p>}
                </div>
              )}
              <ol className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-4">
                {STEPS.map((label, i) => (
                  <li key={label} className={cn("border-t-2 pt-2.5", i < done ? "border-brand-600 dark:border-brand-400" : "border-stone-200 dark:border-zinc-700")}>
                    <p className={cn("flex items-center gap-1.5 text-xs font-bold", i <= done ? "text-slate-900 dark:text-stone-100" : "text-stone-500 dark:text-zinc-400")}>
                      {i < done && <Check className="h-3.5 w-3.5 text-brand-600 dark:text-brand-400" />}
                      {label}
                    </p>
                    {details[i] && (
                      <p className="mt-1 text-xs text-stone-500 dark:text-zinc-400">
                        <span className="font-mono text-slate-700 dark:text-stone-300">{details[i][0]}</span>
                        <br />
                        {details[i][1]}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            </Card>
          );
        })}
      </div>
      </>}

      <Modal open={Boolean(active)} onClose={() => setActive(null)} title={step ? `${TITLES[step]}: ${item.companyName}` : ""} maxWidth={step === "work_order" ? "max-w-4xl" : "max-w-2xl"}>
        {active && (
          <form className="space-y-3" onSubmit={submit}>
            {step === "work_order" && (
              <div className="space-y-4">
                <div className="text-[11px] font-bold uppercase tracking-wide text-brand-700">Project &amp; Order Details</div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Assigned To (free text)"><Input list="handover-people" value={form.assignedTo || ""} onChange={set("assignedTo")} placeholder="Supervisor / team" /></Field>
                  <Field label="Project Engineer">
                    <Select value={form.engineerName || ""} onChange={set("engineerName")}>
                      <option value="">— Select Engineer —</option>
                      {employees.filter((emp) => isEngineerJob(emp.designation)).map((emp) => <option key={emp.id} value={emp.fullName}>{emp.fullName}{emp.designation ? ` (${emp.designation})` : ""}</option>)}
                    </Select>
                  </Field>
                  <Field label="Client PO Document"><Input value={form.clientPoUrl || ""} onChange={set("clientPoUrl")} placeholder="PO file / URL" /></Field>
                </div>
                <div className="grid gap-3 sm:grid-cols-4">
                  <Field label="Client PO Number"><Input value={form.clientPoNumber || ""} onChange={set("clientPoNumber")} /></Field>
                  <Field label="PO Date"><Input type="date" value={form.poDate || ""} onChange={set("poDate")} /></Field>
                  <Field label="Work Commence Date"><Input type="date" value={form.commenceDate || ""} onChange={set("commenceDate")} /></Field>
                  <Field label="Completion Date"><Input type="date" min={form.commenceDate} value={form.completionDate || ""} onChange={set("completionDate")} /></Field>
                </div>

                <div className="text-[11px] font-bold uppercase tracking-wide text-brand-700">Client &amp; Site</div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Client Details (M/S.)"><Textarea rows={3} value={form.clientName || ""} onChange={set("clientName")} /></Field>
                  <div className="space-y-2">
                    <Field label="Project Details"><Input value={form.projectDetails || ""} onChange={set("projectDetails")} /></Field>
                    <Field label="Site Location"><Input value={form.siteLocation || ""} onChange={set("siteLocation")} /></Field>
                    <Field label="Payment Term"><Input value={form.paymentTerm || ""} onChange={set("paymentTerm")} /></Field>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-brand-700">Description of Works (No Rates — Internal Order)</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setForm((f) => ({ ...f, workLines: [...(f.workLines || []), { description: "", qty: "1", uom: "LOT", duration: "", completionDate: "" }] }))}
                    >
                      + Add Row
                    </Button>
                  </div>
                  <div className="space-y-1.5">
                    {(form.workLines || []).map((ln: any, idx: number) => (
                      <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                        <span className="col-span-1 text-center text-xs font-mono text-slate-500">{idx + 1}</span>
                        <Input className="col-span-4" placeholder="Description of Works" value={ln.description || ""} onChange={(e) => { const next = [...(form.workLines || [])]; next[idx] = { ...ln, description: e.target.value }; setForm((f) => ({ ...f, workLines: next })); }} />
                        <Input className="col-span-1" placeholder="Qty" value={ln.qty || ""} onChange={(e) => { const next = [...(form.workLines || [])]; next[idx] = { ...ln, qty: e.target.value }; setForm((f) => ({ ...f, workLines: next })); }} />
                        <Input className="col-span-2" placeholder="UOM" value={ln.uom || ""} onChange={(e) => { const next = [...(form.workLines || [])]; next[idx] = { ...ln, uom: e.target.value }; setForm((f) => ({ ...f, workLines: next })); }} />
                        <Input className="col-span-2" placeholder="Duration" value={ln.duration || ""} onChange={(e) => { const next = [...(form.workLines || [])]; next[idx] = { ...ln, duration: e.target.value }; setForm((f) => ({ ...f, workLines: next })); }} />
                        <Input className="col-span-2" type="date" value={ln.completionDate || ""} onChange={(e) => { const next = [...(form.workLines || [])]; next[idx] = { ...ln, completionDate: e.target.value }; setForm((f) => ({ ...f, workLines: next })); }} />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="text-[11px] font-bold uppercase tracking-wide text-brand-700">Scope, Exclusions &amp; Terms</div>
                <Field label="Scope of Works" required><Textarea required rows={3} value={form.scopeOfWorks || ""} onChange={set("scopeOfWorks")} onKeyDown={handlePointEnter("scopeOfWorks")} placeholder="Press Enter to auto-number point by point (1. 2. 3...)" /></Field>
                <Field label="Work Exclusions"><Textarea rows={2} value={form.exclusions || ""} onChange={set("exclusions")} onKeyDown={handlePointEnter("exclusions")} placeholder="Press Enter to auto-number point by point (1. 2. 3...)" /></Field>
                <Field label="Terms and Conditions"><Textarea rows={4} value={form.terms || ""} onChange={set("terms")} onKeyDown={handlePointEnter("terms")} /></Field>
                <Field label="Client Terms &amp; Conditions Attachment (Optional)"><Input value={form.termsFileUrl || ""} onChange={set("termsFileUrl")} placeholder="Attachment filename or URL" /></Field>
              </div>
            )}
            {step === "schedule_visit" && (
              <>
                {item.workOrder.siteVisits[0]?.readyToStart === false && (
                  <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Last visit: site not ready. {splitTranscript(item.workOrder.siteVisits[0].findings).description}</p>
                )}
                {employees.length === 0 ? <NoEmployees base={base} /> : (
                  <EngineerFields
                    form={form}
                    employees={employees}
                    onChange={(key, value) => {
                      // The project engineer makes the visit, unless somebody else was typed in.
                      const name = (id: string) => employees.find((p) => p.id === id)?.fullName || "";
                      setForm((f) => ({ ...f, [key]: value, ...(key === "projectEngineerId" && (!f.visitorName || f.visitorName === name(f.projectEngineerId)) ? { visitorName: name(value) } : {}) }));
                    }}
                    required
                  />
                )}
                <p className="text-sm text-stone-600 dark:text-zinc-400">When you save, the engineers get the work order, site report and drawings without prices. The Accountant gets everything.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Who will visit" required><Input required minLength={2} list="handover-people" value={form.visitorName} onChange={set("visitorName")} /></Field>
                  <Field label="Visit date" required><Input required type="date" value={form.scheduledAt} onChange={set("scheduledAt")} /></Field>
                </div>
                <Field label="Notes for the visitor"><Textarea rows={2} value={form.notes || ""} onChange={set("notes")} /></Field>
              </>
            )}
            {step === "record_visit" && (
              <>
                <Field label="Scope of work as found on site"><Textarea rows={3} value={form.scopeOfWorks || ""} onChange={set("scopeOfWorks")} /></Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Visited on" required><Input required type="date" value={form.visitedAt} onChange={set("visitedAt")} /></Field>
                  <Field label="Is the site ready to start?" required>
                    <Select required value={form.readyToStart} onChange={set("readyToStart")}>
                      <option value="">Choose</option>
                      <option value="yes">Yes, ready to start</option>
                      <option value="no">No, another visit is needed</option>
                    </Select>
                  </Field>
                </div>
                <VoicePanel
                  language={form.language || "en"}
                  onLanguage={(language) => setForm((f) => ({ ...f, language }))}
                  original={form.spoken || ""}
                  onOriginal={(change) => setForm((f) => ({ ...f, spoken: change(f.spoken || "") }))}
                  english={form.findings || ""}
                  onEnglish={(change) => setForm((f) => ({ ...f, findings: change(f.findings || "") }))}
                  onSound={(file) => setForm((f) => ({ ...f, files: [...(f.files || []), file] }))}
                  englishLabel="Description of the site, in English"
                  required
                  rows={4}
                  apiFetch={apiFetch}
                />
                <Field label="Measurements"><Textarea rows={2} value={form.measurements || ""} onChange={set("measurements")} /></Field>
                <Field label="Site conditions"><Textarea rows={2} value={form.siteConditions || ""} onChange={set("siteConditions")} /></Field>
                <p className="text-sm font-bold text-slate-900 dark:text-stone-100">Photos, videos and documents</p>
                <VisitFiles files={form.files || []} onChange={(change) => setForm((f) => ({ ...f, files: change(f.files || []) }))} />
                {isEngineer && <p className="text-sm text-stone-600 dark:text-zinc-400">The Branch Admin verifies your report. After that you check materials, labour and schedule and start the project.</p>}
              </>
            )}
            {step === "project" && (
              <>
                <Field label="Project name" required><Input required minLength={2} value={form.name} onChange={set("name")} /></Field>
                <Field label="Scope of work"><Textarea rows={3} value={form.scopeOfWorks || ""} onChange={set("scopeOfWorks")} /></Field>
                <p className="-mt-2 text-xs text-stone-600 dark:text-zinc-400">A change here is also saved in the work order.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Type">
                    <Select value={form.jobType} onChange={set("jobType")}>
                      <option value="PROJECT">Project</option>
                      <option value="JOBCARD">Jobcard (Maintenance)</option>
                      <option value="AMC">AMC Contract</option>
                    </Select>
                  </Field>
                  <Field label="Site"><Input value={form.siteLocation} onChange={set("siteLocation")} /></Field>
                  <Field label="Start date"><Input type="date" value={form.startDate} onChange={set("startDate")} /></Field>
                  <Field label="Due date"><Input type="date" min={form.startDate} value={form.dueDate} onChange={set("dueDate")} /></Field>
                </div>
                {!isEngineer && (employees.length === 0 ? <NoEmployees base={base} /> : (
                  <EngineerFields form={form} employees={employees} onChange={(key, value) => setForm((f) => ({ ...f, [key]: value }))} required />
                ))}
                <CheckSection number={1} title="Materials">
                  {!materials ? <Skeleton className="h-16 w-full" /> : <MaterialCheck materials={materials} onChange={(materialList: CheckedMaterial[]) => setForm((f) => ({ ...f, materialList }))} />}
                  <Field label="Other materials and equipment"><Textarea rows={2} value={form.materials || ""} onChange={set("materials")} /></Field>
                  <Checked label="I checked the materials" checked={Boolean(form.materialsChecked)} onChange={(materialsChecked) => setForm((f) => ({ ...f, materialsChecked }))} />
                </CheckSection>
                <CheckSection number={2} title="Labour">
                  {job?.bor?.items.some(isLabour) && <BorItems bor={{ borNo: job.bor.borNo, items: job.bor.items.filter(isLabour) }} />}
                  <p className="text-xs text-stone-600 dark:text-zinc-400">Choose the team from HR&apos;s employees for the days between start and due date{form.team?.length ? `: ${form.team.length} chosen` : ""}. HR confirms them. You can also ask for people later.</p>
                  {!people ? <Skeleton className="h-20 w-full" /> : !form.startDate || !form.dueDate ? <p className="text-sm text-stone-600 dark:text-zinc-400">Fill in the start and due date first.</p> : (
                    <PeoplePicker employees={people.employees} busy={people.busy} from={form.startDate} to={form.dueDate} chosen={form.team || []} onChange={(team) => setForm((f) => ({ ...f, team }))} />
                  )}
                  <Checked label="I checked the labour" checked={Boolean(form.labourChecked)} onChange={(labourChecked) => setForm((f) => ({ ...f, labourChecked }))} />
                </CheckSection>
                <CheckSection number={3} title="Schedule of work">
                  <PlanRows activities={form.activities || []} onChange={(activities) => setForm((f) => ({ ...f, activities }))} />
                  <Checked label="I checked the schedule" checked={Boolean(form.scheduleChecked)} onChange={(scheduleChecked) => setForm((f) => ({ ...f, scheduleChecked }))} />
                </CheckSection>
              </>
            )}
            {step === "verify_visit" && <VisitReport visit={item.workOrder.siteVisits[0]} />}
            {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
            {step !== "verify_visit" && <FormDraft key={`${active.step}-${item.id}`} id={`handover-${active.step}-${item.id}`} value={form} onChange={(draft: Record<string, any>) => setForm((f) => ({ ...f, ...draft }))} />}
            <div className="flex justify-end gap-2">
              {step === "verify_visit" ? (
                <>
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => setSendingBack(true)}>Send back</Button>
                  <Button type="button" disabled={busy} onClick={() => verifyVisit(item.workOrder.siteVisits[0].id, true)}>{busy ? "Saving" : "Verify"}</Button>
                </>
              ) : (
                <>
                  <Button type="button" variant="secondary" onClick={() => setActive(null)}>Cancel</Button>
                  <Button type="submit" disabled={busy}>{busy ? "Saving" : step === "record_visit" ? (isEngineer ? "Submit report" : "Save report") : step === "project" ? "Confirm and start the project" : TITLES[active.step]}</Button>
                </>
              )}
            </div>
            <datalist id="handover-people">{employees.filter((p) => isVisitingJob(p.designation) || isEngineerJob(p.designation)).map((p) => <option key={p.id} value={p.fullName}>{p.designation}</option>)}</datalist>
          </form>
        )}
      </Modal>
      {sendingBack && active && (
        <ReasonDialog id={`visit-${item.workOrder.siteVisits[0].id}`} title="Send the visit report back" label="What has to change" confirmLabel="Send back" onClose={() => setSendingBack(false)} onConfirm={(reason) => verifyVisit(item.workOrder.siteVisits[0].id, false, reason)} />
      )}
    </>
  );
}

/** A job with several received POs: the person says which one is real, and the job goes on with that one. */
function ChoosePo({ item, canChoose, apiFetch, reload }: { item: any; canChoose: boolean; apiFetch: Api; reload: () => Promise<any> }) {
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const quote = item.choices.find((c: any) => c.id === chosen);
  return (
    <Card className="space-y-3 p-4 sm:p-5">
      <div>
        <p className="text-base font-bold text-slate-900 dark:text-stone-100">{item.companyName}</p>
        <JobCode id={item.id} className="mt-0.5 max-w-none text-xs" />
        <p className="mt-0.5 text-sm text-stone-600 dark:text-zinc-400">
          {item.choices.length} quotations of this job are marked as PO received. {canChoose ? "Choose the one the client really ordered. The others stay on record as not selected." : "The Manager has to choose the real one before the work order."}
        </p>
      </div>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await apiFetch("/api/v1/crm", { method: "PATCH", body: JSON.stringify({ entity: "po_choose", id: chosen }) });
            await reload();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not save. Try again.");
            setBusy(false);
          }
        }}
      >
        <div className="space-y-1.5">
          {item.choices.map((c: any) => (
            <label key={c.id} className={cn("flex items-center gap-2.5 rounded-lg border p-2.5 text-xs", chosen === c.id ? "border-brand-600" : "border-stone-200 dark:border-zinc-700", canChoose && "cursor-pointer")}>
              {canChoose && <input type="radio" name={`po-${item.id}`} required className="accent-brand-600" checked={chosen === c.id} onChange={() => setChosen(c.id)} />}
              <span className="font-mono font-bold text-slate-900 dark:text-stone-100">{c.quoteNo}</span>
              <span className="min-w-0 flex-1 truncate text-stone-600 dark:text-zinc-400">{c.subject}</span>
              <span className="text-stone-600 dark:text-zinc-400">{c.clientPoNumber || "No PO number"}</span>
              {typeof c.grandTotal === "number" && <span className="font-semibold text-slate-900 dark:text-stone-100">{formatMoney(c.grandTotal, "")}</span>}
            </label>
          ))}
        </div>
        {canChoose && quote && !quote.clientPoNumber && <p className="text-sm text-stone-600 dark:text-zinc-400">Its PO was never submitted. You upload it in the next step.</p>}
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {canChoose && <Button type="submit" size="sm" disabled={busy || !chosen}>{busy ? "Saving" : "Use this PO"}</Button>}
      </form>
    </Card>
  );
}

function CheckSection({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3 rounded-2xl border border-stone-200 p-4 dark:border-zinc-700">
      <legend className="px-1 text-sm font-bold text-slate-900 dark:text-stone-100">{number}. {title}</legend>
      {children}
    </fieldset>
  );
}

const NoEmployees = ({ base }: { base: string }) => (
  <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
    Add your engineers in <Link href={`${base}/workforce`} className="font-bold underline">Workforce</Link> first, then assign them here.
  </p>
);

export function EngineerFields({
  form,
  employees,
  onChange,
  required = false,
}: {
  form: Record<string, any>;
  employees: { id: string; fullName: string; designation: string }[];
  onChange: (key: string, value: string) => void;
  required?: boolean;
}) {
  const engineerList = employees.filter((p) => isEngineerJob(p.designation) || Object.values(form).includes(p.id));
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {([
        ["projectEngineerId", "Project engineer"],
        ["siteEngineerId", "Site engineer"],
        ["technicalEngineerId", "Technical engineer"],
      ] as const).map(([key, label]) => (
        <Field key={key} label={label} required={required}>
          <Select required={required} value={form[key] || ""} onChange={(e) => onChange(key, e.target.value)}>
            <option value="">Choose</option>
            {engineerList.map((p) => <option key={p.id} value={p.id}>{p.fullName} ({p.designation})</option>)}
          </Select>
        </Field>
      ))}
    </div>
  );
}
