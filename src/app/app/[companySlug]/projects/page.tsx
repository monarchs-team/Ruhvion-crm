"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Eye, FileText, FolderOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { useHashView } from "@/lib/useHashView";
import { useJobCodes } from "@/lib/useJobCodes";
import { useTenantApi } from "@/lib/useTenantApi";
import { usePermissions } from "@/components/app/PermissionsContext";
import { EngineerFields, jobAction, PoHandover } from "@/components/app/PoHandover";
import { splitTranscript } from "@/lib/voice";
import { VisitReport } from "@/components/app/VisitFiles";
import { JobCode, JobLink } from "@/components/app/JobCode";
import { HandoverDocuments } from "@/components/app/HandoverDocuments";
import { ReasonDialog } from "@/components/app/ReasonDialog";
import { ProjectSchedules } from "@/components/app/ProjectSchedules";
import { SiteWork } from "@/components/app/SiteWork";
import { canViewSiteWork } from "@/lib/permissions";
import { CATEGORY_LABELS, COST_CATEGORIES } from "@/lib/projectMoney";
import { AlertBanner, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, PageRecordsSkeleton, Select, Tabs, Textarea } from "@/components/ui/primitives";
import { formatDate, formatMoney } from "@/lib/utils";
import { FormDraft } from "@/components/app/FormDraft";

const TABS = ["handover", "site_visits", "projects", "schedule", "site", "work_orders", "drawings", "variance"] as const;
type TabId = (typeof TABS)[number];

/** Work that had started goes on where it was. Otherwise the project waits to be started. */
const resumeTo = (p: { progressPct: number; schedules: { status: string }[] }) => (p.progressPct > 0 && p.schedules.some((s) => s.status === "ACTIVE") ? "IN_PROGRESS" : "OPEN");

export default function ProjectsPage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { apiFetch } = useTenantApi(companySlug);
  const { can, role, showCosts, showPrices } = usePermissions();
  const [tab, setTab] = useState<TabId | null>(null);
  const [focusPo, setFocusPo] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);
  const [modal, setModal] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<any>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{ entity: string; id: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<{ title: string; confirmLabel: string; payload: Record<string, string>; done: string } | null>(null);
  const [scheduleOf, setScheduleOf] = useState<string | null>(null);
  const [siteOf, setSiteOf] = useState<string | null>(null);
  const [newDates, setNewDates] = useState<{ code: string; finishDate: string } | null>(null);
  const [documentsOf, setDocumentsOf] = useState<string | null>(null);
  const [request, setRequest] = useState<{ id: string; at: number } | null>(null);
  const [report, setReport] = useState<any>(null);
  const jobs = useJobCodes(companySlug);

  const canCreate = can("projects", "create");
  const canEdit = can("projects", "edit");
  const canDelete = can("projects", "delete");
  // A Project Engineer updates progress, visits and drawings; the job itself is set up by managers.
  const canManage = canEdit && role !== "PROJECT_ENGINEER";

  const load = useCallback(async () => {
    const json = await apiFetch("/api/v1/projects");
    setData(json);
    // Open on received POs when any are waiting, or when CRM sent the person here for one.
    const po = new URLSearchParams(window.location.search).get("po");
    setFocusPo(po);
    setTab((t) => t ?? (po || json.handover.length + json.waiting.length > 0 ? "handover" : "projects"));
    return json;
  }, [apiFetch]);

  useEffect(() => {
    load().catch((e) => setFeedback({ type: "error", text: e.message }));
  }, [load]);

  useHashView((view, id) => {
    if (view === "documents") setTab((t) => (t === "handover" ? t : "work_orders"));
    setDocumentsOf(view === "documents" ? id || null : null);
    setScheduleOf(view === "schedule" ? id || null : null);
    setSiteOf(view === "site" ? id || null : null);
    if ((TABS as readonly string[]).includes(view)) setTab(view as TabId);
  });

  // The record leaves the address when it is closed, so the same link opens it again.
  const openInAddress = useCallback((hash: string) => {
    if (hash) window.location.hash = hash;
    else window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);

  async function submit(entity: string, payload: Record<string, any>) {
    setFeedback(null);
    try {
      if (editingId) {
        await apiFetch("/api/v1/projects", { method: "PATCH", body: JSON.stringify({ entity, id: editingId, ...payload }) });
        setFeedback({ type: "success", text: "Updated successfully." });
      } else {
        await apiFetch("/api/v1/projects", { method: "POST", body: JSON.stringify({ entity, ...payload }) });
        setFeedback({ type: "success", text: "Created successfully." });
      }
      setModal(null);
      setEditingId(null);
      setForm({});
      await load();
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Failed to save" });
    }
  }

  async function patch(payload: Record<string, any>, text?: string) {
    setFeedback(null);
    try {
      await apiFetch("/api/v1/projects", { method: "PATCH", body: JSON.stringify(payload) });
      await load();
      if (text) setFeedback({ type: "success", text });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Update failed" });
    }
  }

  async function confirmDelete() {
    if (!confirm) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/projects?entity=${encodeURIComponent(confirm.entity)}&id=${encodeURIComponent(confirm.id)}`, { method: "DELETE" });
      setConfirm(null);
      await load();
      setFeedback({ type: "success", text: "Record deleted successfully." });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Delete failed" });
    } finally {
      setBusy(false);
    }
  }

  /** The whole job of a work order: a pop-up over this page. */
  function portfolioOf(w: any) {
    const code = jobs.codes[w.id] ?? jobs.codes[w.projectId];
    if (!jobs.canOpen) return null;
    if (!code) return <span className="px-2 text-[11px] text-slate-500">No portfolio: made without an enquiry or PO</span>;
    return (
      <JobLink code={code} className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-100">
        <FolderOpen className="h-3 w-3" /> Portfolio
      </JobLink>
    );
  }

  const rights = { isEngineer: role === "PROJECT_ENGINEER", canCreate: canCreate && role !== "PROJECT_ENGINEER", canEdit, canCreateProject: Boolean(data?.canCreateFromPo) };

  /** The next button of a job before its project exists. The form opens here, over the tab the person is on. */
  function jobButton(job: any) {
    const action = jobAction(job, rights);
    if (!action) return null;
    if (action.kind === "crm") return <Link href={`/app/${companySlug}/crm#client-po/${job.id}`} className="px-2 text-xs font-semibold text-brand-700 hover:underline">{action.label}</Link>;
    return (
      <Button size="sm" onClick={() => {
        if (action.kind === "form") return setRequest({ id: job.id, at: Date.now() });
        setFocusPo(job.id);
        setTab("handover");
      }}>{action.label}</Button>
    );
  }

  /** The next button of a project: what this person does now, and where. */
  function projectButton(p: any) {
    return p?.next && <Button size="sm" onClick={() => openInAddress(`${p.next.view}/${p.id}`)}>{p.next.label}</Button>;
  }

  /** The next button of a work order or site visit, through the job or project it belongs to. */
  function nextOf(workOrderId: string, projectId: string | null) {
    if (projectId) return projectButton(data.projects.find((p: any) => p.id === projectId));
    const job = data.handover.find((h: any) => h.workOrder?.id === workOrderId);
    return job ? jobButton(job) : <span className="px-2 text-[11px] text-slate-500">No client PO is linked, so nothing follows</span>;
  }

  /** Jobs that have not reached a tab yet, with where they stand and their next button. */
  function notHereYet(jobs: any[], projects: any[] = []) {
    if (jobs.length + projects.length === 0) return null;
    const row = (id: string, name: string, number: string, stage: string, button: React.ReactNode) => (
      <li key={id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900 dark:text-stone-100">{name}</p>
          <p className="font-mono text-xs text-slate-500">{number}</p>
          <JobCode id={id} className="max-w-none text-xs" />
        </div>
        <div className="flex flex-wrap items-center gap-2"><Badge status="PENDING" label={stage} />{button}</div>
      </li>
    );
    return (
      <Card className="p-4">
        <p className="text-sm font-bold text-slate-900 dark:text-stone-100">On the way here</p>
        <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
          {jobs.map((j) => row(j.id, j.companyName, j.workOrder?.iwoNo || j.quoteNo, j.stage, jobButton(j)))}
          {projects.map((p) => row(p.id, p.name, p.projectCode, p.stage, projectButton(p)))}
        </ul>
      </Card>
    );
  }

  if (!data || !tab) return <PageRecordsSkeleton kpiCount={4} tabsCount={4} rows={7} columns={6} />;

  // Only the newest visit of a work order leads on. The ones before it are history.
  const isLatest = (v: any) => v.status !== "CANCELLED" && v.id === data.siteVisits.filter((x: any) => x.workOrderId === v.workOrderId && x.status !== "CANCELLED").sort((a: any, b: any) => (a.createdAt < b.createdAt ? 1 : -1))[0]?.id;
  const openProjects = data.projects.filter((p: any) => !["COMPLETED", "CANCELLED"].includes(p.status));
  const beforeSite = openProjects.filter((p: any) => p.status === "OPEN" && p.schedules.length === 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Projects & Operations"
        subtitle="Projects, jobcards, schedules, work orders, drawings & live cost analysis"
        actions={
          canCreate && tab === "drawings" && (
            <Button size="sm" onClick={() => { setEditingId(null); setForm({}); setModal("drawing"); }}>
              <Plus className="h-3.5 w-3.5" /> New Drawing
            </Button>
          )
        }
      />

      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />

      <Tabs
        active={tab}
        onChange={(id) => setTab(id as TabId)}
        tabs={[
          { id: "handover", label: "Client POs", count: data.handover.length + data.waiting.length },
          { id: "work_orders", label: "Work Orders (IWO)", count: data.workOrders.length },
          { id: "site_visits", label: "Site Visits", count: data.siteVisits.length },
          { id: "projects", label: "Projects & Jobcards", count: data.projects.length },
          { id: "schedule", label: "Readiness & Schedule", count: openProjects.length },
          ...(canViewSiteWork(role) ? [{ id: "site", label: "Site Work", count: openProjects.length - beforeSite.length }] : []),
          { id: "drawings", label: "Drawings", count: data.drawings.length },
          ...(showCosts ? [{ id: "variance", label: "Cost Variance", count: data.projects.length }] : []),
        ]}
      />

      {/* Also there on the other tabs, so a next button opens its form over the tab it is on. */}
      <PoHandover
          listed={tab === "handover"}
          request={request}
          items={data.handover}
          waiting={data.waiting}
          isEngineer={role === "PROJECT_ENGINEER"}
          onDocuments={(id) => openInAddress(`documents/${id}`)}
          employees={data.employees}
          canCreate={canCreate && role !== "PROJECT_ENGINEER"}
          canEdit={canEdit}
          canCreateProject={data.canCreateFromPo}
          canChoosePo={data.canChoosePo}
          base={`/app/${companySlug}`}
          focusId={focusPo}
          apiFetch={apiFetch}
          reload={load}
          onDone={(text) => setFeedback({ type: "success", text })}
        />

      {tab === "site_visits" && notHereYet(data.handover.filter((h: any) => !h.workOrder?.siteVisits.length))}
      {tab === "work_orders" && notHereYet(data.handover.filter((h: any) => !h.workOrder))}
      {["projects", "schedule"].includes(tab) && notHereYet(data.handover)}
      {tab === "site" && notHereYet(data.handover, beforeSite)}

      {tab === "schedule" && (
        <ProjectSchedules
          apiFetch={apiFetch}
          openId={scheduleOf}
          newDates={newDates}
          onOpen={(id) => { if (!id) setNewDates(null); setScheduleOf(id); openInAddress(id ? `schedule/${id}` : ""); }}
          onChanged={(text) => { setFeedback({ type: "success", text }); load().catch(() => {}); }}
        />
      )}

      {tab === "site" && canViewSiteWork(role) && (
        <SiteWork
          apiFetch={apiFetch}
          openId={siteOf}
          onOpen={(id) => { setSiteOf(id); openInAddress(id ? `site/${id}` : ""); }}
          onChanged={(text) => { setFeedback({ type: "success", text }); load().catch(() => {}); }}
          onNewDates={(id, code, finishDate) => { setNewDates({ code, finishDate }); openInAddress(`schedule/${id}`); }}
        />
      )}

      <HandoverDocuments workOrderId={documentsOf} base={`/app/${companySlug}`} apiFetch={apiFetch} onClose={() => { setDocumentsOf(null); openInAddress(""); }} />

      {tab === "site_visits" && (
        <Card className="p-4 overflow-x-auto">
          {data.siteVisits.length === 0 ? <EmptyState title="No site visits yet" description="Schedule the first one from Received POs, after its work order is created." /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Visit No</th><th className="py-2 pr-3">Work order</th><th className="py-2 pr-3">Client / Site</th><th className="py-2 pr-3">Visitor</th><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Findings</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.siteVisits.map((v: any) => (
                  <tr key={v.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">{v.visitNo}<JobCode id={v.id} /></td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono">{v.workOrder.iwoNo}</td>
                    <td className="py-2.5 pr-3"><p className="font-semibold text-slate-900">{v.workOrder.clientName || "—"}</p><p className="text-[10px] text-slate-500">{v.workOrder.siteLocation}</p></td>
                    <td className="py-2.5 pr-3">{v.visitorName}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(v.visitedAt || v.scheduledAt)}</td>
                    <td className="py-2.5 pr-3 max-w-xs"><p className="line-clamp-3 whitespace-pre-wrap">{splitTranscript(v.findings).description || v.notes || "—"}</p></td>
                    <td className="py-2.5 pr-3"><Badge status={v.status} label={v.stage} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                      {isLatest(v) && nextOf(v.workOrderId, v.workOrder.projectId)}
                      {["SUBMITTED", "COMPLETED"].includes(v.status) && <Button size="sm" variant="secondary" onClick={() => setReport(v)}><Eye className="h-3 w-3" /> Report</Button>}
                      {canManage && ["SCHEDULED", "SUBMITTED"].includes(v.status) && <Button size="sm" variant="ghost" onClick={() => patch({ entity: "site_visit", id: v.id, status: "CANCELLED" }, `${v.visitNo} cancelled`)}>Cancel visit</Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "projects" && (
        <Card className="p-4 overflow-x-auto">
          {data.projects.length === 0 ? <EmptyState title="No projects yet" description="Follow the handover flow: Client PO, work order, site visit, project initiation." /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Code</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Name / Client</th><th className="py-2 pr-3">Engineers</th>{showPrices && <><th className="py-2 pr-3 whitespace-nowrap">Quoted</th>{showCosts && <><th className="py-2 pr-3 whitespace-nowrap">Budget</th><th className="py-2 pr-3 whitespace-nowrap">Actual</th></>}</>}<th className="py-2 pr-3">Progress</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.projects.map((p: any) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">{p.projectCode}<JobCode id={p.id} /></td>
                    <td className="py-2.5 pr-3"><Badge label={p.jobType} /></td>
                    <td className="py-2.5 pr-3"><p className="font-semibold text-slate-900">{p.name}</p><p className="text-[10px] text-slate-500">{p.clientName}</p></td>
                    <td className="py-2.5 pr-3 text-[11px]">
                      {([["Project", p.projectEngineer], ["Site", p.siteEngineer], ["Technical", p.technicalEngineer]] as const).map(([role, person]) => person && (
                        <p key={role} className="whitespace-nowrap"><span className="text-slate-500">{role}:</span> {person.fullName}</p>
                      ))}
                      {!p.projectEngineer && !p.siteEngineer && !p.technicalEngineer && <span className="text-slate-500">Not assigned</span>}
                    </td>
                    {showPrices && (
                      <>
                        <td className="py-2.5 pr-3 whitespace-nowrap font-semibold">{formatMoney(p.contract, "")}</td>
                        {showCosts && <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(p.budget, "")}</td>}
                        {showCosts && <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(p.actual, "")}</td>}
                      </>
                    )}
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {p.progressPct}%
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <Badge status={p.status} label={p.stage} />
                    </td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {projectButton(p)}
                        {showCosts && <Button size="sm" variant="secondary" onClick={() => setSelected(p)}><Eye className="h-3 w-3" /> Costing</Button>}
                        {canManage && p.status === "IN_PROGRESS" && <Button size="sm" onClick={() => patch({ entity: "project_update", id: p.id, status: "COMPLETED" }, `${p.projectCode} is finished`)}>Finish</Button>}
                        {canManage && p.status === "ON_HOLD" && <Button size="sm" onClick={() => patch({ entity: "project_update", id: p.id, status: resumeTo(p) }, `${p.projectCode} goes on`)}>Resume</Button>}
                        {canManage && ["OPEN", "IN_PROGRESS"].includes(p.status) && <Button size="sm" variant="ghost" onClick={() => setAsking({ title: `Put ${p.projectCode} on hold`, confirmLabel: "Put on hold", payload: { entity: "project_update", id: p.id, status: "ON_HOLD" }, done: `${p.projectCode} is on hold` })}>Hold</Button>}
                        {canManage && ["OPEN", "IN_PROGRESS", "ON_HOLD"].includes(p.status) && <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setAsking({ title: `Cancel ${p.projectCode}`, confirmLabel: "Cancel the project", payload: { entity: "project_update", id: p.id, status: "CANCELLED" }, done: `${p.projectCode} is cancelled` })}>Cancel</Button>}
                        {canManage && ["COMPLETED", "CANCELLED"].includes(p.status) && <Button size="sm" variant="ghost" onClick={() => patch({ entity: "project_update", id: p.id, status: resumeTo(p) }, `${p.projectCode} is open again`)}>Reopen</Button>}
                        {canManage && <Button size="sm" variant="ghost" aria-label="Edit project" onClick={() => { setEditingId(p.id); setForm(p); setModal("project"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete project" onClick={() => setConfirm({ entity: "project", id: p.id, label: `${p.projectCode} (${p.name})` })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "work_orders" && (
        <Card className="p-4 overflow-x-auto">
          {data.workOrders.length === 0 ? <EmptyState title="No internal work orders yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">IWO No</th><th className="py-2 pr-3">Project</th><th className="py-2 pr-3">Client PO</th><th className="py-2 pr-3">Assigned</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.workOrders.map((w: any) => (
                  <tr key={w.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">{w.iwoNo}<JobCode id={w.id} /></td>
                    <td className="py-2.5 pr-3 font-semibold">{w.project ? `${w.project.projectCode} — ${w.project.clientName}` : `${w.clientName || "—"} (project not created yet)`}</td>
                    <td className="py-2.5 pr-3">{w.clientPoNumber || "—"}</td>
                    <td className="py-2.5 pr-3">{w.assignedTo || "—"}</td>
                    <td className="py-2.5 pr-3">
                      <Badge status={w.status} label={w.stage} />
                    </td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {w.status !== "CANCELLED" && nextOf(w.id, w.projectId)}
                        {portfolioOf(w)}
                        <Button size="sm" variant="secondary" onClick={() => setDocumentsOf(w.id)}><FileText className="h-3 w-3" /> Documents</Button>
                        {canManage && !w.projectId && w.status !== "CANCELLED" && <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setAsking({ title: `Cancel ${w.iwoNo}`, confirmLabel: "Cancel the work order", payload: { entity: "work_order_status", id: w.id, status: "CANCELLED" }, done: `${w.iwoNo} is cancelled` })}>Cancel</Button>}
                        {canManage && <Button size="sm" variant="ghost" aria-label="Edit work order" onClick={() => { setEditingId(w.id); setForm(w); setModal("work_order"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete work order" onClick={() => setConfirm({ entity: "work_order", id: w.id, label: w.iwoNo })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "variance" && (() => {
        const totalQuoted = data.projects.reduce((s: number, p: any) => s + Number(p.contract || 0), 0);
        const totalBudget = data.projects.reduce((s: number, p: any) => s + Number(p.budget || 0), 0);
        const totalActual = data.projects.reduce((s: number, p: any) => s + Number(p.actual || 0), 0);
        const totalVar = totalBudget - totalActual;
        const marginPct = totalQuoted > 0 ? Math.round(((totalQuoted - totalActual) / totalQuoted) * 1000) / 10 : 0;
        return (
          <div className="space-y-4">
            <p className="text-xs text-slate-500">All amounts are without VAT, the same as in Money, Budget &amp; Profit.</p>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Card className="p-4"><div className="text-[11px] text-slate-500 uppercase">Portfolio Quote Value</div><div className="text-lg font-bold">{formatMoney(totalQuoted, "")}</div></Card>
              <Card className="p-4"><div className="text-[11px] text-slate-500 uppercase">Portfolio Budget</div><div className="text-lg font-bold">{formatMoney(totalBudget, "")}</div></Card>
              <Card className="p-4"><div className="text-[11px] text-slate-500 uppercase">Portfolio Actual</div><div className="text-lg font-bold">{formatMoney(totalActual, "")}</div></Card>
              <Card className="p-4"><div className="text-[11px] text-slate-500 uppercase">Variance / Margin</div><div className={`text-lg font-bold ${totalVar >= 0 ? "text-emerald-700" : "text-rose-600"}`}>{formatMoney(totalVar, "")} ({marginPct}%)</div></Card>
            </div>
            <Card className="p-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Code</th><th className="py-2 pr-3">Project / Client</th><th className="py-2 pr-3">Quote</th><th className="py-2 pr-3">Budget</th><th className="py-2 pr-3">Actual</th><th className="py-2 pr-3">Variance</th><th className="py-2 pr-3">Margin %</th><th className="py-2">Status</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.projects.map((p: any) => {
                    return (
                      <tr key={p.id}>
                        <td className="py-2.5 pr-3 font-mono font-bold text-brand-700">{p.projectCode}</td>
                        <td className="py-2.5 pr-3"><div className="font-semibold">{p.name}</div><div className="text-[10px] text-slate-500">{p.clientName}</div></td>
                        <td className="py-2.5 pr-3">{formatMoney(p.contract, "")}</td>
                        <td className="py-2.5 pr-3">{formatMoney(p.budget, "")}</td>
                        <td className="py-2.5 pr-3">{formatMoney(p.actual, "")}</td>
                        <td className={`py-2.5 pr-3 font-bold ${p.variance >= 0 ? "text-emerald-700" : "text-rose-600"}`}>{formatMoney(p.variance, "")}</td>
                        <td className="py-2.5 pr-3">{p.marginPct}%</td>
                        <td className="py-2.5"><Badge status={p.status} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          </div>
        );
      })()}

      {tab === "drawings" && (
        <Card className="p-4 overflow-x-auto">
          {data.drawings.length === 0 ? <EmptyState title="No drawings attached yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Label</th><th className="py-2 pr-3">Version</th><th className="py-2 pr-3">Project / Enquiry</th><th className="py-2 pr-3">Link</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.drawings.map((d: any) => (
                  <tr key={d.id}>
                    <td className="py-2.5 pr-3 font-semibold">{d.label}</td>
                    <td className="py-2.5 pr-3"><Badge label={d.version} /></td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{d.project?.projectCode || d.enquiry?.inquiryNo || "—"}</td>
                    <td className="py-2.5 pr-3"><a href={d.url} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">Open ↗</a></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {canEdit && <Button size="sm" variant="ghost" aria-label="Edit drawing" onClick={() => { setEditingId(d.id); setForm(d); setModal("drawing"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete drawing" onClick={() => setConfirm({ entity: "drawing", id: d.id, label: d.label })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      <Modal open={Boolean(report)} onClose={() => setReport(null)} title={report ? `Site visit report: ${report.workOrder.clientName || report.workOrder.iwoNo}` : ""} maxWidth="max-w-2xl">
        {report && <VisitReport visit={report} />}
      </Modal>

      {/* COSTING MODAL */}
      <Modal open={Boolean(selected)} onClose={() => setSelected(null)} title={selected ? `${selected.projectCode} — Costing & Schedule` : ""} maxWidth="max-w-2xl">
        {selected && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">Contract</p><p className="font-bold text-slate-900">{formatMoney(selected.contract, "")}</p></div>
              <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">Budget</p><p className="font-bold text-slate-900">{formatMoney(selected.budget, "")}</p></div>
              <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">Actual Cost</p><p className="font-bold text-slate-900">{formatMoney(selected.actual, "")}</p></div>
              <div className={`rounded-lg p-3 ${selected.variance >= 0 ? "bg-emerald-50" : "bg-rose-50"}`}><p className="text-slate-500">Variance</p><p className={`font-bold ${selected.variance >= 0 ? "text-emerald-700" : "text-rose-700"}`}>{formatMoney(selected.variance, "")}</p></div>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <p className="mb-2 font-bold text-slate-800">Actual cost, without VAT</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {COST_CATEGORIES.map((c) => <span key={c}>{CATEGORY_LABELS[c]}: <strong>{formatMoney(selected.byCategory[c], "")}</strong></span>)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <p className="mb-2 font-bold text-slate-800">Billing, with VAT</p>
              <div className="flex gap-6">
                <span>Billed: <strong>{formatMoney(selected.billed, "")}</strong></span>
                <span>Collected: <strong className="text-emerald-700">{formatMoney(selected.collected, "")}</strong></span>
                <span>Balance: <strong className="text-amber-700">{formatMoney(selected.billed - selected.collected, "")}</strong></span>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* CREATE / EDIT MODALS */}
      <Modal open={modal === "project"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Project / Jobcard" : "New Project / Jobcard"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("project", form); }}>
          <Field label="Type"><Select value={form.jobType || "PROJECT"} onChange={(e) => setForm({ ...form, jobType: e.target.value })}><option value="PROJECT">Project</option><option value="JOBCARD">Jobcard (Maintenance)</option><option value="AMC">AMC Contract</option></Select></Field>
          <Field label="Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Client Name" required><Input required value={form.clientName || ""} onChange={(e) => setForm({ ...form, clientName: e.target.value })} /></Field>
          {showPrices && !form.quotationId && <div className="grid grid-cols-2 gap-3">
            <Field label="Quoted Value"><Input type="number" value={form.quotedValue ?? 0} onChange={(e) => setForm({ ...form, quotedValue: e.target.value })} /></Field>
            <Field label="BOQ Budget"><Input type="number" value={form.boqBudget ?? 0} onChange={(e) => setForm({ ...form, boqBudget: e.target.value })} /></Field>
          </div>}
          <Field label="Site Location"><Input value={form.siteLocation || ""} onChange={(e) => setForm({ ...form, siteLocation: e.target.value })} /></Field>
          {editingId && <EngineerFields form={form} employees={data.employees} onChange={(key, value) => setForm({ ...form, [key]: value })} />}
          <FormDraft id={`projects-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">{editingId ? "Save Changes" : "Create"}</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "work_order"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Work Order" : "New Internal Work Order"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("work_order", form); }}>
          {!editingId && (
            <Field label="Project" required><Select required value={form.projectId || ""} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">Select project</option>{data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.projectCode} — {p.name}</option>)}</Select></Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Client PO Number"><Input value={form.clientPoNumber || ""} onChange={(e) => setForm({ ...form, clientPoNumber: e.target.value })} /></Field>
            <Field label="Assigned To"><Input value={form.assignedTo || ""} onChange={(e) => setForm({ ...form, assignedTo: e.target.value })} /></Field>
          </div>
          <Field label="Scope of Works"><Textarea rows={2} value={form.scopeOfWorks || ""} onChange={(e) => setForm({ ...form, scopeOfWorks: e.target.value })} /></Field>
          <FormDraft id={`projects-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">{editingId ? "Save Changes" : "Issue Work Order"}</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "drawing"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Drawing" : "Attach Drawing"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("drawing", form); }}>
          {!editingId && (
            <Field label="Project" required={role === "PROJECT_ENGINEER"}><Select required={role === "PROJECT_ENGINEER"} value={form.projectId || ""} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">{role === "PROJECT_ENGINEER" ? "Choose your project" : "Optional"}</option>{data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.projectCode} — {p.name}</option>)}</Select></Field>
          )}
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2"><Field label="Label" required><Input required value={form.label || ""} onChange={(e) => setForm({ ...form, label: e.target.value })} /></Field></div>
            <Field label="Version"><Input value={form.version || "v1"} onChange={(e) => setForm({ ...form, version: e.target.value })} /></Field>
          </div>
          <Field label="Drawing URL" required><Input required value={form.url || ""} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://..." /></Field>
          <FormDraft id={`projects-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save</Button></div>
        </form>
      </Modal>

      {asking && (
        <ReasonDialog id={`${asking.payload.id}-${asking.payload.status}`} title={asking.title} label="Reason" confirmLabel={asking.confirmLabel} onClose={() => setAsking(null)} onConfirm={async (reason) => { await patch({ ...asking.payload, reason }, asking.done); setAsking(null); }} />
      )}

      <ConfirmDialog
        open={Boolean(confirm)}
        title="Delete Record?"
        description={confirm ? `Are you sure you want to delete "${confirm.label}"? Entries that belong to it go with it. You can restore it in Settings, Deleted records.` : ""}
        confirmLabel="Delete"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
