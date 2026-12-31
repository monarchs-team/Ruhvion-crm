"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  Download,
  LayoutGrid,
  List,
  Mail,
  MapPin,
  Package,
  Pencil,
  Phone,
  Plus,
  RefreshCcw,
  Search,
  Trash2,
} from "lucide-react";
import { useTenantApi } from "@/lib/useTenantApi";
import { usePermissions } from "@/components/app/PermissionsContext";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  KpiTile,
  Modal,
  PageHeader,
  PageRecordsSkeleton,
  Select,
} from "@/components/ui/primitives";
import { downloadCsv, formatMoney } from "@/lib/utils";
import { FormDraft } from "@/components/app/FormDraft";
import { withoutSecrets } from "@/lib/drafts";

export default function VendorsPage() {
  const params = useParams<{ companySlug: string }>();
  const companySlug = params?.companySlug || "";
  const { apiFetch } = useTenantApi(companySlug);
  const { can, showPrices, userId } = usePermissions();
  const canCreate = can("crm", "create");
  const canEdit = can("crm", "edit");
  const canDelete = can("crm", "delete");

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | "SUPPLIER" | "SUBCONTRACTOR">("ALL");
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [confirmArchive, setConfirmArchive] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [cacheHydrated, setCacheHydrated] = useState(false);
  const cacheKey = companySlug && userId ? `ruhvion:vendors-cache:${companySlug}:${userId}` : "";

  useEffect(() => {
    if (!cacheKey) return;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const c = JSON.parse(raw);
        if (typeof c.search === "string") setSearch(c.search);
        if (c.typeFilter) setTypeFilter(c.typeFilter);
        if (c.viewMode === "cards" || c.viewMode === "table") setViewMode(c.viewMode);
        if (typeof c.modalOpen === "boolean") setModalOpen(c.modalOpen);
        if (c.editingId !== undefined) setEditingId(c.editingId);
        if (c.form && typeof c.form === "object") setForm(c.form);
      }
    } catch {}
    setCacheHydrated(true);
  }, [cacheKey]);

  useEffect(() => {
    if (!cacheHydrated || !cacheKey) return;
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ search, typeFilter, viewMode, modalOpen, editingId, form: withoutSecrets(form) }));
    } catch {}
  }, [cacheHydrated, cacheKey, search, typeFilter, viewMode, modalOpen, editingId, form]);

  const load = useCallback(async () => {
    try {
      const json = await apiFetch("/api/v1/crm");
      setData(json);
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Failed to load vendors" });
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  function clearAllCache() {
    if (cacheKey) {
      try { localStorage.removeItem(cacheKey); } catch {}
    }
    setSearch("");
    setTypeFilter("ALL");
    setViewMode("cards");
    setModalOpen(false);
    setEditingId(null);
    setForm({});
    setFeedback({ type: "success", text: "Cleared all cached vendor panel state." });
  }

  if (loading || !data) {
    return <PageRecordsSkeleton kpiCount={4} rows={7} columns={6} />;
  }

  const allVendors: any[] = data.vendors || [];
  const q = search.trim().toLowerCase();
  const filtered = allVendors.filter((v) => {
    if (typeFilter !== "ALL" && v.vendorType !== typeFilter) return false;
    if (!q) return true;
    return (
      (v.name || "").toLowerCase().includes(q) ||
      (v.phone || "").toLowerCase().includes(q) ||
      (v.email || "").toLowerCase().includes(q) ||
      (v.trade || "").toLowerCase().includes(q) ||
      (v.trnNumber || "").toLowerCase().includes(q)
    );
  });

  function openNew() {
    setEditingId(null);
    setForm({ name: "", vendorType: "SUPPLIER", phone: "", altPhone: "", email: "", trnNumber: "", address: "", trade: "", oldBalance: 0 });
    setModalOpen(true);
  }

  function openEdit(v: any) {
    setEditingId(v.id);
    setForm({
      name: v.name || "",
      vendorType: v.vendorType || "SUPPLIER",
      phone: v.phone || "",
      altPhone: v.altPhone || "",
      email: v.email || "",
      trnNumber: v.trnNumber || "",
      address: v.address || "",
      trade: v.trade || "",
      oldBalance: Number(v.oldBalance || 0),
    });
    setModalOpen(true);
  }

  async function submitVendor(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (editingId) {
        await apiFetch("/api/v1/crm", { method: "PATCH", body: JSON.stringify({ entity: "vendor", id: editingId, ...form }) });
        setFeedback({ type: "success", text: `Updated vendor "${form.name}".` });
      } else {
        await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "vendor", ...form }) });
        setFeedback({ type: "success", text: `Added vendor "${form.name}".` });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to save vendor" });
    } finally {
      setBusy(false);
    }
  }

  async function archiveVendor() {
    if (!confirmArchive) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/crm?entity=vendor&id=${confirmArchive.id}`, { method: "DELETE" });
      setFeedback({ type: "success", text: `Archived vendor "${confirmArchive.name}".` });
      setConfirmArchive(null);
      await load();
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to archive vendor" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Vendors"
        subtitle="Dedicated supplier & subcontractor directory for estimation comparisons and procurement"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={clearAllCache}>
              <RefreshCcw className="h-3.5 w-3.5" /> Clear All
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                downloadCsv(
                  "vendors.csv",
                  ["Name", "Type", "Trade", "Phone", "Email", "TRN", "Address"],
                  filtered.map((v) => [v.name, v.vendorType, v.trade || "", v.phone, v.email || "", v.trnNumber || "", v.address || ""]),
                )
              }
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </Button>
            {canCreate && (
              <Button size="sm" onClick={openNew}>
                <Plus className="h-3.5 w-3.5" /> New Vendor
              </Button>
            )}
          </>
        }
      />

      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <KpiTile tone="mint" label="Total Vendors" value={String(allVendors.length)} sub={`${filtered.length} matching filter`} />
        <KpiTile tone="frost" label="Suppliers" value={String(allVendors.filter((v) => v.vendorType === "SUPPLIER").length)} sub="Material & equipment" />
        <KpiTile tone="sky" label="Subcontractors" value={String(allVendors.filter((v) => v.vendorType === "SUBCONTRACTOR").length)} sub="Trade & site execution" />
      </div>

      <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input className="pl-9" placeholder="Search vendor name, trade, phone, TRN..." value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select className="w-44" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as any)}>
            <option value="ALL">All Types</option>
            <option value="SUPPLIER">Suppliers</option>
            <option value="SUBCONTRACTOR">Subcontractors</option>
          </Select>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-zinc-700 dark:bg-zinc-800">
          <button type="button" onClick={() => setViewMode("cards")} className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${viewMode === "cards" ? "bg-white text-slate-900 shadow-sm dark:bg-zinc-700 dark:text-white" : "text-slate-500"}`}>
            <LayoutGrid className="h-3.5 w-3.5" /> Cards
          </button>
          <button type="button" onClick={() => setViewMode("table")} className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${viewMode === "table" ? "bg-white text-slate-900 shadow-sm dark:bg-zinc-700 dark:text-white" : "text-slate-500"}`}>
            <List className="h-3.5 w-3.5" /> Table
          </button>
        </div>
      </Card>

      {filtered.length === 0 ? (
        <Card className="p-8"><EmptyState title="No vendors added yet" /></Card>
      ) : viewMode === "cards" ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((v: any) => (
            <Card key={v.id} className="p-5 flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700 border border-brand-200">
                      <Package className="h-5 w-5" />
                    </span>
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-stone-100">{v.name}</div>
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                        <Badge label={v.vendorType} />
                        {v.trade && <span>{v.trade}</span>}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="space-y-1 text-xs text-slate-600 dark:text-zinc-300">
                  <div className="flex items-center gap-2"><Phone className="h-3.5 w-3.5 text-slate-400" /> {v.phone}</div>
                  <div className="flex items-center gap-2 truncate"><Mail className="h-3.5 w-3.5 text-slate-400" /> {v.email || "—"}</div>
                  <div className="flex items-center gap-2 truncate"><MapPin className="h-3.5 w-3.5 text-slate-400" /> {v.address || "—"}</div>
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs dark:border-zinc-800">
                <span className="font-mono text-[11px] text-slate-400">TRN: {v.trnNumber || "—"}</span>
                <div className="flex items-center gap-1">
                  {canEdit && <Button size="sm" variant="ghost" onClick={() => openEdit(v)}><Pencil className="h-3.5 w-3.5" /></Button>}
                  {canDelete && <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setConfirmArchive({ id: v.id, name: v.name })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                <th className="py-2 pr-3">Vendor Name</th>
                <th className="py-2 pr-3">Type / Trade</th>
                <th className="py-2 pr-3">Phone / Email</th>
                <th className="py-2 pr-3">TRN</th>
                {showPrices && <th className="py-2 pr-3">Old Balance</th>}
                <th className="py-2">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((v: any) => (
                <tr key={v.id}>
                  <td className="py-2.5 pr-3 font-semibold">{v.name}<div className="text-[10px] text-slate-400">{v.address || ""}</div></td>
                  <td className="py-2.5 pr-3"><Badge label={v.vendorType} /> <span className="ml-1 text-slate-500">{v.trade || ""}</span></td>
                  <td className="py-2.5 pr-3">{v.phone}<div className="text-[10px] text-slate-400">{v.email || ""}</div></td>
                  <td className="py-2.5 pr-3 font-mono">{v.trnNumber || "—"}</td>
                  {showPrices && <td className="py-2.5 pr-3">{formatMoney(v.oldBalance || 0, "")}</td>}
                  <td className="py-2.5 whitespace-nowrap">
                    <div className="flex items-center gap-1">
                      {canEdit && <Button size="sm" variant="ghost" onClick={() => openEdit(v)}><Pencil className="h-3.5 w-3.5" /></Button>}
                      {canDelete && <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setConfirmArchive({ id: v.id, name: v.name })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editingId ? "Edit Vendor" : "Add New Vendor"} maxWidth="max-w-2xl">
        <form className="space-y-3 text-xs" onSubmit={submitVendor}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Vendor Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Vendor Type" required>
              <Select value={form.vendorType || "SUPPLIER"} onChange={(e) => setForm({ ...form, vendorType: e.target.value })}>
                <option value="SUPPLIER">SUPPLIER</option>
                <option value="SUBCONTRACTOR">SUBCONTRACTOR</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Phone" required><Input required value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label="Alt Phone"><Input value={form.altPhone || ""} onChange={(e) => setForm({ ...form, altPhone: e.target.value })} /></Field>
            <Field label="Email"><Input type="email" value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Trade / Specialty"><Input value={form.trade || ""} onChange={(e) => setForm({ ...form, trade: e.target.value })} placeholder="Steel, MEP, Paint..." /></Field>
            <Field label="TRN / Tax ID"><Input value={form.trnNumber || ""} onChange={(e) => setForm({ ...form, trnNumber: e.target.value })} /></Field>
            {showPrices && <Field label="Opening Balance"><Input type="number" step="0.01" value={form.oldBalance ?? 0} onChange={(e) => setForm({ ...form, oldBalance: e.target.value })} /></Field>}
          </div>
          <Field label="Address / Location"><Input value={form.address || ""} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
          <FormDraft id={`vendor-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{editingId ? "Save Changes" : "Create Vendor"}</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmArchive)}
        onCancel={() => setConfirmArchive(null)}
        onConfirm={archiveVendor}
        title="Archive Vendor"
        description={`Archive "${confirmArchive?.name}"? Existing purchase orders and bills are preserved.`}
        busy={busy}
      />
    </div>
  );
}
