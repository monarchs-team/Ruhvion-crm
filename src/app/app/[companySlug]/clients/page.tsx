"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  Building2,
  Download,
  Eye,
  LayoutGrid,
  List,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  RefreshCcw,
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
  Textarea,
} from "@/components/ui/primitives";
import { downloadCsv, formatDate, formatMoney } from "@/lib/utils";
import { FormDraft } from "@/components/app/FormDraft";
import { withoutSecrets } from "@/lib/drafts";

export default function ClientsPage() {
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
  const [gradeFilter, setGradeFilter] = useState("ALL");
  const [callStatusFilter, setCallStatusFilter] = useState("ALL");
  const [oldBalModal, setOldBalModal] = useState<{ client: any; mode: "ADD" | "PAY"; amount: string } | null>(null);
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [viewClientId, setViewClientId] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [cacheHydrated, setCacheHydrated] = useState(false);
  const clientsCacheKey = companySlug && userId ? `ruhvion:clients-cache:${companySlug}:${userId}` : "";

  useEffect(() => {
    if (!clientsCacheKey) return;
    try {
      const raw = localStorage.getItem(clientsCacheKey);
      if (raw) {
        const c = JSON.parse(raw);
        if (typeof c.search === "string") setSearch(c.search);
        if (c.gradeFilter) setGradeFilter(c.gradeFilter);
        if (c.viewMode === "cards" || c.viewMode === "table") setViewMode(c.viewMode);
        if (typeof c.modalOpen === "boolean") setModalOpen(c.modalOpen);
        if (c.editingId !== undefined) setEditingId(c.editingId);
        if (c.form && typeof c.form === "object") setForm(c.form);
      }
    } catch {
      // ignore
    } finally {
      setCacheHydrated(true);
    }
  }, [clientsCacheKey]);

  useEffect(() => {
    if (!cacheHydrated || !clientsCacheKey) return;
    try {
      localStorage.setItem(
        clientsCacheKey,
        JSON.stringify({ search, gradeFilter, viewMode, modalOpen, editingId, form: withoutSecrets(form) }),
      );
    } catch {
      // ignore
    }
  }, [cacheHydrated, clientsCacheKey, search, gradeFilter, viewMode, modalOpen, editingId, form]);

  function clearAllCache() {
    if (clientsCacheKey) {
      try {
        localStorage.removeItem(clientsCacheKey);
      } catch {}
    }
    setSearch("");
    setGradeFilter("ALL");
    setViewMode("cards");
    setModalOpen(false);
    setEditingId(null);
    setForm({});
    setFeedback({ type: "success", text: "Cleared all cached client panel state." });
  }

  const load = useCallback(async () => {
    try {
      const json = await apiFetch("/api/v1/crm");
      setData(json);
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Failed to load clients" });
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading || !data) {
    return <PageRecordsSkeleton kpiCount={4} rows={7} columns={6} />;
  }

  const allClients: any[] = data.clients || [];
  const grades: any[] = data.gradeCategories || [];
  const enquiries: any[] = data.enquiries || [];
  const quotations: any[] = data.quotations || [];

  const q = search.trim().toLowerCase();
  const filteredClients = allClients.filter((c) => {
    if (gradeFilter !== "ALL" && c.gradeCategoryId !== gradeFilter) return false;
    if (callStatusFilter !== "ALL" && (c.callStatus || "") !== callStatusFilter) return false;
    if (!q) return true;
    return (
      (c.name || "").toLowerCase().includes(q) ||
      (c.trnNumber || "").toLowerCase().includes(q) ||
      (c.phone || "").toLowerCase().includes(q) ||
      (c.email || "").toLowerCase().includes(q) ||
      (c.concernPerson || "").toLowerCase().includes(q) ||
      (c.location || "").toLowerCase().includes(q)
    );
  });

  const totalExposure = allClients.reduce((s, c) => s + Number(c.currentExposure || 0), 0);
  const totalCreditLimit = allClients.reduce((s, c) => s + Number(c.creditLimit || 0), 0);
  const nearLimitCount = allClients.filter(
    (c) => Number(c.creditLimit || 0) > 0 && Number(c.currentExposure || 0) >= Number(c.creditLimit) * 0.85,
  ).length;

  function openNew() {
    setEditingId(null);
    setForm({
      name: "",
      trnNumber: "",
      phone: "",
      email: "",
      location: "",
      address: "",
      gradeCategoryId: "",
      creditLimit: 0,
      creditDays: 30,
      oldBalance: 0,
      notes: "",
    });
    setModalOpen(true);
  }

  function openEdit(c: any) {
    setEditingId(c.id);
    setForm({
      name: c.name || "",
      trnNumber: c.trnNumber || "",
      phone: c.phone || "",
      email: c.email || "",
      location: c.location || "",
      address: c.address || "",
      gradeCategoryId: c.gradeCategoryId || "",
      creditLimit: Number(c.creditLimit || 0),
      creditDays: Number(c.creditDays || 30),
      oldBalance: Number(c.oldBalance || 0),
      concernPerson: c.concernPerson || "",
      callStatus: c.callStatus || "",
      callNotes: c.callNotes || "",
      notes: c.notes || "",
    });
    setModalOpen(true);
  }

  async function submitClient(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (editingId) {
        await apiFetch("/api/v1/crm", {
          method: "PATCH",
          body: JSON.stringify({ entity: "client", id: editingId, ...form }),
        });
        setFeedback({ type: "success", text: `Updated client "${form.name}".` });
      } else {
        await apiFetch("/api/v1/crm", {
          method: "POST",
          body: JSON.stringify({ entity: "client", ...form }),
        });
        setFeedback({ type: "success", text: `Created client "${form.name}".` });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to save client" });
    } finally {
      setBusy(false);
    }
  }

  async function archiveClient() {
    if (!confirmArchive) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/crm?entity=client&id=${confirmArchive.id}`, { method: "DELETE" });
      setFeedback({ type: "success", text: `Archived client "${confirmArchive.name}".` });
      setConfirmArchive(null);
      if (viewClientId === confirmArchive.id) setViewClientId(null);
      await load();
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to archive client" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Clients"
        subtitle="Dedicated client directory, credit exposure monitoring, and 360° account history"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={clearAllCache} title="Reset cached filters & unsaved form state">
              <RefreshCcw className="h-3.5 w-3.5" /> Clear All
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                downloadCsv(
                  "clients.csv",
                  ["Client Name", "TRN", "Phone", "Email", "Location", "Grade", ...(showPrices ? ["Credit Limit", "Old Balance", "Exposure"] : [])],
                  filteredClients.map((c) => [
                    c.name,
                    c.trnNumber || "",
                    c.phone || "",
                    c.email || "",
                    c.location || "",
                    c.gradeCategory?.name || "",
                    ...(showPrices ? [c.creditLimit, c.oldBalance, c.currentExposure] : []),
                  ]),
                )
              }
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </Button>
            {canCreate && (
              <Button size="sm" onClick={openNew}>
                <Plus className="h-3.5 w-3.5" /> New Client
              </Button>
            )}
          </>
        }
      />

      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />

      {/* Unique Client KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile tone="mint" label="Active Clients" value={String(allClients.length)} sub={`${filteredClients.length} matching filter`} />
        {showPrices && <><KpiTile tone="frost" label="Total Exposure" value={formatMoney(totalExposure, "")} sub="Open invoices + old balance" />
        <KpiTile tone="sky" label="Total Credit Pool" value={formatMoney(totalCreditLimit, "")} sub="Approved credit limits" />
        <KpiTile
          tone={nearLimitCount > 0 ? "amber" : "mint"}
          label="Credit Alerts"
          value={String(nearLimitCount)}
          sub={nearLimitCount > 0 ? "At ≥85% credit utilization" : "All accounts healthy"}
        /></>}
      </div>

      {/* Filter & View Switcher */}
      <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              className="pl-9"
              placeholder="Search client name, TRN, phone, email, location..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select className="w-48" value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)}>
            <option value="ALL">All Categories</option>
            {grades.map((g: any) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </Select>
          <Select className="w-44" value={callStatusFilter} onChange={(e) => setCallStatusFilter(e.target.value)}>
            <option value="ALL">All Call Statuses</option>
            {["HOT_ENQ", "COOL_ENQ", "WARM_ENQ", "DONT_CALL", "APPOINTMENT_DONE", "DEMO_DONE", "SALE_DONE"].map((cs) => (
              <option key={cs} value={cs}>{cs.replace(/_/g, " ")}</option>
            ))}
          </Select>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-zinc-700 dark:bg-zinc-800">
          <button
            type="button"
            onClick={() => setViewMode("cards")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
              viewMode === "cards"
                ? "bg-white text-slate-900 shadow-sm dark:bg-zinc-700 dark:text-white"
                : "text-slate-500 hover:text-slate-800 dark:text-zinc-400"
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" /> Cards
          </button>
          <button
            type="button"
            onClick={() => setViewMode("table")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
              viewMode === "table"
                ? "bg-white text-slate-900 shadow-sm dark:bg-zinc-700 dark:text-white"
                : "text-slate-500 hover:text-slate-800 dark:text-zinc-400"
            }`}
          >
            <List className="h-3.5 w-3.5" /> Table
          </button>
        </div>
      </Card>

      {/* Client Directory */}
      {filteredClients.length === 0 ? (
        <Card className="p-8">
          <EmptyState title="No clients found" />
        </Card>
      ) : viewMode === "cards" ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredClients.map((c: any) => {
            const limit = Number(c.creditLimit || 0);
            const exp = Number(c.currentExposure || 0);
            const pct = limit > 0 ? Math.min(100, Math.round((exp / limit) * 100)) : 0;
            const cEnquiries = enquiries.filter((e) => e.clientId === c.id || e.companyName === c.name);
            const cQuotes = quotations.filter((qt) => qt.clientId === c.id || qt.companyName === c.name);
            const initials = (c.name || "CL")
              .split(" ")
              .filter(Boolean)
              .slice(0, 2)
              .map((w: string) => w[0]?.toUpperCase())
              .join("");

            return (
              <Card key={c.id} className="p-5 flex flex-col justify-between gap-4 hover:shadow-md transition">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-sm font-extrabold text-brand-700 border border-brand-200 dark:bg-brand-900/30 dark:text-brand-300 dark:border-brand-700">
                        {initials}
                      </div>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setViewClientId(c.id)}
                          className="truncate text-left text-sm font-bold text-slate-900 hover:underline dark:text-stone-100 block w-full"
                        >
                          {c.name}
                        </button>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                          {c.gradeCategory?.name && <Badge label={c.gradeCategory.name} />}
                          {c.trnNumber && <span className="font-mono">TRN: {c.trnNumber}</span>}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5 text-xs text-slate-600 dark:text-zinc-300">
                    <div className="flex items-center gap-2"><Phone className="h-3.5 w-3.5 text-slate-400" /> <span>{c.phone || "—"}</span></div>
                    <div className="flex items-center gap-2 truncate"><Mail className="h-3.5 w-3.5 text-slate-400" /> <span className="truncate">{c.email || "—"}</span></div>
                    <div className="flex items-center gap-2 truncate"><MapPin className="h-3.5 w-3.5 text-slate-400" /> <span className="truncate">{c.location || c.address || "—"}</span></div>
                  </div>

                  {/* Credit Utilization Bar */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5 dark:border-zinc-700 dark:bg-zinc-800/60">
                    {showPrices && <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-500">Credit Exposure</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-stone-100">
                        {formatMoney(exp, "")} {limit > 0 ? `/ ${formatMoney(limit, "")}` : "(No limit)"}
                      </span>
                    </div>}
                    {limit > 0 && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-zinc-700">
                        <div
                          className={`h-full rounded-full transition-all ${
                            pct >= 90 ? "bg-rose-500" : pct >= 70 ? "bg-amber-500" : "bg-emerald-500"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span>{cEnquiries.length} Enquiries · {cQuotes.length} Quotes</span>
                      <span>Terms: {c.creditDays || 0}d</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-slate-100 pt-3 dark:border-zinc-800">
                  <Button size="sm" variant="secondary" onClick={() => setViewClientId(c.id)}>
                    <Eye className="h-3.5 w-3.5" /> 360° Profile
                  </Button>
                  <div className="flex items-center gap-1">
                    {canEdit && (
                      <Button size="sm" variant="ghost" aria-label="Edit client" onClick={() => openEdit(c)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-rose-600 hover:bg-rose-50"
                        aria-label="Archive client"
                        onClick={() => setConfirmArchive({ id: c.id, name: c.name })}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                <th className="py-2 pr-3">Client Name</th>
                <th className="py-2 pr-3">TRN</th>
                <th className="py-2 pr-3">Phone / Email</th>
                {showPrices && (
                  <>
                    <th className="py-2 pr-3">Credit Limit</th>
                    <th className="py-2 pr-3">Old Balance</th>
                    <th className="py-2 pr-3">Exposure</th>
                  </>
                )}
                <th className="py-2">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredClients.map((c: any) => (
                <tr key={c.id}>
                  <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-stone-100">
                    <button type="button" className="hover:underline text-left" onClick={() => setViewClientId(c.id)}>
                      {c.name}
                    </button>
                    <div className="text-[10px] text-slate-500">{c.location || c.gradeCategory?.name || ""}</div>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] whitespace-nowrap">{c.trnNumber || "—"}</td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    {c.phone}
                    <div className="text-[10px] text-slate-500">{c.email || ""}</div>
                  </td>
                  {showPrices && <><td className="py-2.5 pr-3 whitespace-nowrap">
                    {formatMoney(c.creditLimit, "")} ({c.creditDays}d)
                  </td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(c.oldBalance, "")}</td>
                  <td className="py-2.5 pr-3 font-bold text-slate-900 dark:text-stone-100 whitespace-nowrap">
                    {formatMoney(c.currentExposure, "")}
                  </td></>}
                  <td className="py-2.5 whitespace-nowrap">
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="secondary" aria-label="View client" onClick={() => setViewClientId(c.id)}>
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                      {canEdit && (
                        <Button size="sm" variant="ghost" aria-label="Edit client" onClick={() => openEdit(c)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-rose-600 hover:bg-rose-50"
                          aria-label="Archive client"
                          onClick={() => setConfirmArchive({ id: c.id, name: c.name })}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* 360° CLIENT PORTFOLIO MODAL */}
      <Modal
        open={Boolean(viewClientId)}
        onClose={() => setViewClientId(null)}
        title="Client 360° Profile"
        maxWidth="max-w-4xl"
      >
        {viewClientId && (() => {
          const c = allClients.find((x) => x.id === viewClientId);
          if (!c) return null;
          const cEnquiries = enquiries.filter((e) => e.clientId === c.id || e.companyName === c.name);
          const cQuotes = quotations.filter((qt) => qt.clientId === c.id || qt.companyName === c.name);
          return (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-zinc-700 dark:bg-zinc-800/50">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Building2 className="h-4 w-4 text-brand-600" />
                    <h2 className="text-base font-bold text-slate-900 dark:text-stone-100">{c.name}</h2>
                    {c.gradeCategory?.name && <Badge label={c.gradeCategory.name} />}
                  </div>
                  <div className="text-slate-500">
                    TRN: {c.trnNumber || "—"} · Phone: {c.phone || "—"} · Email: {c.email || "—"}
                  </div>
                  <div className="text-slate-500">Location / Address: {c.location || c.address || "—"}</div>
                </div>
                <div className="flex gap-2">
                  {canEdit && (
                    <Button size="sm" variant="secondary" onClick={() => { setViewClientId(null); openEdit(c); }}>
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </Button>
                  )}
                  <Link href={`/app/${companySlug}/crm`}>
                    <Button size="sm">Open CRM Pipeline</Button>
                  </Link>
                </div>
              </div>

              {showPrices && <div className="grid grid-cols-3 gap-3">
                <Card className="p-3">
                  <div className="text-[10px] uppercase text-slate-400">Credit Limit</div>
                  <div className="mt-1 font-mono text-sm font-bold">{formatMoney(c.creditLimit || 0, "")} ({c.creditDays || 0}d)</div>
                </Card>
                <Card className="p-3">
                  <div className="text-[10px] uppercase text-slate-400">Old Balance</div>
                  <div className="mt-1 font-mono text-sm font-bold">{formatMoney(c.oldBalance || 0, "")}</div>
                </Card>
                <Card className="p-3">
                  <div className="text-[10px] uppercase text-slate-400">Current Exposure</div>
                  <div className="mt-1 font-mono text-sm font-bold text-brand-700">{formatMoney(c.currentExposure || 0, "")}</div>
                </Card>
              </div>}

              <div className="grid gap-4 md:grid-cols-2">
                <Card className="p-4 space-y-2">
                  <div className="font-semibold uppercase text-slate-500">Enquiries ({cEnquiries.length})</div>
                  {cEnquiries.length === 0 ? (
                    <p className="text-slate-400">No enquiries linked yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {cEnquiries.map((e) => (
                        <div key={e.id} className="flex items-center justify-between rounded-lg border border-slate-100 p-2">
                          <div>
                            <div className="font-mono font-bold text-brand-700">{e.inquiryNo}</div>
                            <div className="text-[11px] text-slate-500 truncate max-w-[200px]">{e.scopeOfWorks}</div>
                          </div>
                          <Badge status={e.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card className="p-4 space-y-2">
                  <div className="font-semibold uppercase text-slate-500">Quotations ({cQuotes.length})</div>
                  {cQuotes.length === 0 ? (
                    <p className="text-slate-400">No quotations issued yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {cQuotes.map((qt) => (
                        <div key={qt.id} className="flex items-center justify-between rounded-lg border border-slate-100 p-2">
                          <div>
                            <div className="font-mono font-bold text-brand-700">{qt.quoteNo}</div>
                            <div className="text-[11px] text-slate-500">{formatDate(qt.quoteDate)}</div>
                          </div>
                          <div className="text-right">
                            {showPrices && <div className="font-mono font-bold">{formatMoney(qt.grandTotal, "")}</div>}
                            <Badge status={qt.clientStage} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
              {canEdit && showPrices && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs">
                    <span className="font-semibold text-slate-700">Old Balance:</span>{" "}
                    <span className="font-mono font-bold text-slate-900">{formatMoney(c.oldBalance || 0, "")}</span>
                    {c.callStatus && <span className="ml-2 rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700">{c.callStatus.replace(/_/g, " ")}</span>}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setOldBalModal({ client: c, mode: "ADD", amount: "" })}>+ Add Balance</Button>
                    <Button size="sm" onClick={() => setOldBalModal({ client: c, mode: "PAY", amount: "" })}>Pay Old Balance</Button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </Modal>

      {/* OLD BALANCE ADD / PAY MODAL */}
      <Modal open={Boolean(oldBalModal)} onClose={() => setOldBalModal(null)} title={`${oldBalModal?.mode === "PAY" ? "Pay" : "Add"} Old Balance — ${oldBalModal?.client?.name || ""}`}>
        {oldBalModal && (
          <form
            className="space-y-3 text-xs"
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch("/api/v1/crm", {
                method: "PATCH",
                body: JSON.stringify({ entity: "client_old_balance_adjust", id: oldBalModal.client.id, mode: oldBalModal.mode, amount: Number(oldBalModal.amount) }),
              });
              setOldBalModal(null);
              await load();
              setFeedback({ type: "success", text: `Updated old balance for ${oldBalModal.client.name}` });
            }}
          >
            <div className="rounded-lg bg-slate-50 p-2.5">Current Old Balance: <strong>{formatMoney(oldBalModal.client.oldBalance || 0, "")}</strong></div>
            <Field label="Amount" required>
              <Input type="number" step="0.01" min="0.01" required value={oldBalModal.amount} onChange={(e) => setOldBalModal({ ...oldBalModal, amount: e.target.value })} />
            </Field>
            <FormDraft id={`old-balance-${oldBalModal.client.id}-${oldBalModal.mode}`} value={oldBalModal.amount} onChange={(amount) => setOldBalModal({ ...oldBalModal, amount })} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOldBalModal(null)}>Cancel</Button>
              <Button type="submit">{oldBalModal.mode === "PAY" ? "Record Payment" : "Add Balance"}</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* NEW / EDIT CLIENT MODAL */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editingId ? "Edit Client" : "New Client"} maxWidth="max-w-2xl">
        <form className="space-y-3 text-xs" onSubmit={submitClient}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Client Name" required>
              <Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="TRN / Tax ID">
              <Input value={form.trnNumber || ""} onChange={(e) => setForm({ ...form, trnNumber: e.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Concern Person">
              <Input value={form.concernPerson || ""} onChange={(e) => setForm({ ...form, concernPerson: e.target.value })} placeholder="PRO / Contact" />
            </Field>
            <Field label="Call Status">
              <Select value={form.callStatus || ""} onChange={(e) => setForm({ ...form, callStatus: e.target.value })}>
                <option value="">— Select —</option>
                {["HOT_ENQ", "COOL_ENQ", "WARM_ENQ", "DONT_CALL", "APPOINTMENT_DONE", "DEMO_DONE", "SALE_DONE"].map((cs) => (
                  <option key={cs} value={cs}>{cs.replace(/_/g, " ")}</option>
                ))}
              </Select>
            </Field>
            <Field label="Call Notes">
              <Input value={form.callNotes || ""} onChange={(e) => setForm({ ...form, callNotes: e.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Phone" required>
              <Input required value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </Field>
            <Field label="Email">
              <Input type="email" value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Grade / Category">
              <Select value={form.gradeCategoryId || ""} onChange={(e) => setForm({ ...form, gradeCategoryId: e.target.value })}>
                <option value="">-- optional --</option>
                {grades.map((g: any) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Location / Region">
              <Input value={form.location || ""} onChange={(e) => setForm({ ...form, location: e.target.value })} />
            </Field>
            <Field label="Address">
              <Input value={form.address || ""} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {showPrices && <Field label="Credit Limit">
              <Input type="number" step="0.01" value={form.creditLimit ?? 0} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} />
            </Field>}
            <Field label="Credit Days">
              <Input type="number" value={form.creditDays ?? 30} onChange={(e) => setForm({ ...form, creditDays: e.target.value })} />
            </Field>
            {showPrices && <Field label="Old Balance">
              <Input type="number" step="0.01" value={form.oldBalance ?? 0} onChange={(e) => setForm({ ...form, oldBalance: e.target.value })} />
            </Field>}
          </div>
          <Field label="Notes">
            <Textarea rows={2} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
          <FormDraft id={`client-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{editingId ? "Save Changes" : "Create Client"}</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmArchive)}
        onCancel={() => setConfirmArchive(null)}
        onConfirm={archiveClient}
        title="Archive Client"
        description={`Archive "${confirmArchive?.name}"? Existing invoices and project history are preserved.`}
        busy={busy}
      />
    </div>
  );
}
