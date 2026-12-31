"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { ArrowLeftRight, Download, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { useHashView } from "@/lib/useHashView";
import { ApiError, useTenantApi } from "@/lib/useTenantApi";
import { DocumentButtons } from "@/components/app/DocumentButtons";
import { ProjectMoney } from "@/components/app/ProjectMoney";
import { AskBudget, FilePicker } from "@/components/app/ExpenseHelpers";
import { CATEGORY_LABELS, COST_CATEGORIES, isCategory, type CostCategory } from "@/lib/projectMoney";
import { usePermissions } from "@/components/app/PermissionsContext";
import { canViewBank } from "@/lib/permissions";
import { AlertBanner, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, PageRecordsSkeleton, Select, Tabs } from "@/components/ui/primitives";
import { formatDate, formatMoney } from "@/lib/utils";
import { FormDraft } from "@/components/app/FormDraft";
import { JobCode } from "@/components/app/JobCode";

const TABS = ["invoices", "billing", "payments", "receivables", "expenses", "cheques", "accounts", "pnl", "daybook"] as const;
type TabId = (typeof TABS)[number];

export default function FinancePage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { apiFetch } = useTenantApi(companySlug);
  const { can, role } = usePermissions();
  const [tab, setTab] = useState<TabId>("invoices");
  const [data, setData] = useState<any>(null);
  const [modal, setModal] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "delete" | "patch"; title: string; desc: string; label: string; entity: string; id: string; status?: string } | null>(null);
  const [soaClientId, setSoaClientId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [dayBookDate, setDayBookDate] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [moneyOf, setMoneyOf] = useState<string | null>(null);
  const [over, setOver] = useState<{ error: string; projectId: string; category: CostCategory; amount: number } | null>(null);

  const canCreate = can("finance", "create");
  const canEdit = can("finance", "edit");
  const canApprove = can("finance", "approve");
  const canDelete = can("finance", "delete");

  const load = useCallback(async () => {
    const json = await apiFetch("/api/v1/finance");
    setData(json);
  }, [apiFetch]);

  useEffect(() => {
    load().catch((e) => setFeedback({ type: "error", text: e.message }));
  }, [load]);

  useHashView((view, id) => {
    setMoneyOf(view === "billing" || view === "pnl" ? id || null : null);
    if ((TABS as readonly string[]).includes(view) && (canViewBank(role) || (view !== "cheques" && view !== "accounts"))) setTab(view as TabId);
  });

  async function submit(entity: string, payload: Record<string, any>) {
    setFeedback(null);
    setOver(null);
    try {
      if (editingId) {
        await apiFetch("/api/v1/finance", { method: "PATCH", body: JSON.stringify({ entity, id: editingId, ...payload }) });
        setFeedback({ type: "success", text: "Record updated successfully." });
      } else {
        await apiFetch("/api/v1/finance", { method: "POST", body: JSON.stringify({ entity, ...payload }) });
        setFeedback({ type: "success", text: "Record posted successfully." });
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

  async function runConfirmed() {
    if (!confirm) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (confirm.kind === "delete") {
        await apiFetch(`/api/v1/finance?entity=${encodeURIComponent(confirm.entity)}&id=${encodeURIComponent(confirm.id)}`, { method: "DELETE" });
      } else {
        await apiFetch("/api/v1/finance", { method: "PATCH", body: JSON.stringify({ entity: confirm.entity, id: confirm.id, status: confirm.status }) });
      }
      setConfirm(null);
      await load();
      setFeedback({ type: "success", text: "Action completed and logged." });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Action failed" });
    } finally {
      setBusy(false);
    }
  }

  if (!data && feedback?.type === "error") return <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />;
  if (!data) return <PageRecordsSkeleton kpiCount={4} tabsCount={6} rows={7} columns={6} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Finance & Accounting"
        subtitle="Billing, receipts, credit settlements, old balances, PDC cheques, expenses & banking"
        actions={
          <>
            {tab === "invoices" && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const csv = [
                    "Invoice No,Type,Client,Date,Subtotal,VAT,Grand Total,Paid,Status",
                    ...data.invoices.map((i: any) => [i.invoiceNo, i.invoiceType, i.client?.name || "", formatDate(i.invoiceDate), i.subtotal || 0, i.taxAmount || 0, i.grandTotal, i.paidAmount, i.status].join(",")),
                  ].join("\n");
                  const blob = new Blob([csv], { type: "text/csv" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "sales-vat-report.csv";
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <Download className="h-3.5 w-3.5" /> Sales VAT CSV
              </Button>
            )}
            {tab === "accounts" && canCreate && (
              <Button variant="secondary" size="sm" onClick={() => { setEditingId(null); setForm({}); setModal("transfer"); }}>
                <ArrowLeftRight className="h-3.5 w-3.5" /> Transfer
              </Button>
            )}
            {canCreate && tab !== "billing" && tab !== "pnl" && (
              <Button size="sm" onClick={() => { setEditingId(null); setForm({ invoiceType: "STANDARD", paymentType: "RECEIPT", method: "CASH", direction: "RECEIVED", accountType: "BANK", hasVat: true }); setOver(null); setModal(tab === "payments" ? "payment" : tab === "expenses" ? "expense" : tab === "cheques" ? "cheque" : tab === "accounts" ? "account" : "invoice"); }}>
                <Plus className="h-3.5 w-3.5" /> New {tab === "payments" ? "Receipt / Payment" : tab === "expenses" ? "Expense" : tab === "cheques" ? "PDC Cheque" : tab === "accounts" ? "Account" : "Invoice"}
              </Button>
            )}
          </>
        }
      />

      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />

      <Tabs
        active={tab}
        onChange={(id) => setTab(id as TabId)}
        tabs={[
          { id: "invoices", label: "Invoices", count: data.invoices.length },
          { id: "billing", label: "Billing" },
          { id: "payments", label: "Payments & Receipts", count: data.payments.length },
          { id: "receivables", label: "Receivables & Old Bal", count: data.receivables.length },
          { id: "expenses", label: "Expenses", count: data.expenses.length },
          ...(data.canViewBank ? [{ id: "cheques", label: "Cheques (PDC)", count: data.cheques.length }, { id: "accounts", label: "Accounts & Banking", count: data.accounts.length }] : []),
          { id: "pnl", label: "Budget & Profit" },
          { id: "daybook", label: "Daybook & SOA", count: (data.payments?.length || 0) + (data.expenses?.length || 0) },
        ]}
      />

      {tab === "invoices" && (
        <Card className="p-4 overflow-x-auto">
          {data.invoices.length === 0 ? <EmptyState title="No invoices yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Invoice No</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Client</th><th className="py-2 pr-3 whitespace-nowrap">Total</th><th className="py-2 pr-3 whitespace-nowrap">Paid</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.invoices.map((i: any) => (
                  <tr key={i.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">{i.invoiceNo}</td>
                    <td className="py-2.5 pr-3"><Badge label={i.invoiceType} /></td>
                    <td className="py-2.5 pr-3 font-semibold">{i.client?.name}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-bold">{formatMoney(i.grandTotal, "")}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-emerald-700">{formatMoney(i.paidAmount, "")}</td>
                    <td className="py-2.5 pr-3"><Badge status={i.status} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <DocumentButtons type="invoice" id={i.id} number={i.invoiceNo} email={canEdit && !["VOID", "DRAFT"].includes(i.status)} onSent={(text) => setFeedback({ type: "success", text })} />
                        {canEdit && i.status !== "VOID" && <Button size="sm" variant="ghost" aria-label="Edit invoice" onClick={() => { setEditingId(i.id); setForm({ lpoNumber: i.lpoNumber || "", notes: i.notes || "", dueDate: i.dueDate ? formatDate(i.dueDate) : "" }); setModal("invoice_edit"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canApprove && i.status !== "VOID" && i.status !== "PAID" && (
                          <Button size="sm" variant="secondary" onClick={() => setConfirm({ kind: "patch", entity: "invoice_void", id: i.id, title: "Void Invoice?", desc: `Mark ${i.invoiceNo} as VOID? This preserves audit history.`, label: "Void Invoice" })}>Void</Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {(tab === "billing" || tab === "pnl") && (
        <ProjectMoney
          key={tab}
          view={tab}
          apiFetch={apiFetch}
          openId={moneyOf}
          onOpen={(id) => {
            setMoneyOf(id);
            if (id) window.location.hash = `${tab}/${id}`;
            else window.history.replaceState(null, "", window.location.pathname + window.location.search);
          }}
          onChanged={(text) => { setFeedback({ type: "success", text }); load().catch(() => {}); }}
        />
      )}

      {tab === "payments" && (
        <Card className="p-4 overflow-x-auto">
          {data.payments.length === 0 ? <EmptyState title="No payments posted yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Voucher</th><th className="py-2 pr-3 whitespace-nowrap">Date</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Method</th><th className="py-2 pr-3">Party</th><th className="py-2 pr-3 whitespace-nowrap">Amount</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.payments.map((p: any) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">{p.voucherNo}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(p.paymentDate)}</td>
                    <td className="py-2.5 pr-3"><Badge label={p.paymentType.replace(/_/g, " ")} /></td>
                    <td className="py-2.5 pr-3">{p.method}</td>
                    <td className="py-2.5 pr-3 font-semibold">{p.client?.name || p.vendor?.name || "—"}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-bold">{formatMoney(p.amount, "")}</td>
                    <td className="py-2.5 pr-3"><Badge status={p.status} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                      <DocumentButtons type="receipt" id={p.id} number={p.voucherNo} email={canEdit && p.status === "POSTED" && Boolean(p.client) && ["RECEIPT", "ADVANCE"].includes(p.paymentType)} onSent={(text) => setFeedback({ type: "success", text })} />
                      {canApprove && p.status === "POSTED" && (
                        <Button size="sm" variant="secondary" onClick={() => setConfirm({ kind: "patch", entity: "payment_reverse", id: p.id, title: "Reverse Payment?", desc: `Reverse ${p.voucherNo} (${formatMoney(p.amount, "")}) and restore invoice/account balance?`, label: "Reverse" })}>Reverse</Button>
                      )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "receivables" && (
        <Card className="p-4 overflow-x-auto">
          {data.receivables.length === 0 ? <EmptyState title="No client receivables" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Client</th><th className="py-2 pr-3 whitespace-nowrap">Credit Limit</th><th className="py-2 pr-3 whitespace-nowrap">Old Balance</th><th className="py-2 pr-3 whitespace-nowrap">Open Invoices</th><th className="py-2 pr-3 whitespace-nowrap">Net Balance</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.receivables.map((r: any) => (
                  <tr key={r.id}>
                    <td className="py-2.5 pr-3 font-semibold">{r.name}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(r.creditLimit, "")} ({r.creditDays}d)</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(r.oldBalance, "")}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(r.openInvoicesBalance, "")}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-bold text-slate-900">{formatMoney(r.netBalance, "")}</td>
                    <td className="py-2.5 whitespace-nowrap">
                      {canEdit && <Button size="sm" variant="ghost" aria-label="Edit balance" onClick={() => { setEditingId(r.id); setForm({ name: r.name, oldBalance: r.oldBalance, creditLimit: r.creditLimit }); setModal("old_balance"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "expenses" && (
        <Card className="p-4 overflow-x-auto">
          {data.expenses.length === 0 ? <EmptyState title="No expenses recorded yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">No</th><th className="py-2 pr-3 whitespace-nowrap">Date</th><th className="py-2 pr-3">Header</th><th className="py-2 pr-3">Paid To</th><th className="py-2 pr-3">Project</th><th className="py-2 pr-3 whitespace-nowrap">Total</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.expenses.map((e: any) => (
                  <tr key={e.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">{e.expenseNo}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(e.expenseDate)}</td>
                    <td className="py-2.5 pr-3"><Badge label={e.header?.name} /></td>
                    <td className="py-2.5 pr-3 font-semibold">
                      {e.paidTo}
                      {e.cheque && <span className="block font-normal text-slate-500">Cheque {e.cheque.chequeNo}, {e.cheque.status === "PENDING" ? `due ${formatDate(e.cheque.chequeDate)}` : e.cheque.status.toLowerCase()}</span>}
                      {e.billUrl && <a className="block font-semibold text-brand-700 hover:underline" href={e.billUrl} target="_blank" rel="noreferrer">{e.billName || "Bill"}</a>}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <span className="font-mono text-[11px]">{e.project?.projectCode || "Overhead"}</span><JobCode id={e.projectId} />
                      {e.project && <span className="block text-slate-500">{isCategory(e.category) ? CATEGORY_LABELS[e.category as CostCategory] : "No category"}</span>}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-bold">{formatMoney(e.totalAmount, "")}</td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <DocumentButtons type="expense" id={e.id} number={e.expenseNo} />
                        {canEdit && <Button size="sm" variant="ghost" aria-label="Edit expense" onClick={() => { setEditingId(e.id); setForm({ ...e, projectId: e.projectId || "", category: e.category || "" }); setOver(null); setModal("expense"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete expense" onClick={() => setConfirm({ kind: "delete", entity: "expense", id: e.id, title: "Delete Expense?", desc: `Delete ${e.expenseNo} and refund ${formatMoney(e.totalAmount, "")} back to the account?`, label: "Delete" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "cheques" && (
        <Card className="p-4 overflow-x-auto">
          {data.cheques.length === 0 ? <EmptyState title="No post-dated cheques yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Direction</th><th className="py-2 pr-3 whitespace-nowrap">Cheque No</th><th className="py-2 pr-3">Party</th><th className="py-2 pr-3">Bank</th><th className="py-2 pr-3 whitespace-nowrap">Due Date</th><th className="py-2 pr-3 whitespace-nowrap">Amount</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.cheques.map((c: any) => (
                  <tr key={c.id}>
                    <td className="py-2.5 pr-3"><Badge label={c.direction} /></td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold">{c.chequeNo}</td>
                    <td className="py-2.5 pr-3 font-semibold">{c.partyName}{c.expense && <span className="block font-normal text-slate-500">For {c.expense.expenseNo}</span>}</td>
                    <td className="py-2.5 pr-3">{c.bankName}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(c.chequeDate)}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-bold">{formatMoney(c.amount, "")}</td>
                    <td className="py-2.5 pr-3"><Badge status={c.status} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {canApprove && c.status === "PENDING" && (
                          <>
                            <Button size="sm" variant="secondary" onClick={() => setConfirm({ kind: "patch", entity: "cheque_status", id: c.id, status: "CLEARED", title: "Clear Cheque?", desc: `Mark cheque ${c.chequeNo} as CLEARED?`, label: "Clear" })}>Clear</Button>
                            <Button size="sm" variant="danger" onClick={() => setConfirm({ kind: "patch", entity: "cheque_status", id: c.id, status: "BOUNCED", title: "Bounce Cheque?", desc: `Mark cheque ${c.chequeNo} as BOUNCED?`, label: "Bounce" })}>Bounce</Button>
                          </>
                        )}
                        {canEdit && <Button size="sm" variant="ghost" aria-label="Edit cheque" onClick={() => { setEditingId(c.id); setForm({ ...c, chequeDate: formatDate(c.chequeDate) }); setModal("cheque"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete cheque" onClick={() => setConfirm({ kind: "delete", entity: "cheque", id: c.id, title: "Delete Cheque?", desc: `Delete cheque ${c.chequeNo}?`, label: "Delete" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === "daybook" && (() => {
        const cashAndBankTotal = (data.accounts || []).reduce((s: number, a: any) => s + Number(a.currentBalance || 0), 0);
        const totalCredits = (data.payments || []).filter((p: any) => ["RECEIPT", "ADVANCE", "CREDIT_SETTLEMENT"].includes(p.paymentType)).reduce((s: number, p: any) => s + Number(p.amount || 0), 0);
        const totalDebits = (data.expenses || []).reduce((s: number, e: any) => s + Number(e.totalAmount || 0), 0) + (data.payments || []).filter((p: any) => p.paymentType === "VENDOR_PAYMENT" || p.paymentType === "REFUND").reduce((s: number, p: any) => s + Number(p.amount || 0), 0);
        const clientInvoices = soaClientId ? (data.invoices || []).filter((i: any) => i.clientId === soaClientId) : [];
        const clientPayments = soaClientId ? (data.payments || []).filter((p: any) => p.clientId === soaClientId) : [];
        return (
          <div className="space-y-4">
            <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); window.open(`/app/${companySlug}/print/daybook/${dayBookDate}`, "_blank", "noopener"); }}>
              <Field label="Day book for"><Input type="date" required value={dayBookDate} onChange={(e) => setDayBookDate(e.target.value)} /></Field>
              <Button type="submit" size="sm" variant="secondary"><Printer className="h-3.5 w-3.5" /> Print the day book</Button>
            </form>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Card className="p-4"><div className="text-[11px] uppercase text-slate-500">Total Credits (Receipts)</div><div className="text-lg font-bold text-emerald-700">{formatMoney(totalCredits, "")}</div></Card>
              <Card className="p-4"><div className="text-[11px] uppercase text-slate-500">Total Debits (Expenses &amp; Payouts)</div><div className="text-lg font-bold text-rose-600">{formatMoney(totalDebits, "")}</div></Card>
              {data.canViewBank && <Card className="p-4"><div className="text-[11px] uppercase text-slate-500">Closing Cash &amp; Bank</div><div className="text-lg font-bold text-slate-900">{formatMoney(cashAndBankTotal, "")}</div></Card>}
            </div>
            <Card className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">Company Statement of Account (SOA)</h3>
                <Select className="w-64" value={soaClientId} onChange={(e) => setSoaClientId(e.target.value)}>
                  <option value="">— Select Client for SOA —</option>
                  {(data.clients || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </div>
              {!soaClientId ? (
                <p className="text-xs text-slate-500">Select a client above to view their billed invoices, receipts, and closing balance.</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Ref No</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Debit (Billed)</th><th className="py-2 pr-3">Credit (Paid)</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {clientInvoices.map((inv: any) => (
                      <tr key={inv.id}><td className="py-2 pr-3">{formatDate(inv.invoiceDate)}</td><td className="py-2 pr-3 font-mono font-bold">{inv.invoiceNo}</td><td className="py-2 pr-3">Invoice</td><td className="py-2 pr-3 font-semibold">{formatMoney(inv.grandTotal, "")}</td><td className="py-2 pr-3">—</td></tr>
                    ))}
                    {clientPayments.map((pay: any) => (
                      <tr key={pay.id}><td className="py-2 pr-3">{formatDate(pay.paymentDate)}</td><td className="py-2 pr-3 font-mono font-bold">{pay.receiptNo}</td><td className="py-2 pr-3">{pay.paymentType}</td><td className="py-2 pr-3">—</td><td className="py-2 pr-3 font-semibold text-emerald-700">{formatMoney(pay.amount, "")}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        );
      })()}

      {tab === "accounts" && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.accounts.map((a: any) => (
              <Card key={a.id} className="p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <Badge label={a.accountType.replace("_", " ")} />
                    <h3 className="mt-2 text-sm font-bold text-slate-900">{a.name}</h3>
                    {a.bankName && <p className="text-xs text-slate-500">{a.bankName} {a.accountNumber ? `· ${a.accountNumber}` : ""}</p>}
                  </div>
                  <div className="flex items-center gap-1">
                    {a.isDefault && <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">Default</span>}
                    {canEdit && <Button size="sm" variant="ghost" aria-label="Edit account" onClick={() => { setEditingId(a.id); setForm(a); setModal("account"); }}><Pencil className="h-3.5 w-3.5" /></Button>}
                    {canDelete && !a.isDefault && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Archive account" onClick={() => setConfirm({ kind: "delete", entity: "account", id: a.id, title: "Archive Account?", desc: `Archive account "${a.name}"? Transaction history is preserved.`, label: "Archive" })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                  </div>
                </div>
                <p className="mt-4 text-2xl font-extrabold text-slate-900">{formatMoney(a.currentBalance, a.currency)}</p>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* MODALS */}
      <Modal open={modal === "invoice"} onClose={() => setModal(null)} title="New Invoice">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("invoice", form); }}>
          <Field label="Client" required><Select required value={form.clientId || ""} onChange={(e) => setForm({ ...form, clientId: e.target.value })}><option value="">Select client</option>{data.clients.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Invoice Type"><Select value={form.invoiceType || "STANDARD"} onChange={(e) => setForm({ ...form, invoiceType: e.target.value })}><option value="STANDARD">Standard</option><option value="ADVANCE">Advance</option><option value="MILESTONE">Milestone</option><option value="FINAL">Final</option><option value="CREDIT_NOTE">Credit Note</option></Select></Field>
            <Field label="Project"><Select value={form.projectId || ""} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">None</option>{data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.projectCode}</option>)}</Select></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Subtotal" required><Input type="number" required value={form.subtotal || ""} onChange={(e) => setForm({ ...form, subtotal: e.target.value })} /></Field>
            <Field label="LPO No"><Input value={form.lpoNumber || ""} onChange={(e) => setForm({ ...form, lpoNumber: e.target.value })} /></Field>
          </div>
          <Field label="Notes"><Input value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <FormDraft id={`finance-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Post Invoice</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "invoice_edit"} onClose={() => { setModal(null); setEditingId(null); }} title="Edit Invoice Details">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("invoice", form); }}>
          <Field label="LPO Number"><Input value={form.lpoNumber || ""} onChange={(e) => setForm({ ...form, lpoNumber: e.target.value })} /></Field>
          <Field label="Due Date"><Input type="date" value={form.dueDate || ""} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></Field>
          <Field label="Notes"><Input value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <FormDraft id={`finance-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Changes</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "old_balance"} onClose={() => { setModal(null); setEditingId(null); }} title={`Edit Credit & Old Balance — ${form.name || ""}`}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("client_old_balance", form); }}>
          <Field label="Opening / Old Balance"><Input type="number" step="0.01" value={form.oldBalance ?? 0} onChange={(e) => setForm({ ...form, oldBalance: e.target.value })} /></Field>
          <Field label="Credit Limit"><Input type="number" step="0.01" value={form.creditLimit ?? 0} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} /></Field>
          <FormDraft id={`finance-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Changes</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "payment"} onClose={() => setModal(null)} title="Record Payment / Receipt">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("payment", form); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type"><Select value={form.paymentType || "RECEIPT"} onChange={(e) => setForm({ ...form, paymentType: e.target.value })}><option value="RECEIPT">Client Receipt</option><option value="ADVANCE">Client Advance</option><option value="CREDIT_SETTLEMENT">Credit Settlement</option><option value="REFUND">Refund</option><option value="VENDOR_PAYMENT">Vendor Payment</option></Select></Field>
            <Field label="Method"><Select value={form.method || "CASH"} onChange={(e) => setForm({ ...form, method: e.target.value })}><option value="CASH">Cash</option><option value="BANK">Bank Transfer</option><option value="CARD">Card</option><option value="CHEQUE">Cheque</option></Select></Field>
          </div>
          <Field label="Client"><Select value={form.clientId || ""} onChange={(e) => setForm({ ...form, clientId: e.target.value })}><option value="">None</option>{data.clients.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label="Link Invoice"><Select value={form.invoiceId || ""} onChange={(e) => setForm({ ...form, invoiceId: e.target.value })}><option value="">None</option>{data.invoices.filter((i: any) => i.status !== "PAID" && i.status !== "VOID").map((i: any) => <option key={i.id} value={i.id}>{i.invoiceNo}</option>)}</Select></Field>
          <Field label="Account"><Select value={form.accountId || ""} onChange={(e) => setForm({ ...form, accountId: e.target.value })}><option value="">Default Cash</option>{data.accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
          <Field label="Amount" required><Input type="number" required value={form.amount || ""} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
          <Field label="Remarks"><Input value={form.remarks || ""} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></Field>
          <FormDraft id={`finance-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Post Payment</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "expense"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Expense" : "Record Expense"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("expense", form); }} onChange={() => setOver(null)}>
          {!editingId && (
            <Field label="Expense Header" required><Select required value={form.expenseHeaderId || ""} onChange={(e) => setForm({ ...form, expenseHeaderId: e.target.value })}><option value="">Select header</option>{data.expenseHeaders.map((h: any) => <option key={h.id} value={h.id}>{h.name}</option>)}</Select></Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Project"><Select value={form.projectId || ""} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">None (overhead)</option>{data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.projectCode}, {p.name}</option>)}</Select></Field>
            <Field label="Budget category" required={Boolean(form.projectId)}><Select required={Boolean(form.projectId)} disabled={!form.projectId} value={form.projectId ? form.category || "" : ""} onChange={(e) => setForm({ ...form, category: e.target.value })}><option value="">Select</option>{COST_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}</Select></Field>
          </div>
          <Field label="Paid To" required><Input required value={form.paidTo || ""} onChange={(e) => setForm({ ...form, paidTo: e.target.value })} /></Field>
          <Field label="Base Amount" required><Input type="number" step="0.01" required value={form.baseAmount ?? ""} onChange={(e) => setForm({ ...form, baseAmount: e.target.value })} /></Field>
          <Field label="Particulars"><Input value={form.particulars || ""} onChange={(e) => setForm({ ...form, particulars: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={Boolean(form.hasVat)} onChange={(e) => setForm({ ...form, hasVat: e.target.checked })} /> Apply company tax / VAT</label>
          <FilePicker name={form.billName} url={form.billUrl} onChange={(file) => setForm((f) => ({ ...f, billName: file?.name ?? "", billUrl: file?.url ?? "" }))} />
          {!editingId && (
            <>
              <Field label="Paid from"><Select value={form.payByCheque ? "CHEQUE" : form.accountId || ""} onChange={(e) => setForm({ ...form, payByCheque: e.target.value === "CHEQUE", accountId: e.target.value === "CHEQUE" ? "" : e.target.value })}><option value="">Default cash</option>{data.accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}<option value="CHEQUE">Post-dated cheque</option></Select></Field>
              {form.payByCheque && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Cheque number" required><Input required value={form.chequeNo || ""} onChange={(e) => setForm({ ...form, chequeNo: e.target.value })} /></Field>
                  <Field label="Cheque date" required><Input required type="date" value={form.chequeDate || ""} onChange={(e) => setForm({ ...form, chequeDate: e.target.value })} /></Field>
                  <Field label="Bank" required><Input required value={form.chequeBank || ""} onChange={(e) => setForm({ ...form, chequeBank: e.target.value })} /></Field>
                  <Field label="Account"><Select value={form.accountId || ""} onChange={(e) => setForm({ ...form, accountId: e.target.value })}><option value="">Not linked</option>{data.accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
                  <p className="col-span-2 text-xs text-slate-500">The cost counts against the budget now. The account changes when you mark the cheque as cleared.</p>
                </div>
              )}
            </>
          )}
          {over && <AskBudget over={over} apiFetch={apiFetch} onAsked={() => { setOver(null); setModal(null); setEditingId(null); setFeedback({ type: "success", text: "The Manager was asked for more budget. Enter the expense again after it is approved." }); }} />}
          <FormDraft id={`finance-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Expense</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "cheque"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Cheque" : "Add Post-Dated Cheque"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("cheque", form); }}>
          {!editingId && <Field label="Direction"><Select value={form.direction || "RECEIVED"} onChange={(e) => setForm({ ...form, direction: e.target.value })}><option value="RECEIVED">Received Cheque</option><option value="ISSUED">Issued Cheque</option></Select></Field>}
          <Field label="Party Name" required><Input required value={form.partyName || ""} onChange={(e) => setForm({ ...form, partyName: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Cheque No" required><Input required value={form.chequeNo || ""} onChange={(e) => setForm({ ...form, chequeNo: e.target.value })} /></Field>
            <Field label="Bank Name" required><Input required value={form.bankName || ""} onChange={(e) => setForm({ ...form, bankName: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Cheque Date" required><Input type="date" required value={form.chequeDate || ""} onChange={(e) => setForm({ ...form, chequeDate: e.target.value })} /></Field>
            <Field label="Amount" required><Input type="number" required value={form.amount ?? ""} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
          </div>
          <FormDraft id={`finance-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Cheque</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "account"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Account" : "Add Bank or Cash Account"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("account", form); }}>
          <Field label="Account Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          {!editingId && <Field label="Type"><Select value={form.accountType || "BANK"} onChange={(e) => setForm({ ...form, accountType: e.target.value })}><option value="BANK">Bank Account</option><option value="CASH">Cash Account</option><option value="PETTY_CASH">Petty Cash</option></Select></Field>}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Bank Name"><Input value={form.bankName || ""} onChange={(e) => setForm({ ...form, bankName: e.target.value })} /></Field>
            <Field label="Account Number"><Input value={form.accountNumber || ""} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} /></Field>
          </div>
          {!editingId && <Field label="Opening Balance"><Input type="number" value={form.openingBalance ?? 0} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} /></Field>}
          <FormDraft id={`finance-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Account</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "transfer"} onClose={() => setModal(null)} title="Account-to-Account Transfer">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit("transfer", form); }}>
          <Field label="From Account" required><Select required value={form.fromAccountId || ""} onChange={(e) => setForm({ ...form, fromAccountId: e.target.value })}><option value="">Select</option>{data.accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name} ({formatMoney(a.currentBalance, "")})</option>)}</Select></Field>
          <Field label="To Account" required><Select required value={form.toAccountId || ""} onChange={(e) => setForm({ ...form, toAccountId: e.target.value })}><option value="">Select</option>{data.accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
          <Field label="Amount" required><Input type="number" required value={form.amount || ""} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
          <Field label="Description"><Input value={form.description || ""} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <FormDraft id={`finance-${modal}-${editingId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Transfer</Button></div>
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
