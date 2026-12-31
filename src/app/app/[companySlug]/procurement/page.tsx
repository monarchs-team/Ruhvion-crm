"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Pencil, Plus, Trash2, Download } from "lucide-react";
import { useHashView } from "@/lib/useHashView";
import { ApiError, useTenantApi } from "@/lib/useTenantApi";
import { AskBudget } from "@/components/app/ExpenseHelpers";
import type { CostCategory } from "@/lib/projectMoney";
import { usePermissions } from "@/components/app/PermissionsContext";
import { canOrderSupplies, canSetOrderLimits, canViewBank } from "@/lib/permissions";
import { AlertBanner, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, PageRecordsSkeleton, Select, Tabs } from "@/components/ui/primitives";
import { formatDate, formatMoney } from "@/lib/utils";
import { FormDraft } from "@/components/app/FormDraft";
import { JobCode } from "@/components/app/JobCode";

const TABS = ["vendors", "pos", "bills", "inventory", "movements", "approval_levels", "vendor_soa"] as const;
type TabId = (typeof TABS)[number];
/** These show supplier prices, so people without price access do not have them. */
const PRICED_TABS = ["pos", "bills", "approval_levels", "vendor_soa"];

export default function ProcurementPage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { apiFetch } = useTenantApi(companySlug);
  const { can, role, showPrices } = usePermissions();
  const [tab, setTab] = useState<TabId>("vendors");
  const [data, setData] = useState<any>(null);
  const [modal, setModal] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "delete" | "patch"; entity: string; id: string; title: string; desc: string; label: string } | null>(null);
  const [soaVendorId, setSoaVendorId] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState<{ error: string; projectId: string; category: CostCategory; amount: number } | null>(null);

  const canCreate = can("procurement", "create");
  const canEdit = can("procurement", "edit");
  const canOrder = canOrderSupplies(role);
  const showLimits = showPrices && canViewBank(role);
  const canApprove = can("procurement", "approve");
  const canDelete = can("procurement", "delete");

  const load = useCallback(async () => {
    const json = await apiFetch("/api/v1/procurement");
    setData(json);
  }, [apiFetch]);

  useEffect(() => {
    load().catch((e) => setFeedback({ type: "error", text: e.message }));
  }, [load]);

  useHashView((view) => {
    if ((TABS as readonly string[]).includes(view) && (showPrices || !PRICED_TABS.includes(view)) && (showLimits || view !== "approval_levels")) setTab(view as TabId);
  });

  async function submit(entity: string, payload: Record<string, any>) {
    setFeedback(null);
    setOver(null);
    try {
      if (editingId) {
        await apiFetch("/api/v1/procurement", { method: "PATCH", body: JSON.stringify({ entity, id: editingId, ...payload }) });
        setFeedback({ type: "success", text: "Updated successfully." });
      } else {
        const created = await apiFetch("/api/v1/procurement", { method: "POST", body: JSON.stringify({ entity, ...payload }) });
        setFeedback({ type: "success", text: entity === "purchase_order" && created.status === "DRAFT" ? `${created.poNo} created. It now waits for approval.` : "Created successfully." });
      }
      setModal(null);
      setEditingId(null);
      setForm({});
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.data.overBudget) return setOver({ error: e.message, ...e.data.overBudget });
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Failed" });
    }
  }

  async function setPoStatus(po: { id: string }, status: string, text: string) {
    try {
      await apiFetch("/api/v1/procurement", { method: "PATCH", body: JSON.stringify({ entity: "po_status", id: po.id, status }) });
      await load();
      setFeedback({ type: "success", text });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Failed" });
    }
  }

  async function runConfirmed() {
    if (!confirm) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (confirm.kind === "delete") {
        await apiFetch(`/api/v1/procurement?entity=${encodeURIComponent(confirm.entity)}&id=${encodeURIComponent(confirm.id)}`, { method: "DELETE" });
      } else {
        await apiFetch("/api/v1/procurement", { method: "PATCH", body: JSON.stringify({ entity: confirm.entity, id: confirm.id }) });
      }
      setConfirm(null);
      await load();
      setFeedback({ type: "success", text: "Action completed successfully." });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Action failed" });
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <PageRecordsSkeleton kpiCount={4} tabsCount={5} rows={7} columns={6} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Procurement & Inventory"
        subtitle="Suppliers, subcontractors, purchase orders, vendor bills & live stock movements"
        actions={
          canCreate && (tab !== "pos" || canOrder) && (tab !== "approval_levels" || canSetOrderLimits(role)) && (
            <Button size="sm" onClick={() => { setEditingId(null); setForm({ vendorType: "SUPPLIER", poType: "MATERIAL", sourceType: "PROJECT", hasVat: true, movementType: "GRN", levelNumber: (data.poApprovalLevels?.length || 0) + 1, requiredApprovers: 1 }); setModal(tab === "pos" ? "purchase_order" : tab === "bills" ? "purchase_bill" : tab === "inventory" ? "item" : tab === "movements" ? "stock_movement" : tab === "approval_levels" ? "po_approval_level" : "vendor"); }}>
              <Plus className="h-3.5 w-3.5" /> New {tab === "pos" ? "PO" : tab === "bills" ? "Bill" : tab === "inventory" ? "Item" : tab === "movements" ? "Stock Move" : tab === "approval_levels" ? "Approval Level" : "Vendor"}
            </Button>
          )
        }
      />

      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />

      <Tabs
        active={tab}
        onChange={(id) => setTab(id as TabId)}
        tabs={[
          { id: "vendors", label: "Vendors & Subcontractors", count: data.vendors.length },
          ...(showPrices ? [{ id: "pos", label: "Purchase Orders", count: data.purchaseOrders.length }, { id: "bills", label: "Vendor Bills", count: data.purchaseBills.length }] : []),
          { id: "inventory", label: "Inventory Items", count: data.items.length },
          { id: "movements", label: "Stock Movements", count: data.movements.length },
          ...(showLimits ? [{ id: "approval_levels", label: "PO Approval Levels", count: (data.poApprovalLevels || []).length }] : []),
          ...(showPrices ? [{ id: "vendor_soa", label: "Vendor SOA & VAT", count: data.vendors.length }] : []),
        ]}
      />

      {tab === "vendors" && (
        <Card className="p-4 overflow-x-auto">
          {data.vendors.length === 0 ? <EmptyState title="No vendors or subcontractors yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Trade</th><th className="py-2 pr-3 whitespace-nowrap">Phone</th><th className="py-2 pr-3">TRN</th>{showPrices && <th className="py-2 pr-3 whitespace-nowrap">Old Balance</th>}<th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.vendors.map((v: any) => (
                  <tr key={v.id}>
                    <td className="py-2.5 pr-3"><Badge label={v.vendorType} className={v.vendorType === "SUBCONTRACTOR" ? "bg-purple-50 text-purple-700 border-purple-200" : ""} /></td>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">{v.name}</td>
                    <td className="py-2.5 pr-3">{v.trade || "—"}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{v.phone}</td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] whitespace-nowrap">{v.trnNumber || "—"}</td>
                    {showPrices && <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(v.oldBalance, "")}</td>}
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {canEdit && <Button size="sm" variant="ghost" aria-label="Edit vendor" onClick={() => { setEditingId(v.id); setForm(v); setModal("vendor"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Archive vendor" onClick={() => setConfirm({ kind: "delete", entity: "vendor", id: v.id, title: "Archive Vendor?", desc: `Archive "${v.name}"? Past POs and bills are preserved.`, label: "Archive" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "pos" && (
        <Card className="p-4 overflow-x-auto">
          {data.purchaseOrders.length === 0 ? <EmptyState title="No purchase orders yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">PO No</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Vendor</th><th className="py-2 pr-3 whitespace-nowrap">Project</th><th className="py-2 pr-3 whitespace-nowrap">Grand Total</th><th className="py-2 pr-3">Retention</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.purchaseOrders.map((p: any) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">{p.poNo}</td>
                    <td className="py-2.5 pr-3"><Badge label={p.poType} /></td>
                    <td className="py-2.5 pr-3 font-semibold">{p.vendor?.name}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono text-[11px]">{p.project?.projectCode || "General"}<JobCode id={p.projectId} /></td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-bold">{formatMoney(p.grandTotal, "")}</td>
                    <td className="py-2.5 pr-3">{p.retentionPercent > 0 ? `${p.retentionPercent}%` : "—"}</td>
                    <td className="py-2.5 pr-3">
                      <Badge status={p.status} />
                    </td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {canOrder && canApprove && ["DRAFT", "REJECTED"].includes(p.status) && <Button size="sm" onClick={() => setPoStatus(p, "APPROVED", `${p.poNo} approved`)}>Approve</Button>}
                        {canOrder && p.status === "APPROVED" && <Button size="sm" onClick={() => setPoStatus(p, "ISSUED", `${p.poNo} is sent to the supplier`)}>Sent to supplier</Button>}
                        {canOrder && ["APPROVED", "ISSUED", "SENT"].includes(p.status) && <Button size="sm" variant="ghost" onClick={() => setPoStatus(p, "DRAFT", `${p.poNo} can be changed again and needs approval`)}>Reopen</Button>}
                        {canOrder && !["DRAFT", "REJECTED", "CANCELLED", "RECEIVED", "INVOICED"].includes(p.status) && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setPoStatus(p, "RECEIVED", `${p.poNo} marked as Received`)}
                          >
                            Receive Goods
                          </Button>
                        )}
                        {canOrder && !["CANCELLED", "RECEIVED", "INVOICED"].includes(p.status) && <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setPoStatus(p, "CANCELLED", `${p.poNo} is cancelled`)}>Cancel</Button>}
                        {canOrder && <Button size="sm" variant="ghost" aria-label="Edit PO" onClick={() => { setEditingId(p.id); setForm(p); setModal("purchase_order"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete PO" onClick={() => setConfirm({ kind: "delete", entity: "purchase_order", id: p.id, title: "Delete Purchase Order?", desc: `Delete ${p.poNo}? You can restore it in Settings, Deleted records.`, label: "Delete" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "bills" && (
        <Card className="p-4 overflow-x-auto">
          {data.purchaseBills.length === 0 ? <EmptyState title="No vendor bills yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Bill No</th><th className="py-2 pr-3">Source</th><th className="py-2 pr-3">Vendor</th><th className="py-2 pr-3 whitespace-nowrap">Total</th><th className="py-2 pr-3 whitespace-nowrap">Paid</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.purchaseBills.map((b: any) => (
                  <tr key={b.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">{b.billNo}</td>
                    <td className="py-2.5 pr-3"><Badge label={b.sourceType} /></td>
                    <td className="py-2.5 pr-3 font-semibold">{b.vendor?.name}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-bold">{formatMoney(b.totalAmount, "")}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-emerald-700">{formatMoney(b.paidAmount, "")}</td>
                    <td className="py-2.5 pr-3"><Badge status={b.status} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {canEdit && b.status !== "VOID" && <Button size="sm" variant="ghost" aria-label="Edit bill" onClick={() => { setEditingId(b.id); setForm(b); setModal("purchase_bill"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canApprove && b.status !== "VOID" && <Button size="sm" variant="secondary" onClick={() => setConfirm({ kind: "patch", entity: "bill_void", id: b.id, title: "Void Vendor Bill?", desc: `Mark ${b.billNo} as VOID?`, label: "Void" })}>Void</Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "inventory" && (
        <Card className="p-4 overflow-x-auto">
          {data.items.length === 0 ? <EmptyState title="No inventory items yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">SKU</th><th className="py-2 pr-3">Item Name</th>{showPrices && <th className="py-2 pr-3">Unit Cost</th>}<th className="py-2 pr-3 whitespace-nowrap">In Stock</th><th className="py-2 pr-3">Reorder</th><th className="py-2 pr-3">State</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((i: any) => {
                  const low = i.stockQty <= i.reorderLevel;
                  return (
                    <tr key={i.id}>
                      <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold">{i.sku}</td>
                      <td className="py-2.5 pr-3 font-semibold text-slate-900">{i.name}</td>
                      {showPrices && <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(i.unitCost, "")}</td>}
                      <td className="py-2.5 pr-3 whitespace-nowrap font-bold">{i.stockQty} {i.unit}</td>
                      <td className="py-2.5 pr-3">{i.reorderLevel}</td>
                      <td className="py-2.5 pr-3"><Badge label={low ? "LOW STOCK" : "HEALTHY"} className={low ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"} /></td>
                      <td className="py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          {canEdit && <Button size="sm" variant="ghost" aria-label="Edit item" onClick={() => { setEditingId(i.id); setForm(i); setModal("item"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                          {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Archive item" onClick={() => setConfirm({ kind: "delete", entity: "item", id: i.id, title: "Archive Inventory Item?", desc: `Archive "${i.name}" (${i.sku})?`, label: "Archive" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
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

      {tab === "movements" && (
        <Card className="p-4 overflow-x-auto">
          {data.movements.length === 0 ? <EmptyState title="No stock movements recorded" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Date</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Item</th><th className="py-2 pr-3 whitespace-nowrap">Qty</th><th className="py-2 pr-3">Project</th><th className="py-2 pr-3">Notes</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.movements.map((m: any) => (
                  <tr key={m.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(m.movedAt)}</td>
                    <td className="py-2.5 pr-3"><Badge label={m.movementType.replace(/_/g, " ")} /></td>
                    <td className="py-2.5 pr-3 font-semibold">{m.item?.name} ({m.item?.sku})</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-bold">{m.qty} {m.item?.unit}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono text-[11px]">{m.project?.projectCode || "Store"}<JobCode id={m.projectId} /></td>
                    <td className="py-2.5 pr-3 text-slate-600">{m.notes || m.referenceNo || "—"}</td>
                    <td className="py-2.5 whitespace-nowrap">
                      {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete movement" onClick={() => setConfirm({ kind: "delete", entity: "stock_movement", id: m.id, title: "Reverse Stock Movement?", desc: `Delete this ${m.movementType} entry and roll back ${m.qty} ${m.item?.unit}?`, label: "Reverse" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "approval_levels" && (
        <Card className="p-4 overflow-x-auto">
          {!(data.poApprovalLevels || []).length ? <EmptyState title="No PO approval levels configured" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Level #</th><th className="py-2 pr-3">Level Name</th><th className="py-2 pr-3">Amount Limit</th><th className="py-2 pr-3">Required Designations</th><th className="py-2 pr-3">Approvers</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {(data.poApprovalLevels || []).map((lv: any) => (
                  <tr key={lv.id}>
                    <td className="py-2.5 pr-3 font-mono font-bold text-brand-700">L{lv.levelNumber}</td>
                    <td className="py-2.5 pr-3 font-semibold">{lv.levelName}</td>
                    <td className="py-2.5 pr-3">{lv.amountLimit !== null ? formatMoney(lv.amountLimit, "") : "Unlimited"}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{lv.requiredDesignations || "Any"}</td>
                    <td className="py-2.5 pr-3">{lv.requiredApprovers}</td>
                    <td className="py-2.5">
                      {canDelete && <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setConfirm({ kind: "delete", entity: "po_approval_level", id: lv.id, title: "Delete Approval Level?", desc: `Remove ${lv.levelName}?`, label: "Delete" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "vendor_soa" && (() => {
        const vPos = soaVendorId ? (data.purchaseOrders || []).filter((p: any) => p.vendorId === soaVendorId) : [];
        const vBills = soaVendorId ? (data.purchaseBills || []).filter((b: any) => b.vendorId === soaVendorId) : [];
        const totalVat = (data.purchaseBills || []).reduce((s: number, b: any) => s + Number(b.taxAmount || 0), 0);
        return (
          <div className="space-y-4">
            <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Vendor Statement of Account (SOA) &amp; Purchase VAT</h3>
                <p className="text-xs text-slate-500">Total Purchase VAT across bills: <strong>{formatMoney(totalVat, "")}</strong></p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select className="w-60" value={soaVendorId} onChange={(e) => setSoaVendorId(e.target.value)}>
                  <option value="">— Select Vendor for SOA —</option>
                  {data.vendors.map((v: any) => <option key={v.id} value={v.id}>{v.name} ({v.vendorType})</option>)}
                </Select>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const rows = (data.purchaseBills || []).map((b: any) => [b.billNo, b.vendor?.name || "", b.sourceType, b.baseAmount, b.taxAmount, b.totalAmount, b.paidAmount, b.status]);
                    const csv = ["Bill No,Vendor,Source,Base,VAT,Total,Paid,Status", ...rows.map((r: any[]) => r.join(","))].join("\n");
                    const blob = new Blob([csv], { type: "text/csv" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "purchase-vat-report.csv";
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  <Download className="h-3.5 w-3.5" /> Export Purchase VAT CSV
                </Button>
              </div>
            </Card>
            {soaVendorId && (
              <Card className="p-4 overflow-x-auto space-y-3">
                <div className="text-xs font-semibold uppercase text-slate-500">POs ({vPos.length}) &amp; Bills ({vBills.length})</div>
                <table className="w-full text-left text-xs">
                  <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Doc No</th><th className="py-2 pr-3">Kind</th><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">VAT</th><th className="py-2">Status</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {vPos.map((p: any) => (
                      <tr key={p.id}><td className="py-2 pr-3 font-mono font-bold text-brand-700">{p.poNo}</td><td className="py-2 pr-3">PO</td><td className="py-2 pr-3">{formatDate(p.poDate)}</td><td className="py-2 pr-3 font-semibold">{formatMoney(p.grandTotal, "")}</td><td className="py-2 pr-3">{formatMoney(p.taxAmount, "")}</td><td className="py-2"><Badge status={p.status} /></td></tr>
                    ))}
                    {vBills.map((b: any) => (
                      <tr key={b.id}><td className="py-2 pr-3 font-mono font-bold">{b.billNo}</td><td className="py-2 pr-3">Bill</td><td className="py-2 pr-3">{formatDate(b.billDate)}</td><td className="py-2 pr-3 font-semibold">{formatMoney(b.totalAmount, "")}</td><td className="py-2 pr-3">{formatMoney(b.taxAmount, "")}</td><td className="py-2"><Badge status={b.status} /></td></tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}
          </div>
        );
      })()}

      {/* MODALS */}
      <Modal open={modal === "po_approval_level"} onClose={() => setModal(null)} title="Add / Update PO Approval Level">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("po_approval_level", form); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Level Number" required><Input type="number" min={1} required value={form.levelNumber ?? 1} onChange={(e) => setForm({ ...form, levelNumber: e.target.value })} /></Field>
            <Field label="Level Name" required><Input required value={form.levelName || ""} onChange={(e) => setForm({ ...form, levelName: e.target.value })} placeholder="e.g. Manager Approval" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount Limit"><Input type="number" step="0.01" value={form.amountLimit ?? ""} onChange={(e) => setForm({ ...form, amountLimit: e.target.value || null })} placeholder="Leave blank for unlimited" /></Field>
            <Field label="Required Approvers" required><Input type="number" min={1} required value={form.requiredApprovers ?? 1} onChange={(e) => setForm({ ...form, requiredApprovers: e.target.value })} /></Field>
          </div>
          <Field label="Required Designations"><Input value={form.requiredDesignations || ""} onChange={(e) => setForm({ ...form, requiredDesignations: e.target.value })} placeholder="e.g. Manager, Finance Director" /></Field>
          <FormDraft id={`procurement-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Level</Button></div>
        </form>
      </Modal>
      <Modal open={modal === "vendor"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Vendor / Subcontractor" : "Add Vendor / Subcontractor"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("vendor", form); }}>
          <Field label="Type"><Select value={form.vendorType || "SUPPLIER"} onChange={(e) => setForm({ ...form, vendorType: e.target.value })}><option value="SUPPLIER">Supplier</option><option value="SUBCONTRACTOR">Subcontractor</option></Select></Field>
          <Field label="Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone" required><Input required value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label="Trade"><Input value={form.trade || ""} onChange={(e) => setForm({ ...form, trade: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="TRN Number"><Input value={form.trnNumber || ""} onChange={(e) => setForm({ ...form, trnNumber: e.target.value })} /></Field>
            {showPrices && <Field label="Old Balance"><Input type="number" value={form.oldBalance ?? 0} onChange={(e) => setForm({ ...form, oldBalance: e.target.value })} /></Field>}
          </div>
          <FormDraft id={`procurement-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "purchase_order"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Purchase Order" : "Create Purchase Order"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("purchase_order", form); }}>
          {!editingId && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="PO Type"><Select value={form.poType || "MATERIAL"} onChange={(e) => setForm({ ...form, poType: e.target.value })}><option value="MATERIAL">Material PO</option><option value="SUBCONTRACT">Subcontract PO</option></Select></Field>
              <Field label="Vendor" required><Select required value={form.vendorId || ""} onChange={(e) => setForm({ ...form, vendorId: e.target.value })}><option value="">Select</option>{data.vendors.map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></Field>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Subtotal" required><Input type="number" required value={form.subtotal ?? ""} onChange={(e) => setForm({ ...form, subtotal: e.target.value })} /></Field>
            <Field label="Retention %"><Input type="number" value={form.retentionPercent ?? 0} onChange={(e) => setForm({ ...form, retentionPercent: e.target.value })} /></Field>
          </div>
          <Field label="Notes / Description"><Input value={form.notes || form.description || ""} onChange={(e) => setForm({ ...form, notes: e.target.value, description: e.target.value })} /></Field>
          <FormDraft id={`procurement-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save PO</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "purchase_bill"} onClose={() => { setModal(null); setOver(null); setEditingId(null); }} title={editingId ? "Edit Vendor Bill" : "Record Vendor Bill"}>
        <form className="space-y-3" onChange={() => setOver(null)} onSubmit={(e) => { e.preventDefault(); submit("purchase_bill", { ...form, projectId: form.sourceType === "OVERHEAD" ? "" : form.projectId }); }}>
          {!editingId && (
            <>
              <Field label="Vendor" required><Select required value={form.vendorId || ""} onChange={(e) => setForm({ ...form, vendorId: e.target.value })}><option value="">Select</option>{data.vendors.map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></Field>
              <Field label="Source Type"><Select value={form.sourceType || "PROJECT"} onChange={(e) => setForm({ ...form, sourceType: e.target.value })}><option value="PROJECT">BOQ / Project</option><option value="JOBCARD">Jobcard</option><option value="OVERHEAD">Common / Overhead</option></Select></Field>
              {form.sourceType !== "OVERHEAD" && <Field label="Project"><Select value={form.projectId || ""} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">None</option>{data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.projectCode}, {p.name}</option>)}</Select></Field>}
            </>
          )}
          <Field label="Vendor Bill Ref"><Input value={form.vendorBillNo || ""} onChange={(e) => setForm({ ...form, vendorBillNo: e.target.value })} /></Field>
          <Field label="Base Amount" required><Input type="number" required value={form.baseAmount ?? ""} onChange={(e) => setForm({ ...form, baseAmount: e.target.value })} /></Field>
          <Field label="Particulars"><Input value={form.particulars || ""} onChange={(e) => setForm({ ...form, particulars: e.target.value })} /></Field>
          {over && <AskBudget over={over} apiFetch={apiFetch} onAsked={() => { setOver(null); setModal(null); setEditingId(null); setFeedback({ type: "success", text: "The Manager was asked for more budget. Enter the bill again after it is approved." }); }} />}
          <FormDraft id={`procurement-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => { setModal(null); setOver(null); }}>Cancel</Button><Button type="submit">Save Bill</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "item"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Inventory Item" : "Create Inventory Item"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("item", form); }}>
          <div className="grid grid-cols-2 gap-3">
            {!editingId && <Field label="SKU" required><Input required value={form.sku || ""} onChange={(e) => setForm({ ...form, sku: e.target.value })} /></Field>}
            <Field label="Unit"><Input value={form.unit || "PCS"} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></Field>
          </div>
          <Field label="Item Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <div className="grid grid-cols-3 gap-3">
            {showPrices && <Field label="Unit Cost"><Input type="number" value={form.unitCost ?? 0} onChange={(e) => setForm({ ...form, unitCost: e.target.value })} /></Field>}
            {!editingId && <Field label="Initial Qty"><Input type="number" value={form.stockQty ?? 0} onChange={(e) => setForm({ ...form, stockQty: e.target.value })} /></Field>}
            <Field label="Reorder Level"><Input type="number" value={form.reorderLevel ?? 0} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} /></Field>
          </div>
          <FormDraft id={`procurement-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Item</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "stock_movement"} onClose={() => setModal(null)} title="Log Stock Movement">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("stock_movement", form); }}>
          <Field label="Item" required><Select required value={form.itemId || ""} onChange={(e) => setForm({ ...form, itemId: e.target.value })}><option value="">Select item</option>{data.items.map((i: any) => <option key={i.id} value={i.id}>{i.name} ({i.stockQty} {i.unit})</option>)}</Select></Field>
          <Field label="Movement Type"><Select value={form.movementType || "GRN"} onChange={(e) => setForm({ ...form, movementType: e.target.value })}><option value="GRN">GRN (Stock In)</option><option value="ISSUE_TO_PROJECT">Issue to Project (Out)</option><option value="RETURN">Return (In)</option><option value="TRANSFER">Stock Transfer</option><option value="ADJUSTMENT">Stock Adjustment</option></Select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Qty" required><Input type="number" required value={form.qty || ""} onChange={(e) => setForm({ ...form, qty: e.target.value })} /></Field>
            <Field label="Project"><Select value={form.projectId || ""} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">Store</option>{data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.projectCode}</option>)}</Select></Field>
          </div>
          <Field label="Notes"><Input value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <FormDraft id={`procurement-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Post Movement</Button></div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.title || "Confirm"}
        description={confirm?.desc || ""}
        confirmLabel={confirm?.label || "Confirm"}
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={runConfirmed}
      />
    </div>
  );
}
