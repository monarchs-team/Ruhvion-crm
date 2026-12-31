"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Download, Pencil, Plus, Trash2 } from "lucide-react";
import { useHashView } from "@/lib/useHashView";
import { useTenantApi } from "@/lib/useTenantApi";
import { usePermissions } from "@/components/app/PermissionsContext";
import { canApprovePayroll, canEditEmployees } from "@/lib/permissions";
import { AlertBanner, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, PageRecordsSkeleton, Select, Tabs } from "@/components/ui/primitives";
import { SiteWork } from "@/components/app/SiteWork";
import { formatDate, formatMoney } from "@/lib/utils";
import { FormDraft } from "@/components/app/FormDraft";
import { JobCode } from "@/components/app/JobCode";

const TABS = ["employees", "attendance", "manpower", "leaves", "payroll", "fleet"] as const;
type TabId = (typeof TABS)[number];

export default function WorkforcePage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { apiFetch } = useTenantApi(companySlug);
  const { can, role } = usePermissions();
  const [tab, setTab] = useState<TabId>("employees");
  const [data, setData] = useState<any>(null);
  const [modal, setModal] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{ entity: string; id: string; title: string; desc: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [siteOf, setSiteOf] = useState<string | null>(null);

  const canCreate = can("workforce", "create");
  const canEdit = can("workforce", "edit");
  const canApprove = can("workforce", "approve");
  const canDelete = can("workforce", "delete");

  const load = useCallback(async () => {
    const json = await apiFetch("/api/v1/workforce");
    setData(json);
  }, [apiFetch]);

  useEffect(() => {
    load().catch((e) => setFeedback({ type: "error", text: e.message }));
  }, [load]);

  useHashView((view, id) => {
    setSiteOf(view === "manpower" ? id || null : null);
    if ((TABS as readonly string[]).includes(view)) setTab(view as TabId);
  });

  async function submit(entity: string, payload: Record<string, any>) {
    setFeedback(null);
    try {
      if (editingId) {
        await apiFetch("/api/v1/workforce", { method: "PATCH", body: JSON.stringify({ entity, id: editingId, ...payload }) });
        setFeedback({ type: "success", text: "Updated successfully." });
      } else {
        await apiFetch("/api/v1/workforce", { method: "POST", body: JSON.stringify({ entity, ...payload }) });
        setFeedback({ type: "success", text: "Saved successfully." });
      }
      setModal(null);
      setEditingId(null);
      setForm({});
      await load();
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Failed" });
    }
  }

  async function patch(payload: Record<string, any>, text: string) {
    setFeedback(null);
    try {
      await apiFetch("/api/v1/workforce", { method: "PATCH", body: JSON.stringify(payload) });
      await load();
      setFeedback({ type: "success", text });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Action failed" });
    }
  }

  async function confirmDelete() {
    if (!confirm) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/workforce?entity=${encodeURIComponent(confirm.entity)}&id=${encodeURIComponent(confirm.id)}`, { method: "DELETE" });
      setConfirm(null);
      await load();
      setFeedback({ type: "success", text: "Action completed successfully." });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Delete failed" });
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <PageRecordsSkeleton kpiCount={4} tabsCount={5} rows={7} columns={6} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Workforce Management"
        subtitle="Employees, project labour attendance, leave approvals, payroll & vehicle fleet"
        actions={
          <div className="flex flex-wrap gap-2">
            {tab === "attendance" && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const csv = [
                    "Date,Employee,Project,Time In,Time Out,Hours,Overtime,Labour Cost,Status",
                    ...data.attendances.map((a: any) => [
                      formatDate(a.workDate),
                      a.employee?.fullName || "",
                      a.project?.projectCode || "General",
                      a.timeIn || "",
                      a.timeOut || "",
                      a.hoursWorked,
                      a.overtimeHours,
                      a.labourCost,
                      a.status,
                    ].join(",")),
                  ].join("\n");
                  const blob = new Blob([csv], { type: "text/csv" });
                  const url = URL.createObjectURL(blob);
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = "labour-attendance-report.csv";
                  link.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <Download className="h-3.5 w-3.5" /> Export Labour CSV
              </Button>
            )}
            {tab === "attendance" && canCreate && (
              <Button size="sm" variant="secondary" onClick={() => { setForm({ workDate: new Date().toISOString().slice(0, 10), projectId: "", entries: data.employees.map((e: any) => ({ employeeId: e.id, fullName: e.fullName, status: "PRESENT", timeIn: "08:00", timeOut: "17:00", hoursWorked: 8, overtimeHours: 0 })) }); setModal("bulk_attendance"); }}>
                Bulk Attendance
              </Button>
            )}
            {tab !== "manpower" && (tab === "payroll" ? canApprove : tab === "employees" ? canCreate && canEditEmployees(role) : canCreate) && (
              <Button
                size="sm"
                onClick={() => {
                  setEditingId(null);
                  setForm({ status: "PRESENT", hoursWorked: 8, overtimeHours: 0, timeIn: "08:00", timeOut: "17:00", leaveType: "ANNUAL", month: new Date().getMonth() + 1, year: new Date().getFullYear(), workDate: new Date().toISOString().slice(0, 10) });
                  setModal(tab === "attendance" ? "attendance" : tab === "leaves" ? "leave" : tab === "payroll" ? "payroll" : tab === "fleet" ? "vehicle" : "employee");
                }}
              >
                <Plus className="h-3.5 w-3.5" /> {tab === "payroll" ? "Generate Payroll" : tab === "attendance" ? "Log Attendance" : tab === "leaves" ? "Request Leave" : tab === "fleet" ? "Add Vehicle" : "Add Employee"}
              </Button>
            )}
          </div>
        }
      />

      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />

      <Tabs
        active={tab}
        onChange={(id) => setTab(id as TabId)}
        tabs={[
          { id: "employees", label: "Employees", count: data.employees.length },
          { id: "attendance", label: "Attendance & Labour", count: data.attendances.length },
          { id: "manpower", label: "Manpower & Site Reports" },
          { id: "leaves", label: "Leave Management", count: data.leaveRequests.length },
          ...(data.canViewSalaries ? [{ id: "payroll", label: "Payroll", count: data.payrollRuns.length }] : []),
          { id: "fleet", label: "Vehicles & Fleet", count: data.vehicles.length },
        ]}
      />

      {tab === "employees" && (
        <Card className="p-4 overflow-x-auto">
          {data.employees.length === 0 ? <EmptyState title="No employees yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Code</th><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Designation</th>{data.canViewSalaries && <><th className="py-2 pr-3 whitespace-nowrap">Basic</th><th className="py-2 pr-3 whitespace-nowrap">Allowances</th><th className="py-2 pr-3 whitespace-nowrap">Hr Rate</th></>}<th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.employees.map((e: any) => {
                  const allow = e.housingAllowance + e.transportAllowance + e.foodAllowance + e.commAllowance + e.otherAllowance;
                  return (
                    <tr key={e.id}>
                      <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">{e.empCode}</td>
                      <td className="py-2.5 pr-3 font-semibold text-slate-900">{e.fullName} {e.isSupervisor && <Badge label="Supervisor" className="ml-1 bg-indigo-50 text-indigo-700 border-indigo-200" />}</td>
                      <td className="py-2.5 pr-3">{e.designation}</td>
                      {data.canViewSalaries && <>
                      <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(e.basicSalary, "")}</td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(allow, "")}</td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(e.hourlyRate, "")}</td>
                      </>}
                      <td className="py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          {canEditEmployees(role) && <Button size="sm" variant="ghost" aria-label="Edit employee" onClick={() => { setEditingId(e.id); setForm(e); setModal("employee"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                          {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Archive employee" onClick={() => setConfirm({ entity: "employee", id: e.id, title: "Archive Employee?", desc: `Archive "${e.fullName}"? Payroll & attendance history is preserved.`, label: "Archive" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "attendance" && (
        <Card className="p-4 overflow-x-auto">
          {data.attendances.length === 0 ? <EmptyState title="No attendance logged yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Date</th><th className="py-2 pr-3">Employee</th><th className="py-2 pr-3 whitespace-nowrap">Project</th><th className="py-2 pr-3">Hrs / OT</th>{data.canViewSalaries && <th className="py-2 pr-3 whitespace-nowrap">Labour Cost</th>}<th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.attendances.map((a: any) => (
                  <tr key={a.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(a.workDate)}</td>
                    <td className="py-2.5 pr-3 font-semibold">{a.employee?.fullName}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono text-[11px]">{a.project?.projectCode || "General"}<JobCode id={a.projectId} /></td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{a.hoursWorked}h / {a.overtimeHours}h</td>
                    {data.canViewSalaries && <td className="py-2.5 pr-3 whitespace-nowrap font-bold">{formatMoney(a.labourCost, "")}</td>}
                    <td className="py-2.5 pr-3"><Badge status={a.status} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {canEdit && <Button size="sm" variant="ghost" aria-label="Edit attendance" onClick={() => { setEditingId(a.id); setForm({ ...a, workDate: formatDate(a.workDate) }); setModal("attendance"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete attendance" onClick={() => setConfirm({ entity: "attendance", id: a.id, title: "Delete Attendance Log?", desc: `Delete log for ${a.employee?.fullName} on ${formatDate(a.workDate)}?`, label: "Delete" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "manpower" && (
        <SiteWork
          apiFetch={apiFetch}
          openId={siteOf}
          onOpen={(id) => {
            setSiteOf(id);
            if (id) window.location.hash = `manpower/${id}`;
            else window.history.replaceState(null, "", window.location.pathname + window.location.search);
          }}
          onChanged={(text) => { setFeedback({ type: "success", text }); load().catch(() => {}); }}
        />
      )}

      {tab === "leaves" && (
        <Card className="p-4 overflow-x-auto">
          {data.leaveRequests.length === 0 ? <EmptyState title="No leave requests" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Employee</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3 whitespace-nowrap">Dates</th><th className="py-2 pr-3">Days</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.leaveRequests.map((l: any) => (
                  <tr key={l.id}>
                    <td className="py-2.5 pr-3 font-semibold">{l.employee?.fullName}</td>
                    <td className="py-2.5 pr-3"><Badge label={l.leaveType} /></td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(l.startDate)} → {formatDate(l.endDate)}</td>
                    <td className="py-2.5 pr-3 font-bold">{l.days}</td>
                    <td className="py-2.5 pr-3"><Badge status={l.status} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {canApprove && l.status === "PENDING" && (
                          <>
                            <Button size="sm" variant="secondary" onClick={() => patch({ entity: "leave_status", id: l.id, status: "APPROVED" }, "Leave approved")}>Approve</Button>
                            <Button size="sm" variant="danger" onClick={() => patch({ entity: "leave_status", id: l.id, status: "REJECTED" }, "Leave rejected")}>Reject</Button>
                          </>
                        )}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete leave" onClick={() => setConfirm({ entity: "leave", id: l.id, title: "Delete Leave Request?", desc: `Delete leave request for ${l.employee?.fullName}?`, label: "Delete" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "payroll" && (
        <div className="space-y-4">
          {data.payrollRuns.length === 0 ? <Card className="p-4"><EmptyState title="No payroll runs generated yet" /></Card> : data.payrollRuns.map((pr: any) => (
            <Card key={pr.id} className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Payroll {pr.month}/{pr.year}</h3>
                  <p className="text-xs text-slate-500">Total Net Pay: <strong>{formatMoney(pr.totalNet, "")}</strong></p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge status={pr.status} />
                  {canApprovePayroll(role) && pr.status === "DRAFT" && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "payroll_status", id: pr.id, status: "APPROVED" }, "Payroll approved")}>Approve Run</Button>}
                  {canDelete && pr.status === "DRAFT" && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete draft payroll" onClick={() => setConfirm({ entity: "payroll", id: pr.id, title: "Delete Draft Payroll?", desc: `Delete DRAFT payroll run for ${pr.month}/${pr.year}?`, label: "Delete" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                </div>
              </div>
              <table className="w-full text-left text-xs">
                <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Employee</th><th className="py-2 pr-3">Basic</th><th className="py-2 pr-3">Allowances</th><th className="py-2 pr-3">Net Pay</th><th className="py-2">Status</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {pr.lines.map((ln: any) => (
                    <tr key={ln.id}>
                      <td className="py-2 pr-3 font-semibold">{ln.employee?.fullName}</td>
                      <td className="py-2 pr-3">{formatMoney(ln.basicSalary, "")}</td>
                      <td className="py-2 pr-3">{formatMoney(ln.allowances, "")}</td>
                      <td className="py-2 pr-3 font-bold">{formatMoney(ln.netPay, "")}</td>
                      <td className="py-2"><Badge status={ln.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ))}
        </div>
      )}

      {tab === "fleet" && (
        <div className="space-y-4">
          <Card className="p-4 overflow-x-auto">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Vehicles</h3>
              {canCreate && <Button size="sm" variant="secondary" onClick={() => { setForm({ dateOut: new Date().toISOString().slice(0, 10) }); setModal("driver_assign"); }}><Plus className="h-3.5 w-3.5" /> Assign Driver</Button>}
            </div>
            {data.vehicles.length === 0 ? <EmptyState title="No vehicles registered" /> : (
              <table className="w-full text-left text-xs">
                <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Plate No</th><th className="py-2 pr-3">Vehicle</th><th className="py-2 pr-3">Handler</th><th className="py-2 pr-3 whitespace-nowrap">Mulkiya Exp</th><th className="py-2 pr-3 whitespace-nowrap">Insurance Exp</th><th className="py-2">Actions</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.vehicles.map((v: any) => (
                    <tr key={v.id}>
                      <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">{v.plateNo}</td>
                      <td className="py-2.5 pr-3 font-semibold">{v.brand} {v.model || ""}</td>
                      <td className="py-2.5 pr-3">{v.currentHandler || "—"}</td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(v.mulkiyaExpiry)}</td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(v.insuranceExpiry)}</td>
                      <td className="py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          {canEdit && <Button size="sm" variant="ghost" aria-label="Edit vehicle" onClick={() => { setEditingId(v.id); setForm({ ...v, mulkiyaExpiry: v.mulkiyaExpiry ? formatDate(v.mulkiyaExpiry) : "", insuranceExpiry: v.insuranceExpiry ? formatDate(v.insuranceExpiry) : "" }); setModal("vehicle"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                          {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Archive vehicle" onClick={() => setConfirm({ entity: "vehicle", id: v.id, title: "Archive Vehicle?", desc: `Archive vehicle ${v.plateNo}?`, label: "Archive" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card className="p-4 overflow-x-auto">
            <h3 className="mb-3 text-sm font-bold text-slate-900">Driver Usage Log</h3>
            {!(data.driverAssignments || []).length ? <EmptyState title="No driver assignments logged" /> : (
              <table className="w-full text-left text-xs">
                <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Vehicle</th><th className="py-2 pr-3">Driver</th><th className="py-2 pr-3">Date Out</th><th className="py-2 pr-3">Returned</th><th className="py-2">Notes</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {(data.driverAssignments || []).map((da: any) => (
                    <tr key={da.id}>
                      <td className="py-2 pr-3 font-mono font-bold text-brand-700">{da.vehicle?.plateNo} ({da.vehicle?.brand})</td>
                      <td className="py-2 pr-3 font-semibold">{da.employee?.fullName || da.externalDriverName || "—"}</td>
                      <td className="py-2 pr-3">{formatDate(da.dateOut)}</td>
                      <td className="py-2 pr-3">{da.dateReturn ? formatDate(da.dateReturn) : <Badge status="ACTIVE" />}</td>
                      <td className="py-2 text-slate-600">{da.notes || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* MODALS */}
      <Modal open={modal === "employee"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Employee" : "Add Employee"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("employee", form); }}>
          <Field label="Full Name" required><Input required value={form.fullName || ""} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Designation" required><Input required value={form.designation || ""} onChange={(e) => setForm({ ...form, designation: e.target.value })} /></Field>
            <Field label="Phone" required><Input required value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          </div>
          {data.canViewSalaries && <div className="grid grid-cols-3 gap-3">
            <Field label="Basic Salary"><Input type="number" value={form.basicSalary ?? 0} onChange={(e) => setForm({ ...form, basicSalary: e.target.value })} /></Field>
            <Field label="Housing Allow"><Input type="number" value={form.housingAllowance ?? 0} onChange={(e) => setForm({ ...form, housingAllowance: e.target.value })} /></Field>
            <Field label="Hourly Rate"><Input type="number" value={form.hourlyRate ?? 0} onChange={(e) => setForm({ ...form, hourlyRate: e.target.value })} /></Field>
          </div>}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Emirates ID"><Input value={form.emiratesId || ""} onChange={(e) => setForm({ ...form, emiratesId: e.target.value })} placeholder="784-..." /></Field>
            <Field label="Visa Expiry"><Input type="date" value={form.visaExpiry ? String(form.visaExpiry).slice(0, 10) : ""} onChange={(e) => setForm({ ...form, visaExpiry: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Contract Start"><Input type="date" value={form.contractStartDate ? String(form.contractStartDate).slice(0, 10) : ""} onChange={(e) => setForm({ ...form, contractStartDate: e.target.value })} /></Field>
            <Field label="Probation (Days)"><Input type="number" value={form.probationDays ?? 180} onChange={(e) => setForm({ ...form, probationDays: e.target.value })} /></Field>
            <Field label="Notice (Days)"><Input type="number" value={form.noticeDays ?? 30} onChange={(e) => setForm({ ...form, noticeDays: e.target.value })} /></Field>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={Boolean(form.isSupervisor)} onChange={(e) => setForm({ ...form, isSupervisor: e.target.checked })} /> Mark as Supervisor</label>
          <FormDraft id={`workforce-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Employee</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "attendance"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Attendance" : "Log Attendance / Project Labour"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("attendance", form); }}>
          {!editingId && (
            <>
              <Field label="Employee" required><Select required value={form.employeeId || ""} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}><option value="">Select</option>{data.employees.map((e: any) => <option key={e.id} value={e.id}>{e.fullName}</option>)}</Select></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Work Date" required><Input type="date" required value={form.workDate || ""} onChange={(e) => setForm({ ...form, workDate: e.target.value })} /></Field>
                <Field label="Project"><Select value={form.projectId || ""} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">General</option>{data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.projectCode}</option>)}</Select></Field>
              </div>
            </>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Time In"><Input type="time" value={form.timeIn || "08:00"} onChange={(e) => setForm({ ...form, timeIn: e.target.value })} /></Field>
            <Field label="Time Out"><Input type="time" value={form.timeOut || "17:00"} onChange={(e) => setForm({ ...form, timeOut: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Hours Worked"><Input type="number" step="0.5" value={form.hoursWorked ?? 8} onChange={(e) => setForm({ ...form, hoursWorked: e.target.value })} /></Field>
            <Field label="Break (Hrs)"><Input type="number" step="0.5" value={form.breakHours ?? 0} onChange={(e) => setForm({ ...form, breakHours: e.target.value })} /></Field>
            <Field label="Overtime Hours"><Input type="number" step="0.5" value={form.overtimeHours ?? 0} onChange={(e) => setForm({ ...form, overtimeHours: e.target.value })} /></Field>
          </div>
          <FormDraft id={`workforce-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Log</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "bulk_attendance"} onClose={() => setModal(null)} title="Bulk Labour Attendance" maxWidth="max-w-3xl">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("bulk_attendance", form); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Work Date" required><Input type="date" required value={form.workDate || ""} onChange={(e) => setForm({ ...form, workDate: e.target.value })} /></Field>
            <Field label="Project (Optional)"><Select value={form.projectId || ""} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">General</option>{data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.projectCode}</option>)}</Select></Field>
          </div>
          <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100 text-xs">
            {(form.entries || []).map((entry: any, idx: number) => (
              <div key={entry.employeeId} className="grid grid-cols-12 items-center gap-2 p-2">
                <span className="col-span-4 font-semibold truncate">{entry.fullName}</span>
                <Select className="col-span-3" value={entry.status} onChange={(e) => { const next = [...form.entries]; next[idx] = { ...entry, status: e.target.value }; setForm({ ...form, entries: next }); }}>
                  <option value="PRESENT">Present</option><option value="ABSENT">Absent</option><option value="LEAVE">Leave</option><option value="HALF_DAY">Half Day</option>
                </Select>
                <Input className="col-span-2" type="number" step="0.5" value={entry.hoursWorked} onChange={(e) => { const next = [...form.entries]; next[idx] = { ...entry, hoursWorked: e.target.value }; setForm({ ...form, entries: next }); }} placeholder="Hrs" />
                <Input className="col-span-3" type="number" step="0.5" value={entry.overtimeHours} onChange={(e) => { const next = [...form.entries]; next[idx] = { ...entry, overtimeHours: e.target.value }; setForm({ ...form, entries: next }); }} placeholder="OT Hrs" />
              </div>
            ))}
          </div>
          <FormDraft id={`workforce-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save All Attendance</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "leave"} onClose={() => setModal(null)} title="Request Leave">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("leave", form); }}>
          <Field label="Employee" required><Select required value={form.employeeId || ""} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}><option value="">Select</option>{data.employees.map((e: any) => <option key={e.id} value={e.id}>{e.fullName}</option>)}</Select></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Type"><Select value={form.leaveType || "ANNUAL"} onChange={(e) => setForm({ ...form, leaveType: e.target.value })}><option value="ANNUAL">Annual</option><option value="SICK">Sick</option><option value="EMERGENCY">Emergency</option><option value="UNPAID">Unpaid</option></Select></Field>
            <Field label="Start" required><Input type="date" required value={form.startDate || ""} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></Field>
            <Field label="End" required><Input type="date" required value={form.endDate || ""} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></Field>
          </div>
          <Field label="Days"><Input type="number" value={form.days || 1} onChange={(e) => setForm({ ...form, days: e.target.value })} /></Field>
          <FormDraft id={`workforce-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Submit Request</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "payroll"} onClose={() => setModal(null)} title="Generate Monthly Payroll">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("payroll_generate", form); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Month (1-12)" required><Input type="number" min={1} max={12} required value={form.month || 12} onChange={(e) => setForm({ ...form, month: e.target.value })} /></Field>
            <Field label="Year" required><Input type="number" required value={form.year || 2026} onChange={(e) => setForm({ ...form, year: e.target.value })} /></Field>
          </div>
          <FormDraft id={`workforce-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Generate</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "vehicle"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Vehicle" : "Add Vehicle"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("vehicle", form); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Brand" required><Input required value={form.brand || ""} onChange={(e) => setForm({ ...form, brand: e.target.value })} /></Field>
            <Field label="Model"><Input value={form.model || ""} onChange={(e) => setForm({ ...form, model: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Plate No" required><Input required value={form.plateNo || ""} onChange={(e) => setForm({ ...form, plateNo: e.target.value })} /></Field>
            <Field label="Handler"><Input value={form.currentHandler || ""} onChange={(e) => setForm({ ...form, currentHandler: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="License No"><Input value={form.licenseNo || ""} onChange={(e) => setForm({ ...form, licenseNo: e.target.value })} /></Field>
            <Field label="License Expiry"><Input type="date" value={form.licenseExpiry || ""} onChange={(e) => setForm({ ...form, licenseExpiry: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mulkiya Expiry"><Input type="date" value={form.mulkiyaExpiry || ""} onChange={(e) => setForm({ ...form, mulkiyaExpiry: e.target.value })} /></Field>
            <Field label="Insurance Expiry"><Input type="date" value={form.insuranceExpiry || ""} onChange={(e) => setForm({ ...form, insuranceExpiry: e.target.value })} /></Field>
          </div>
          <FormDraft id={`workforce-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Vehicle</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "driver_assign"} onClose={() => setModal(null)} title="Assign Vehicle to Driver">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("driver_assignment", form); }}>
          <Field label="Vehicle" required>
            <Select required value={form.vehicleId || ""} onChange={(e) => setForm({ ...form, vehicleId: e.target.value })}>
              <option value="">Select vehicle</option>
              {data.vehicles.map((v: any) => <option key={v.id} value={v.id}>{v.plateNo} — {v.brand} {v.model || ""}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Internal Employee">
              <Select value={form.employeeId || ""} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
                <option value="">— External Driver —</option>
                {data.employees.map((e: any) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
              </Select>
            </Field>
            <Field label="External Driver Name">
              <Input value={form.externalDriverName || ""} onChange={(e) => setForm({ ...form, externalDriverName: e.target.value })} placeholder="If not an employee" />
            </Field>
          </div>
          <Field label="Date Out" required><Input type="date" required value={form.dateOut || ""} onChange={(e) => setForm({ ...form, dateOut: e.target.value })} /></Field>
          <Field label="Notes"><Input value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <FormDraft id={`workforce-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Assign Driver</Button></div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.title || "Confirm"}
        description={confirm?.desc || ""}
        confirmLabel={confirm?.label || "Confirm"}
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
