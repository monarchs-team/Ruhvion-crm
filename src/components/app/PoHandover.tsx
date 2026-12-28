"use client";

import { useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import { Button, Card, EmptyState, Field, Input, Modal, Select, Textarea } from "@/components/ui/primitives";

type Api = (url: string, init?: RequestInit) => Promise<any>;
type Step = "work_order" | "schedule_visit" | "record_visit" | "project";

const STEPS = ["PO received", "Work order", "Site visit", "Project"];

/** The next thing to do for a received PO, worked out from what exists already. */
function nextStep(item: any): Step {
  if (!item.workOrder) return "work_order";
  const visit = item.workOrder.siteVisits[0];
  if (!visit) return "schedule_visit";
  if (visit.status === "SCHEDULED") return "record_visit";
  return visit.readyToStart ? "project" : "schedule_visit";
}

const doneCount: Record<Step, number> = { work_order: 1, schedule_visit: 2, record_visit: 2, project: 3 };

function initialForm(step: Step, item: any): Record<string, any> {
  const today = new Date().toISOString().slice(0, 10);
  const wo = item.workOrder;
  if (step === "work_order") {
    return {
      scopeOfWorks: item.scopeIncludes || item.enquiry?.scopeOfWorks || "",
      exclusions: item.scopeExcludes || "",
      siteLocation: item.enquiry?.address || item.enquiry?.location || "",
      paymentTerm: item.paymentTerms || "",
      commenceDate: today,
    };
  }
  if (step === "schedule_visit") return { scheduledAt: today, visitorName: wo.assignedTo || "" };
  if (step === "record_visit") return { visitedAt: today, readyToStart: "" };
  return {
    name: item.projectName || item.enquiry?.projectTitle || item.subject || `${item.companyName}, ${item.quoteNo}`,
    jobType: "PROJECT",
    siteLocation: wo.siteLocation || "",
    startDate: wo.commenceDate ? formatDate(wo.commenceDate) : today,
    dueDate: wo.completionDate ? formatDate(wo.completionDate) : "",
  };
}

const TITLES: Record<Step, string> = {
  work_order: "Create first work order",
  schedule_visit: "Schedule site visit",
  record_visit: "Record site visit",
  project: "Create project",
};

export function PoHandover({
  items,
  employees,
  canCreate,
  canEdit,
  canCreateProject,
  base,
  focusId,
  apiFetch,
  reload,
  onDone,
}: {
  items: any[];
  employees: { id: string; fullName: string; designation: string }[];
  canCreate: boolean;
  canEdit: boolean;
  canCreateProject: boolean;
  base: string;
  focusId: string | null;
  apiFetch: Api;
  reload: () => Promise<any>;
  onDone: (message: string) => void;
}) {
  const [active, setActive] = useState<{ step: Step; item: any } | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const set = (key: string) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  function open(item: any, step = nextStep(item)) {
    setForm(initialForm(step, item));
    setError("");
    setActive({ step, item });
  }

  const allowed = (step: Step) => (step === "record_visit" ? canEdit : step === "project" ? canCreateProject : canCreate);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!active) return;
    const { step, item } = active;
    const wo = item.workOrder;
    const requests: Record<Step, [string, Record<string, any>]> = {
      work_order: ["POST", { entity: "po_work_order", quotationId: item.id, ...form }],
      schedule_visit: ["POST", { entity: "site_visit", workOrderId: wo?.id, ...form }],
      record_visit: ["PATCH", { entity: "site_visit_complete", id: wo?.siteVisits[0]?.id, ...form, readyToStart: form.readyToStart === "yes" }],
      project: ["POST", { entity: "project_from_work_order", workOrderId: wo?.id, ...form }],
    };
    const [method, body] = requests[step];
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/api/v1/projects", { method, body: JSON.stringify(body) });
      const fresh = await reload();
      if (step === "project") {
        setActive(null);
        onDone(`${res.projectCode} created and the three engineers are assigned.`);
        return;
      }
      // Go straight to the next step, except after scheduling: the visit has to happen first.
      const updated = fresh.handover.find((h: any) => h.id === item.id);
      const upcoming = updated && nextStep(updated);
      if (updated && upcoming && step !== "schedule_visit" && allowed(upcoming)) open(updated, upcoming);
      else setActive(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (items.length === 0) {
    return <EmptyState title="No purchase orders waiting" description="When a client PO is marked received in CRM & Sales, it appears here to start its first work order." />;
  }

  const step = active?.step;
  const item = active?.item;
  return (
    <>
      <div className="space-y-3">
        {items.map((it) => {
          const next = nextStep(it);
          const done = doneCount[next];
          const visit = it.workOrder?.siteVisits[0];
          const details = [
            [it.clientPoNumber || "No PO number", formatDate(it.clientPoDate || it.confirmedAt)],
            it.workOrder && [it.workOrder.iwoNo, it.workOrder.assignedTo || "Nobody assigned"],
            visit && [visit.visitNo, visit.status === "SCHEDULED" ? `${visit.visitorName}, ${formatDate(visit.scheduledAt)}` : visit.readyToStart ? "Ready to start" : "Site not ready"],
            null,
          ];
          return (
            <Card key={it.id} className={cn("p-4 sm:p-5", it.id === focusId && "border-brand-600 ring-2 ring-brand-500/20 dark:border-brand-400")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-base font-bold text-slate-900 dark:text-stone-100">{it.companyName}</p>
                  <p className="mt-0.5 text-xs text-stone-500 dark:text-zinc-400">
                    <span className="font-mono">{it.quoteNo}</span>
                    {it.portfolioHash && (
                      <>
                        {" "}
                        <Link href={`${base}/dashboard#portfolio/${it.portfolioHash.slice(1)}`} className="ml-2 font-mono font-bold text-brand-700 hover:underline dark:text-brand-400">
                          {it.portfolioHash}
                        </Link>
                      </>
                    )}
                  </p>
                </div>
                {allowed(next) ? (
                  <Button size="sm" onClick={() => open(it)}>{TITLES[next]}</Button>
                ) : (
                  <span className="text-xs text-stone-500 dark:text-zinc-400">Waiting for: {TITLES[next].toLowerCase()}</span>
                )}
              </div>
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

      <Modal open={Boolean(active)} onClose={() => setActive(null)} title={step ? `${TITLES[step]}: ${item.companyName}` : ""}>
        {active && (
          <form className="space-y-3" onSubmit={submit}>
            {step === "work_order" && (
              <>
                <Field label="Scope of works" required><Textarea required rows={4} value={form.scopeOfWorks} onChange={set("scopeOfWorks")} /></Field>
                <Field label="Exclusions"><Textarea rows={2} value={form.exclusions} onChange={set("exclusions")} /></Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Assigned to"><Input list="handover-people" value={form.assignedTo || ""} onChange={set("assignedTo")} /></Field>
                  <Field label="Site"><Input value={form.siteLocation} onChange={set("siteLocation")} /></Field>
                  <Field label="Start date"><Input type="date" value={form.commenceDate || ""} onChange={set("commenceDate")} /></Field>
                  <Field label="Completion date"><Input type="date" min={form.commenceDate} value={form.completionDate || ""} onChange={set("completionDate")} /></Field>
                </div>
                <Field label="Payment terms"><Input value={form.paymentTerm} onChange={set("paymentTerm")} /></Field>
              </>
            )}
            {step === "schedule_visit" && (
              <>
                {item.workOrder.siteVisits[0]?.readyToStart === false && (
                  <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Last visit: site not ready. {item.workOrder.siteVisits[0].findings}</p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Who will visit" required><Input required minLength={2} list="handover-people" value={form.visitorName} onChange={set("visitorName")} /></Field>
                  <Field label="Visit date" required><Input required type="date" value={form.scheduledAt} onChange={set("scheduledAt")} /></Field>
                </div>
                <Field label="Notes for the visitor"><Textarea rows={2} value={form.notes || ""} onChange={set("notes")} /></Field>
              </>
            )}
            {step === "record_visit" && (
              <>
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
                <Field label="What was found" required><Textarea required minLength={2} rows={3} value={form.findings || ""} onChange={set("findings")} /></Field>
                <Field label="Measurements"><Textarea rows={2} value={form.measurements || ""} onChange={set("measurements")} /></Field>
                <Field label="Site conditions"><Textarea rows={2} value={form.siteConditions || ""} onChange={set("siteConditions")} /></Field>
              </>
            )}
            {step === "project" && (
              <>
                <Field label="Project name" required><Input required minLength={2} value={form.name} onChange={set("name")} /></Field>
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
                {employees.length === 0 ? (
                  <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                    Add your engineers in <Link href={`${base}/workforce`} className="font-bold underline">Workforce</Link> first, then assign them here.
                  </p>
                ) : (
                  <EngineerFields form={form} employees={employees} onChange={(key, value) => setForm((f) => ({ ...f, [key]: value }))} required />
                )}
              </>
            )}
            {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setActive(null)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? "Saving" : TITLES[active.step]}</Button>
            </div>
            <datalist id="handover-people">{employees.map((p) => <option key={p.id} value={p.fullName}>{p.designation}</option>)}</datalist>
          </form>
        )}
      </Modal>
    </>
  );
}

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
            {employees.map((p) => <option key={p.id} value={p.id}>{p.fullName} ({p.designation})</option>)}
          </Select>
        </Field>
      ))}
    </div>
  );
}
