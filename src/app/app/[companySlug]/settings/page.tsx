"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useHashView } from "@/lib/useHashView";
import { useTenantApi } from "@/lib/useTenantApi";
import { DeletedRecords } from "@/components/app/DeletedRecords";
import { EmailSettings } from "@/components/app/EmailSettings";
import { usePermissions } from "@/components/app/PermissionsContext";
import {
  ALL_CRM_PANELS,
  canAssignRole,
  canManageWorkspaceUsers,
  CrmPanelId,
  DEFAULT_CRM_PANELS_BY_ROLE,
  ExtraViewKey,
  getAllowedCrmPanels,
  isCompanyWideRole,
  ROLE_LABELS,
  canViewUserList,
} from "@/lib/permissions";
import { AlertBanner, Badge, Button, Card, ConfirmDialog, Field, Input, Modal, PageHeader, PageRecordsSkeleton, Select, Tabs } from "@/components/ui/primitives";
import { formatDate, formatMoney } from "@/lib/utils";
import { FormDraft } from "@/components/app/FormDraft";

const TABS = ["profile", "company", "users", "tax", "masters", "email", "deleted"] as const;
type TabId = (typeof TABS)[number];

/** Admins and Branch Admins always have every CRM panel; Project Engineers and HR have none. */
function hasFixedPanels(role: string) {
  return ["ADMIN", "SYSTEM_ADMIN", "BRANCH_ADMIN", "PROJECT_ENGINEER", "HR"].includes(role);
}

function FixedPanelsNote({ role }: { role: string }) {
  const text =
    role === "PROJECT_ENGINEER"
      ? "Sees only their own projects, with no prices. No CRM panels."
      : role === "HR"
        ? "Sees Workforce only: employees, attendance, leave and payroll. No CRM panels."
        : "Has full access to every CRM panel, so there is nothing to choose here.";
  return <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">{text}</p>;
}

export default function SettingsPage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const router = useRouter();
  const { apiFetch } = useTenantApi(companySlug);
  const { role, can } = usePermissions();
  const canViewSettings = can("settings", "view");
  const [tab, setTab] = useState<TabId>("profile");
  const [data, setData] = useState<any>(null);
  const [profileForm, setProfileForm] = useState<Record<string, any>>({});
  const [companyForm, setCompanyForm] = useState<Record<string, any>>({});
  const [modal, setModal] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{ entity: string; id: string; label: string } | null>(null);
  const [accessModalUser, setAccessModalUser] = useState<any>(null);
  const [accessForm, setAccessForm] = useState<{ role: string; panels: CrmPanelId[]; extraViews: ExtraViewKey[]; linkedEmployeeId: string }>({
    role: "SALES",
    panels: [],
    extraViews: [],
    linkedEmployeeId: "",
  });
  const [busy, setBusy] = useState(false);

  const canEdit = can("settings", "edit");
  const canCreate = can("settings", "create");
  const canDelete = can("settings", "delete");
  const canRestore = (["crm", "projects", "procurement", "finance", "workforce", "settings"] as const).some((m) => can(m, "delete"));
  useHashView((view) => { if ((TABS as readonly string[]).includes(view)) setTab(view as TabId); });
  const isAdmin = role === "ADMIN";
  const canManageUsers = canManageWorkspaceUsers(role);

  const load = useCallback(async () => {
    const json = await apiFetch("/api/v1/settings");
    setData(json);
    if (json.myProfile) setProfileForm(json.myProfile);
    if (json.company) setCompanyForm(json.company);
  }, [apiFetch]);

  useEffect(() => {
    load().catch((e) => setFeedback({ type: "error", text: e.message }));
  }, [load]);

  function handleImageUpload(file: File | undefined, onLoaded: (dataUrl: string) => void) {
    if (!file) return;
    if (file.size > 1_500_000) {
      setFeedback({ type: "error", text: "Image must be under 1.5 MB." });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") onLoaded(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch("/api/v1/settings", {
        method: "PATCH",
        body: JSON.stringify({
          entity: "my_profile",
          fullName: profileForm.fullName,
          username: profileForm.username || "",
          phone: profileForm.phone || "",
          jobTitle: profileForm.jobTitle || "",
          avatarUrl: profileForm.avatarUrl || "",
        }),
      });
      await load();
      router.refresh();
      setFeedback({ type: "success", text: "Your profile has been updated." });
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to save profile" });
    }
  }

  async function saveCompany(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch("/api/v1/settings", {
        method: "PATCH",
        body: JSON.stringify({
          entity: "company",
          name: companyForm.name,
          trnNumber: companyForm.trnNumber || "",
          docCode: companyForm.docCode || "",
          country: companyForm.country,
          currency: companyForm.currency,
          defaultTaxRate: companyForm.defaultTaxRate,
          email: companyForm.email || "",
          phone: companyForm.phone || "",
          address: companyForm.address || "",
          logoUrl: companyForm.logoUrl || "",
        }),
      });
      await load();
      router.refresh();
      setFeedback({ type: "success", text: "Company settings updated successfully." });
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to save" });
    }
  }

  async function submit(entity: string, payload: Record<string, any>) {
    setFeedback(null);
    try {
      if (editingId) {
        await apiFetch("/api/v1/settings", { method: "PATCH", body: JSON.stringify({ entity, id: editingId, ...payload }) });
        setFeedback({ type: "success", text: "Updated successfully." });
      } else {
        await apiFetch("/api/v1/settings", { method: "POST", body: JSON.stringify({ entity, ...payload }) });
        setFeedback({ type: "success", text: "Created successfully." });
      }
      setModal(null);
      setEditingId(null);
      setForm({});
      await load();
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed" });
    }
  }

  async function updateUserRole(membershipId: string, nextRole: string) {
    setFeedback(null);
    try {
      await apiFetch("/api/v1/settings", { method: "PATCH", body: JSON.stringify({ entity: "user_role", id: membershipId, role: nextRole }) });
      await load();
      setFeedback({ type: "success", text: `Updated user role to ${nextRole}.` });
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed" });
    }
  }

  async function confirmArchive() {
    if (!confirm) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/settings?entity=${encodeURIComponent(confirm.entity)}&id=${encodeURIComponent(confirm.id)}`, { method: "DELETE" });
      setConfirm(null);
      await load();
      setFeedback({ type: "success", text: "Archived successfully." });
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Archive failed" });
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <PageRecordsSkeleton kpiCount={0} tabsCount={5} rows={6} columns={4} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        subtitle="Company branding, branches, users & roles, tax codes, document numbering & master catalogs"
      />

      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />

      <Tabs
        active={tab}
        onChange={(id) => setTab(id as TabId)}
        tabs={[
          { id: "profile", label: "My Profile" },
          ...(canViewSettings
            ? [
                { id: "company", label: "Company & Branches" },
                ...(canViewUserList(role) ? [{ id: "users", label: "Users & Roles", count: data.users.length }] : []),
                { id: "tax", label: "Tax & Numbering" },
                { id: "masters", label: "Services & Masters", count: data.services.length },
                ...(canEdit ? [{ id: "email", label: "Email" }] : []),
              ]
            : []),
          ...(canRestore ? [{ id: "deleted", label: "Deleted records" }] : []),
        ]}
      />

      {tab === "deleted" && canRestore && <DeletedRecords apiFetch={apiFetch} />}

      {tab === "email" && canEdit && <EmailSettings apiFetch={apiFetch} companyName={data.company?.legalName || data.company?.name || ""} />}

      {tab === "profile" && (
        <Card className="p-5 max-w-3xl">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">User Profile</h3>
              <p className="text-[11px] text-slate-500">Update your display name, profile image, and contact details (available to all roles).</p>
            </div>
            <Badge label={profileForm.role || role} />
          </div>
          <form onSubmit={saveProfile} className="space-y-4">
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              {profileForm.avatarUrl ? (
                <img src={profileForm.avatarUrl} alt={profileForm.fullName || "Profile"} className="h-16 w-16 rounded-full object-cover border border-slate-200" />
              ) : (
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-slate-900 text-lg font-bold text-white">
                  {(profileForm.fullName || "U").split(" ").filter(Boolean).slice(0, 2).map((p: string) => p[0]?.toUpperCase()).join("") || "U"}
                </div>
              )}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    <Upload className="h-3.5 w-3.5" /> Upload Photo
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleImageUpload(e.target.files?.[0], (url) => setProfileForm({ ...profileForm, avatarUrl: url }))}
                    />
                  </label>
                  {profileForm.avatarUrl && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => setProfileForm({ ...profileForm, avatarUrl: "" })}>
                      Remove
                    </Button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">PNG, JPG, or WebP up to 1.5 MB.</p>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Full Name" required><Input required value={profileForm.fullName || ""} onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })} /></Field>
              <Field label="Job Title / Designation"><Input value={profileForm.jobTitle || ""} onChange={(e) => setProfileForm({ ...profileForm, jobTitle: e.target.value })} placeholder="e.g. Project Engineer, Sales Lead" /></Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Username"><Input value={profileForm.username || ""} onChange={(e) => setProfileForm({ ...profileForm, username: e.target.value })} /></Field>
              <Field label="Phone"><Input value={profileForm.phone || ""} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} /></Field>
              <Field label="Email"><Input disabled value={profileForm.email || ""} /></Field>
            </div>
            <FormDraft id="my-profile" value={profileForm} onChange={setProfileForm} />
            <Button type="submit">Save Profile</Button>
          </form>
        </Card>
      )}

      {tab === "company" && canViewSettings && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="p-5 lg:col-span-2">
            <h3 className="mb-4 text-sm font-bold text-slate-900">Company Profile & Branding</h3>
            <form onSubmit={saveCompany} className="space-y-3">
              <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                {companyForm.logoUrl ? (
                  <img src={companyForm.logoUrl} alt={companyForm.name || "Company Logo"} className="h-14 w-14 rounded-xl object-contain border border-slate-200 bg-white p-1" />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-xs font-bold text-slate-500">
                    LOGO
                  </div>
                )}
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ${canEdit ? "cursor-pointer hover:bg-slate-50" : "opacity-50 cursor-not-allowed"}`}>
                      <Upload className="h-3.5 w-3.5" /> Upload Company Logo
                      <input
                        type="file"
                        accept="image/*"
                        disabled={!canEdit}
                        className="hidden"
                        onChange={(e) => handleImageUpload(e.target.files?.[0], (url) => setCompanyForm({ ...companyForm, logoUrl: url }))}
                      />
                    </label>
                    {canEdit && companyForm.logoUrl && (
                      <Button type="button" size="sm" variant="ghost" onClick={() => setCompanyForm({ ...companyForm, logoUrl: "" })}>
                        Remove Logo
                      </Button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">Shown in the workspace header and branding (PNG/JPG/SVG up to 1.5 MB).</p>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Company Name" required><Input disabled={!canEdit} required value={companyForm.name || ""} onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })} /></Field>
                <Field label="TRN / Tax ID"><Input disabled={!canEdit} value={companyForm.trnNumber || ""} onChange={(e) => setCompanyForm({ ...companyForm, trnNumber: e.target.value })} /></Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label="Country"><Input disabled={!canEdit} value={companyForm.country || ""} onChange={(e) => setCompanyForm({ ...companyForm, country: e.target.value })} /></Field>
                <Field label="Currency"><Input disabled={!canEdit} value={companyForm.currency || ""} onChange={(e) => setCompanyForm({ ...companyForm, currency: e.target.value })} /></Field>
                <Field label="Default Tax %"><Input disabled={!canEdit} type="number" step="0.01" value={companyForm.defaultTaxRate ?? 0} onChange={(e) => setCompanyForm({ ...companyForm, defaultTaxRate: e.target.value })} /></Field>
                <Field label="Doc Code"><Input disabled={!canEdit} value={companyForm.docCode || ""} onChange={(e) => setCompanyForm({ ...companyForm, docCode: e.target.value })} /></Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Email"><Input disabled={!canEdit} value={companyForm.email || ""} onChange={(e) => setCompanyForm({ ...companyForm, email: e.target.value })} /></Field>
                <Field label="Phone"><Input disabled={!canEdit} value={companyForm.phone || ""} onChange={(e) => setCompanyForm({ ...companyForm, phone: e.target.value })} /></Field>
              </div>
              <Field label="Address"><Input disabled={!canEdit} value={companyForm.address || ""} onChange={(e) => setCompanyForm({ ...companyForm, address: e.target.value })} /></Field>
              {canEdit && <FormDraft id="company-profile" value={companyForm} onChange={setCompanyForm} />}
              {canEdit && <Button type="submit">Save Company Profile</Button>}
            </form>
          </Card>

          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Branches ({data.branches.length})</h3>
              {canCreate && <Button size="sm" variant="secondary" onClick={() => { setEditingId(null); setForm({}); setModal("branch"); }}><Plus className="h-3 w-3" /> Add</Button>}
            </div>
            <div className="space-y-2 text-xs">
              {data.branches.map((b: any) => (
                <div key={b.id} className="flex items-start justify-between rounded-lg border border-slate-100 bg-slate-50 p-3">
                  <div>
                    <p className="font-bold text-slate-900">{b.name} ({b.code}) {b.isDefault && <Badge label="HQ" className="ml-1" />}</p>
                    {b.address && <p className="text-slate-500">{b.address}</p>}
                  </div>
                  <div className="flex gap-1">
                    {canEdit && <Button size="sm" variant="ghost" aria-label="Edit branch" onClick={() => { setEditingId(b.id); setForm(b); setModal("branch"); }}><Pencil className="h-3 w-3" /></Button>}
                    {canDelete && !b.isDefault && <Button size="sm" variant="ghost" className="text-rose-600" aria-label="Archive branch" onClick={() => setConfirm({ entity: "branch", id: b.id, label: b.name })}><Trash2 className="h-3 w-3" /></Button>}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === "users" && (
        <Card className="p-4 overflow-x-auto">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Workspace Users &amp; Role-Based Panel Control</h3>
              <p className="text-[11px] text-slate-500">Branch Admin &amp; Admin can assign roles (Branch Admin, Manager, Sales, Engineer, Accountant, Project Manager, Project Engineer, HR) and control each user&apos;s CRM panels &amp; extra view access.</p>
            </div>
            {canManageUsers && (
              <Button
                size="sm"
                onClick={() => {
                  const defaultBranch = data.branches.find((b: any) => b.isDefault) || data.branches[0];
                  setEditingId(null);
                  setForm({
                    role: "SALES",
                    branchIds: defaultBranch ? [defaultBranch.id] : [],
                    extraAccess: { panels: DEFAULT_CRM_PANELS_BY_ROLE.SALES, extraViews: [], linkedEmployeeId: null },
                  });
                  setModal("user");
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Add User
              </Button>
            )}
          </div>
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Email</th><th className="py-2 pr-3">Role</th><th className="py-2 pr-3">Assigned Panels</th><th className="py-2 pr-3 whitespace-nowrap">Last Login</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.users.map((u: any) => {
                const userPanels = getAllowedCrmPanels(u.role, u.extraAccess);
                const assignableRoles = ["BRANCH_ADMIN", "MANAGER", "SALES", "ENGINEER", "ACCOUNTANT", "PROJECT_MANAGER", "PROJECT_ENGINEER", "HR", "ESTIMATOR", "SITE_INSPECTOR", "STAFF", "VIEWER", "GENERAL_MANAGER", "ADMIN", "SYSTEM_ADMIN"].filter(
                  (r) => r === u.role || canAssignRole(role, false, r),
                );
                return (
                <tr key={u.membershipId}>
                  <td className="py-2.5 pr-3 font-semibold text-slate-900">{u.fullName}</td>
                  <td className="py-2.5 pr-3 text-slate-600">{u.email}</td>
                  <td className="py-2.5 pr-3">
                    {canManageUsers && canAssignRole(role, false, u.role) ? (
                      <select className="rounded border border-slate-200 px-2 py-1 text-[11px]" value={u.role} onChange={(e) => updateUserRole(u.membershipId, e.target.value)}>
                        {assignableRoles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>)}
                      </select>
                    ) : <Badge label={u.role} />}
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                        {userPanels.length}/{ALL_CRM_PANELS.length} panels
                      </span>
                      {(u.extraAccess?.extraViews || []).map((ev: string) => (
                        <span key={ev} className="rounded-full bg-brand-50 px-1.5 py-0.5 text-[10px] font-medium text-brand-700">
                          +{ev.replace("VIEW_", "")}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(u.lastLoginAt)}</td>
                  <td className="py-2.5 pr-3"><Badge status={u.isActive ? "ACTIVE" : "INACTIVE"} /></td>
                  <td className="py-2.5 whitespace-nowrap">
                    <div className="flex items-center gap-1">
                      {canManageUsers && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setAccessModalUser(u);
                            setAccessForm({
                              role: u.role,
                              panels: getAllowedCrmPanels(u.role, u.extraAccess),
                              extraViews: u.extraAccess?.extraViews || [],
                              linkedEmployeeId: u.extraAccess?.linkedEmployeeId || "",
                            });
                          }}
                        >
                          Panels &amp; Access
                        </Button>
                      )}
                      {canDelete && u.isActive && canAssignRole(role, false, u.role) && <Button size="sm" variant="ghost" className="text-rose-600" aria-label="Deactivate user" onClick={() => setConfirm({ entity: "user", id: u.membershipId, label: u.email })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      {tab === "tax" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Tax Codes</h3>
              {canCreate && <Button size="sm" variant="secondary" onClick={() => { setEditingId(null); setForm({}); setModal("tax_code"); }}><Plus className="h-3 w-3" /> Add Tax</Button>}
            </div>
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Code</th><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Rate %</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.taxCodes.map((t: any) => (
                  <tr key={t.id}>
                    <td className="py-2 pr-3 font-mono font-bold">{t.code}</td>
                    <td className="py-2 pr-3">{t.name}</td>
                    <td className="py-2 pr-3 font-bold">{t.rate}%</td>
                    <td className="py-2 flex gap-1">
                      {canEdit && <Button size="sm" variant="ghost" aria-label="Edit tax" onClick={() => { setEditingId(t.id); setForm(t); setModal("tax_code"); }}><Pencil className="h-3 w-3" /></Button>}
                      {canDelete && !t.isDefault && <Button size="sm" variant="ghost" className="text-rose-600" aria-label="Archive tax" onClick={() => setConfirm({ entity: "tax_code", id: t.id, label: t.code })}><Trash2 className="h-3 w-3" /></Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card className="p-4">
            <h3 className="mb-3 text-sm font-bold text-slate-900">Document Numbering Series</h3>
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Document</th><th className="py-2 pr-3">Prefix</th><th className="py-2 pr-3">Next No</th><th className="py-2">Edit</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.sequences.map((s: any) => (
                  <tr key={s.id}>
                    <td className="py-1.5 pr-3 font-semibold">{s.docType}</td>
                    <td className="py-1.5 pr-3 font-mono text-brand-700">{s.prefix}</td>
                    <td className="py-1.5 pr-3">{s.nextNo}</td>
                    <td className="py-1.5">{canEdit && <Button size="sm" variant="ghost" aria-label="Edit sequence" onClick={() => { setEditingId(s.id); setForm(s); setModal("sequence"); }}><Pencil className="h-3 w-3" /></Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {tab === "masters" && (
        <div className="space-y-4">
          <Card className="p-4 overflow-x-auto">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Services Master ({data.services.length})</h3>
              {canCreate && <Button size="sm" variant="secondary" onClick={() => { setEditingId(null); setForm({}); setModal("service"); }}><Plus className="h-3 w-3" /> Add Service</Button>}
            </div>
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Service Name</th><th className="py-2 pr-3">Category</th><th className="py-2 pr-3">Unit</th><th className="py-2 pr-3">Default Rate</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.services.map((s: any) => (
                  <tr key={s.id}>
                    <td className="py-2 pr-3 font-semibold">{s.name}</td>
                    <td className="py-2 pr-3">{s.category}</td>
                    <td className="py-2 pr-3">{s.unit}</td>
                    <td className="py-2 pr-3 font-bold">{formatMoney(s.defaultRate, "")}</td>
                    <td className="py-2 flex gap-1">
                      {canEdit && <Button size="sm" variant="ghost" aria-label="Edit service" onClick={() => { setEditingId(s.id); setForm(s); setModal("service"); }}><Pencil className="h-3 w-3" /></Button>}
                      {canDelete && <Button size="sm" variant="ghost" className="text-rose-600" aria-label="Archive service" onClick={() => setConfirm({ entity: "service", id: s.id, label: s.name })}><Trash2 className="h-3 w-3" /></Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            <Card className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Expense Headers</h3>
                {canCreate && <Button size="sm" variant="secondary" onClick={() => { setEditingId(null); setForm({}); setModal("expense_header"); }}><Plus className="h-3 w-3" /> Add</Button>}
              </div>
              <div className="space-y-1.5">
                {data.expenseHeaders.map((h: any) => (
                  <div key={h.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-xs">
                    <span className="font-semibold">{h.name}</span>
                    <div className="flex gap-1">
                      {canEdit && <Button size="sm" variant="ghost" aria-label="Edit header" onClick={() => { setEditingId(h.id); setForm(h); setModal("expense_header"); }}><Pencil className="h-3 w-3" /></Button>}
                      {canDelete && <Button size="sm" variant="ghost" className="text-rose-600" aria-label="Archive header" onClick={() => setConfirm({ entity: "expense_header", id: h.id, label: h.name })}><Trash2 className="h-3 w-3" /></Button>}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
            <Card className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Client Grade Categories</h3>
                {canCreate && <Button size="sm" variant="secondary" onClick={() => { setEditingId(null); setForm({}); setModal("grade_category"); }}><Plus className="h-3 w-3" /> Add</Button>}
              </div>
              <div className="space-y-1.5">
                {data.gradeCategories.map((g: any) => (
                  <div key={g.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-xs">
                    <span className="font-semibold">{g.name}</span>
                    <div className="flex gap-1">
                      {canEdit && <Button size="sm" variant="ghost" aria-label="Edit category" onClick={() => { setEditingId(g.id); setForm(g); setModal("grade_category"); }}><Pencil className="h-3 w-3" /></Button>}
                      {canDelete && <Button size="sm" variant="ghost" className="text-rose-600" aria-label="Archive category" onClick={() => setConfirm({ entity: "grade_category", id: g.id, label: g.name })}><Trash2 className="h-3 w-3" /></Button>}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Designations Master</h3>
              {canCreate && <Button size="sm" variant="secondary" onClick={() => { setEditingId(null); setForm({}); setModal("designation"); }}><Plus className="h-3 w-3" /> Add Designation</Button>}
            </div>
            <div className="flex flex-wrap gap-2">
              {(data.designations || []).map((d: any) => (
                <div key={d.id} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
                  <span className="font-semibold text-slate-800">{d.name}</span>
                  {d.department && <span className="text-[10px] text-slate-500">({d.department})</span>}
                  {canDelete && (
                    <button type="button" onClick={() => setConfirm({ entity: "designation", id: d.id, label: d.name })} className="text-rose-500 hover:text-rose-700">
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
              {!(data.designations || []).length && <p className="text-xs text-slate-500">No designations added yet.</p>}
            </div>
          </Card>
        </div>
      )}

      {/* MODALS */}
      <Modal open={modal === "user"} onClose={() => setModal(null)} title="Add User to Workspace" maxWidth="max-w-2xl">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("user", form); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Full Name" required><Input required value={form.fullName || ""} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></Field>
            <Field label="Email" required><Input type="email" required value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Temporary Password (min 8 chars)" required><Input type="password" minLength={8} required value={form.password || ""} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
            <Field label="Role">
              <Select
                value={form.role || "SALES"}
                onChange={(e) => {
                  const nextRole = e.target.value;
                  setForm({
                    ...form,
                    role: nextRole,
                    extraAccess: {
                      ...(form.extraAccess || {}),
                      panels: DEFAULT_CRM_PANELS_BY_ROLE[nextRole] || DEFAULT_CRM_PANELS_BY_ROLE.VIEWER,
                    },
                  });
                }}
              >
                {["BRANCH_ADMIN", "MANAGER", "SALES", "ENGINEER", "ACCOUNTANT", "PROJECT_MANAGER", "PROJECT_ENGINEER", "HR", "ESTIMATOR", "SITE_INSPECTOR", "VIEWER", "GENERAL_MANAGER", "ADMIN"]
                  .filter((r) => canAssignRole(role, false, r))
                  .map((r) => (
                    <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>
                  ))}
              </Select>
            </Field>
          </div>
          <Field label={form.role === "PROJECT_ENGINEER" ? "Linked Employee (their projects are found by this)" : "Linked Employee (Optional)"} required={form.role === "PROJECT_ENGINEER"}>
            <Select
              required={form.role === "PROJECT_ENGINEER"}
              value={form.extraAccess?.linkedEmployeeId || ""}
              onChange={(e) => setForm({ ...form, extraAccess: { ...(form.extraAccess || {}), linkedEmployeeId: e.target.value || null } })}
            >
              <option value="">— None —</option>
              {(data.employees || []).map((emp: any) => (
                <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.empCode}{emp.designation ? ` · ${emp.designation}` : ""})</option>
              ))}
            </Select>
          </Field>
          {hasFixedPanels(form.role || "SALES") ? <FixedPanelsNote role={form.role} /> : (<>
          <Field label="Assigned CRM Panels (Role Defaults — Customize Anytime)">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-lg border border-slate-200 p-2.5">
              {ALL_CRM_PANELS.map((p) => {
                const panels: CrmPanelId[] = form.extraAccess?.panels || DEFAULT_CRM_PANELS_BY_ROLE[form.role || "SALES"] || [];
                const checked = panels.includes(p.id);
                return (
                  <label key={p.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = e.target.checked ? [...panels, p.id] : panels.filter((id) => id !== p.id);
                        setForm({ ...form, extraAccess: { ...(form.extraAccess || {}), panels: next } });
                      }}
                    />
                    <span>{p.label}</span>
                  </label>
                );
              })}
            </div>
          </Field>
          <Field label="Extra View Access">
            <div className="flex flex-wrap gap-4 rounded-lg border border-slate-200 p-2.5">
              {([
                { key: "VIEW_ESTIMATION", label: "View Estimation" },
                { key: "VIEW_QUOTATION", label: "View Quotation" },
                { key: "VIEW_BOR", label: "View BOR" },
              ] as const).map((ev) => {
                const list: ExtraViewKey[] = form.extraAccess?.extraViews || [];
                const checked = list.includes(ev.key);
                return (
                  <label key={ev.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = e.target.checked ? [...list, ev.key] : list.filter((x) => x !== ev.key);
                        setForm({ ...form, extraAccess: { ...(form.extraAccess || {}), extraViews: next } });
                      }}
                    />
                    <span>{ev.label}</span>
                  </label>
                );
              })}
            </div>
          </Field>
          </>)}
          {!isCompanyWideRole(form.role || "SALES") && (
            <Field label="Assigned Branches" required>
              <div className="max-h-32 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2.5">
                {data.branches.map((b: any) => {
                  const selected: string[] = Array.isArray(form.branchIds) ? form.branchIds : [];
                  const checked = selected.includes(b.id);
                  return (
                    <label key={b.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...selected, b.id]
                            : selected.filter((id) => id !== b.id);
                          setForm({ ...form, branchIds: next });
                        }}
                      />
                      <span>{b.name} ({b.code})</span>
                    </label>
                  );
                })}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">Branch-restricted roles require at least one assigned branch.</p>
            </Field>
          )}
          <FormDraft id={`settings-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Add User</Button></div>
        </form>
      </Modal>

      <Modal open={Boolean(accessModalUser)} onClose={() => setAccessModalUser(null)} title={`Panels & Role Access — ${accessModalUser?.fullName || ""}`} maxWidth="max-w-2xl">
        {accessModalUser && (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              try {
                if (accessForm.role !== accessModalUser.role && canAssignRole(role, false, accessForm.role)) {
                  await apiFetch("/api/v1/settings", {
                    method: "PATCH",
                    body: JSON.stringify({
                      entity: "user_role",
                      id: accessModalUser.membershipId,
                      role: accessForm.role,
                      extraAccess: {
                        panels: accessForm.panels,
                        extraViews: accessForm.extraViews,
                        linkedEmployeeId: accessForm.linkedEmployeeId || null,
                      },
                    }),
                  });
                } else {
                  await apiFetch("/api/v1/settings", {
                    method: "PATCH",
                    body: JSON.stringify({
                      entity: "user_access",
                      id: accessModalUser.membershipId,
                      extraAccess: {
                        panels: accessForm.panels,
                        extraViews: accessForm.extraViews,
                        linkedEmployeeId: accessForm.linkedEmployeeId || null,
                      },
                    }),
                  });
                }
                setAccessModalUser(null);
                await load();
                setFeedback({ type: "success", text: `Updated panels & access for ${accessModalUser.fullName}` });
              } catch (err) {
                setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to update access" });
              }
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Role">
                <Select
                  value={accessForm.role}
                  disabled={!canAssignRole(role, false, accessModalUser.role)}
                  onChange={(e) => {
                    const nextRole = e.target.value;
                    setAccessForm({
                      ...accessForm,
                      role: nextRole,
                      panels: DEFAULT_CRM_PANELS_BY_ROLE[nextRole] || DEFAULT_CRM_PANELS_BY_ROLE.VIEWER,
                    });
                  }}
                >
                  {["BRANCH_ADMIN", "MANAGER", "SALES", "ENGINEER", "ACCOUNTANT", "PROJECT_MANAGER", "PROJECT_ENGINEER", "HR", "ESTIMATOR", "SITE_INSPECTOR", "VIEWER", "GENERAL_MANAGER", "ADMIN"]
                    .filter((r) => r === accessModalUser.role || canAssignRole(role, false, r))
                    .map((r) => (
                      <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>
                    ))}
                </Select>
              </Field>
              <Field label="Linked Employee" required={accessForm.role === "PROJECT_ENGINEER"}>
                <Select
                  required={accessForm.role === "PROJECT_ENGINEER"}
                  value={accessForm.linkedEmployeeId}
                  onChange={(e) => setAccessForm({ ...accessForm, linkedEmployeeId: e.target.value })}
                >
                  <option value="">— None —</option>
                  {(data.employees || []).map((emp: any) => (
                    <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.empCode})</option>
                  ))}
                </Select>
              </Field>
            </div>
            {hasFixedPanels(accessForm.role) ? <FixedPanelsNote role={accessForm.role} /> : (<>
            <Field label="CRM Panels Allowed (Branch Admin Control)">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-lg border border-slate-200 p-3">
                {ALL_CRM_PANELS.map((p) => {
                  const checked = accessForm.panels.includes(p.id);
                  return (
                    <label key={p.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...accessForm.panels, p.id]
                            : accessForm.panels.filter((id) => id !== p.id);
                          setAccessForm({ ...accessForm, panels: next });
                        }}
                      />
                      <span>{p.label}</span>
                    </label>
                  );
                })}
              </div>
            </Field>
            <Field label="Extra View Access">
              <div className="flex flex-wrap gap-4 rounded-lg border border-slate-200 p-2.5">
                {([
                  { key: "VIEW_ESTIMATION", label: "View Estimation" },
                  { key: "VIEW_QUOTATION", label: "View Quotation" },
                  { key: "VIEW_BOR", label: "View BOR" },
                ] as const).map((ev) => {
                  const checked = accessForm.extraViews.includes(ev.key);
                  return (
                    <label key={ev.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...accessForm.extraViews, ev.key]
                            : accessForm.extraViews.filter((x) => x !== ev.key);
                          setAccessForm({ ...accessForm, extraViews: next });
                        }}
                      />
                      <span>{ev.label}</span>
                    </label>
                  );
                })}
              </div>
            </Field>
          </>)}
            <FormDraft id={`user-access-${accessModalUser.id || accessModalUser.membershipId}`} value={accessForm} onChange={setAccessForm} />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" type="button" onClick={() => setAccessModalUser(null)}>Cancel</Button>
              <Button type="submit">Save Panels &amp; Access</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={modal === "branch"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Branch" : "Add Branch"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("branch", form); }}>
          <Field label="Branch Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Code" required><Input required value={form.code || ""} onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field>
          <Field label="Address"><Input value={form.address || ""} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
          <FormDraft id={`settings-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "tax_code"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Tax Code" : "Add Tax Code"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("tax_code", form); }}>
          <Field label="Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Code" required><Input required value={form.code || ""} onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field>
            <Field label="Rate %" required><Input type="number" step="0.01" required value={form.rate ?? 5} onChange={(e) => setForm({ ...form, rate: e.target.value })} /></Field>
          </div>
          <FormDraft id={`settings-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "sequence"} onClose={() => { setModal(null); setEditingId(null); }} title={`Edit Prefix — ${form.docType || ""}`}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("sequence", form); }}>
          <Field label="Prefix" required><Input required value={form.prefix || ""} onChange={(e) => setForm({ ...form, prefix: e.target.value })} /></Field>
          <FormDraft id={`settings-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Prefix</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "service"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Service" : "Add Service"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("service", form); }}>
          <Field label="Service Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Category"><Input value={form.category || "General"} onChange={(e) => setForm({ ...form, category: e.target.value })} /></Field>
            <Field label="Unit"><Input value={form.unit || "LOT"} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></Field>
            <Field label="Default Rate"><Input type="number" value={form.defaultRate ?? 0} onChange={(e) => setForm({ ...form, defaultRate: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Parent Service (Optional)"><Input value={form.parentName || ""} onChange={(e) => setForm({ ...form, parentName: e.target.value })} placeholder="For sub-services" /></Field>
            <Field label="Reminder Days"><Input type="number" min={0} value={form.reminderDays ?? ""} onChange={(e) => setForm({ ...form, reminderDays: e.target.value || null })} placeholder="e.g. 30" /></Field>
          </div>
          <Field label="SMS Template (Optional)"><Input value={form.smsTemplate || ""} onChange={(e) => setForm({ ...form, smsTemplate: e.target.value })} placeholder="Auto-reminder SMS text..." /></Field>
          <FormDraft id={`settings-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Service</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "designation"} onClose={() => setModal(null)} title="Add Designation">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("designation", form); }}>
          <Field label="Designation Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Site Engineer" /></Field>
          <Field label="Department (Optional)"><Input value={form.department || ""} onChange={(e) => setForm({ ...form, department: e.target.value })} placeholder="e.g. Operations" /></Field>
          <FormDraft id={`settings-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Designation</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "expense_header"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Expense Header" : "Add Expense Header"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("expense_header", form); }}>
          <Field label="Header Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <FormDraft id={`settings-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "grade_category"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Grade Category" : "Add Grade Category"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("grade_category", form); }}>
          <Field label="Category Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <FormDraft id={`settings-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save</Button></div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirm)}
        title="Archive Item?"
        description={confirm ? `Are you sure you want to archive "${confirm.label}"? Historical records referencing it remain intact.` : ""}
        confirmLabel="Archive"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={confirmArchive}
      />
    </div>
  );
}
