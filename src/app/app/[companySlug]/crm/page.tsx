"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { ArrowLeft, ArrowRightCircle, Check, Clock, Download, ExternalLink, Eye, FileSpreadsheet, FileText, Hash, Link2, Lock, Mail, MapPin, MessageSquare, Pencil, Phone, Plus, Printer, RefreshCcw, RefreshCw, Send, Settings, Trash2, Upload, User, XCircle } from "lucide-react";
import { useTenantApi } from "@/lib/useTenantApi";
import { usePermissions } from "@/components/app/PermissionsContext";
import { AlertBanner, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, KpiTile, Modal, PageHeader, Select, Tabs, Textarea } from "@/components/ui/primitives";
import { downloadCsv, formatDate, formatMoney } from "@/lib/utils";

type TabId = "leads" | "enquiries" | "inspections" | "estimations" | "boq" | "quotations" | "clients" | "activities";

const tabLabels: Record<TabId, string> = {
  leads: "Lead",
  enquiries: "Enquiry",
  inspections: "Inspection",
  estimations: "Estimation",
  boq: "BOQ / POQ",
  quotations: "Quotation",
  clients: "Client",
  activities: "Follow-up",
};

const IMAP_PRESETS: Record<string, { host: string; port: number; secure: boolean; guide: string[] }> = {
  GMAIL: {
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    guide: [
      "1. Open myaccount.google.com → Security and enable 2-Step Verification.",
      "2. Go to Security → App Passwords (search 'App passwords').",
      "3. Create an app password named 'Ruhvion CRM' and copy the 16-character password.",
      "4. In Gmail Settings → Forwarding and POP/IMAP, ensure IMAP is enabled.",
    ],
  },
  OUTLOOK: {
    host: "outlook.office365.com",
    port: 993,
    secure: true,
    guide: [
      "1. In Microsoft 365 Admin / Outlook Web, ensure IMAP access is enabled for the mailbox.",
      "2. Open account.microsoft.com/security → Advanced security options.",
      "3. Under App passwords, generate a new app password (if MFA is enabled) or use your mailbox password.",
      "4. Host is outlook.office365.com, Port 993, SSL/TLS enabled.",
    ],
  },
  ZOHO: {
    host: "imap.zoho.com",
    port: 993,
    secure: true,
    guide: [
      "1. Open Zoho Mail → Settings → Mail Accounts → IMAP Access and enable IMAP.",
      "2. Open accounts.zoho.com → Security → App Passwords → Generate New Password.",
      "3. Copy the generated App-Specific Password and paste it below.",
      "4. Use imap.zoho.com (or imap.zoho.in / .eu for regional accounts) on Port 993.",
    ],
  },
  CUSTOM: {
    host: "",
    port: 993,
    secure: true,
    guide: [
      "1. Check your hosting/cPanel/mail provider's Incoming Mail (IMAP) settings.",
      "2. Enter the IMAP server hostname (e.g. mail.yourdomain.com) and port 993 (SSL/TLS).",
      "3. Use the full email address as Username and your mailbox password.",
    ],
  },
};

function amountToWords(amount: number, currencyLabel = "DIRHAMS"): string {
  const n = Math.floor(Math.abs(amount || 0));
  if (n === 0) return `ZERO ${currencyLabel} ONLY`;
  const ones = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN", "ELEVEN", "TWELVE", "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN", "SEVENTEEN", "EIGHTEEN", "NINETEEN"];
  const tens = ["", "", "TWENTY", "THIRTY", "FORTY", "FIFTY", "SIXTY", "SEVENTY", "EIGHTY", "NINETY"];
  const below1000 = (x: number): string => {
    if (x === 0) return "";
    if (x < 20) return ones[x];
    if (x < 100) return `${tens[Math.floor(x / 10)]}${x % 10 ? " " + ones[x % 10] : ""}`;
    return `${ones[Math.floor(x / 100)]} HUNDRED${x % 100 ? " " + below1000(x % 100) : ""}`;
  };
  const scales = ["", "THOUSAND", "MILLION", "BILLION"];
  let rem = n;
  let idx = 0;
  const parts: string[] = [];
  while (rem > 0) {
    const chunk = rem % 1000;
    if (chunk > 0) parts.unshift(`${below1000(chunk)}${scales[idx] ? " " + scales[idx] : ""}`);
    rem = Math.floor(rem / 1000);
    idx++;
  }
  return `${parts.join(" ")} ${currencyLabel} ONLY`;
}

export default function CrmPage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { apiFetch } = useTenantApi(companySlug);
  const { can } = usePermissions();
  const [tab, setTab] = useState<TabId>("leads");
  const [data, setData] = useState<any>(null);
  const [leadView, setLeadView] = useState<"active" | "history">("active");
  const [imapOpen, setImapOpen] = useState(false);
  const [imapForm, setImapForm] = useState({ provider: "GMAIL", host: "imap.gmail.com", port: 993, secure: true, username: "", password: "", mailbox: "INBOX", syncIntervalMin: 60, autoSyncEnabled: true });
  const [imapStatus, setImapStatus] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [syncingLeads, setSyncingLeads] = useState(false);
  const [leadActionModal, setLeadActionModal] = useState<{ id: string; leadNo: string; status: "HOLD" | "CLOSED"; reason: string } | null>(null);
  const [portfolioId, setPortfolioId] = useState<string | null>(null);
  const [portfolioData, setPortfolioData] = useState<{ enquiry: any; timeline: any[] } | null>(null);
  const [portfolioTab, setPortfolioTab] = useState<"overview" | "workflow" | "clarifications" | "timeline">("overview");
  const [timelineRange, setTimelineRange] = useState<"1M" | "3M" | "6M" | "1Y" | "ALL">("6M");
  const [viewInspectionId, setViewInspectionId] = useState<string | null>(null);
  const [viewLeadId, setViewLeadId] = useState<string | null>(null);
  const [viewEstimationId, setViewEstimationId] = useState<string | null>(null);
  const [viewBoqId, setViewBoqId] = useState<string | null>(null);
  const [viewQuotationId, setViewQuotationId] = useState<string | null>(null);
  const [viewClientId, setViewClientId] = useState<string | null>(null);
  const [linkClientEnq, setLinkClientEnq] = useState<any>(null);
  const [linkClientId, setLinkClientId] = useState("");
  const [poModalQuote, setPoModalQuote] = useState<any>(null);
  const [poForm, setPoForm] = useState({ clientPoNumber: "", clientPoDate: "", clientPoUrl: "" });
  const [emailModalQuote, setEmailModalQuote] = useState<any>(null);
  const [emailForm, setEmailForm] = useState({ to: "", cc: "", subject: "", message: "" });
  const [newInspectorMode, setNewInspectorMode] = useState(false);
  const [estTemplateId, setEstTemplateId] = useState("");
  const [reportDocInsp, setReportDocInsp] = useState<any>(null);
  const [renumberEst, setRenumberEst] = useState<{ id: string; estNo: string } | null>(null);
  const [addReportInsp, setAddReportInsp] = useState<any>(null);
  const [addReportForm, setAddReportForm] = useState({
    actualDate: "",
    status: "AUTO",
    findings: "",
    measurements: "",
    siteConditions: "",
    requirements: "",
    voiceNotesTranscript: "",
    sitePhotos: "",
    reportPdfName: "",
    layoutDrawings: "",
  });
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{ entity: string; id: string; label: string; isArchive?: boolean } | null>(null);
  const [clarifyEnqId, setClarifyEnqId] = useState<string | null>(null);
  const [clarifyQuestion, setClarifyQuestion] = useState("");
  const [clarifyChannel, setClarifyChannel] = useState<"EMAIL" | "PHONE">("EMAIL");
  const [resolveMap, setResolveMap] = useState<Record<string, { answer: string; channel: "EMAIL" | "PHONE" }>>({});
  const [scopeInsp, setScopeInsp] = useState<any>(null);
  const [scopeForm, setScopeForm] = useState({ reportPdfName: "inspection-report.pdf", decision: "VERIFIED" as "VERIFIED" | "REWORK_REQUIRED", clientConfirmedScope: "", clientConfirmMethod: "Email", clientConfirmNotes: "" });
  const [rejectModal, setRejectModal] = useState<{ entity: "estimation_reject" | "quotation_status"; id: string; stage?: string; label: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const canCreate = can("crm", "create");
  const canEdit = can("crm", "edit");
  const canApprove = can("crm", "approve");
  const canDelete = can("crm", "delete");

  const loadPortfolio = useCallback(async (enqId: string) => {
    const res = await apiFetch(`/api/v1/crm?enquiryId=${encodeURIComponent(enqId)}`);
    setPortfolioData(res);
  }, [apiFetch]);

  const load = useCallback(async () => {
    const json = await apiFetch("/api/v1/crm");
    setData(json);
    if (portfolioId) {
      await loadPortfolio(portfolioId).catch(() => {});
    }
  }, [apiFetch, portfolioId, loadPortfolio]);

  function openPortfolio(enqId: string) {
    setPortfolioId(enqId);
    setPortfolioTab("overview");
    loadPortfolio(enqId).catch((e) => setFeedback({ type: "error", text: e.message }));
  }

  useEffect(() => {
    load().catch((e) => setFeedback({ type: "error", text: e.message }));
    const onFocus = () => { load().catch(() => {}); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  function stripSheetMeta(text?: string | null) {
    if (!text) return "";
    return String(text).replace(/\n?<!--EST_SHEETS:[\s\S]*?-->/, "").trim();
  }

  function computeSheetTotals(sheet: any) {
    const lines = Array.isArray(sheet?.lines) ? sheet.lines : [];
    const costTotal = lines.reduce((acc: number, l: any) => {
      const qty = Number(l.qty) || 0;
      const dur = l.duration && !Number.isNaN(Number(l.duration)) && Number(l.duration) > 0 ? Number(l.duration) : 1;
      return acc + Math.round(qty * dur * (Number(l.unitCost) || 0) * 100) / 100;
    }, 0);
    const profitAmt = Math.round(((costTotal * (Number(sheet?.profitPct ?? 35) || 0)) / 100) * 100) / 100;
    const taxAmt = Math.round(((profitAmt * (Number(sheet?.taxPct ?? 9) || 0)) / 100) * 100) / 100;
    const commissionAmt = Math.round(((costTotal * (Number(sheet?.commissionPct ?? 0) || 0)) / 100) * 100) / 100;
    const grandTotal = Math.round((costTotal + profitAmt + taxAmt + commissionAmt) * 100) / 100;
    const manualQuote = sheet?.quoteValue !== "" && sheet?.quoteValue !== undefined && sheet?.quoteValue !== null ? Number(sheet.quoteValue) : NaN;
    const quoteValue = !Number.isNaN(manualQuote) && manualQuote > 0 ? manualQuote : grandTotal;
    return { costTotal, profitAmt, taxAmt, commissionAmt, grandTotal, quoteValue };
  }

  function parseEstimationSheets(row: Record<string, any>) {
    const allLines = Array.isArray(row.lines) ? row.lines : [];
    const notesStr = String(row.notes || "");
    const match = notesStr.match(/<!--EST_SHEETS:([\s\S]*?)-->/);
    if (match) {
      try {
        const meta = JSON.parse(match[1]);
        if (Array.isArray(meta) && meta.length > 0) {
          let cursor = 0;
          return meta.map((m: any, idx: number) => {
            const count = Number(m.lineCount) || 0;
            const slice = allLines.slice(cursor, cursor + count);
            cursor += count;
            return {
              code: m.code || `EST-${idx + 1}`,
              scopeTitle: m.scopeTitle || "",
              profitPct: m.profitPct ?? Number(row.profitMarkupPct ?? 35),
              taxPct: m.taxPct ?? Number(row.provisionRatePct ?? 9),
              commissionPct: m.commissionPct ?? Number(row.commissionPct ?? 0),
              quoteValue: m.quoteValue ?? "",
              lines: slice.length > 0 ? slice : [{ head: "PURCHASE", description: "", unit: "LPSM", duration: "", qty: 1, unitCost: 0 }],
            };
          });
        }
      } catch {
        // Fallback to single EST-1 sheet
      }
    }
    return [{
      code: "EST-1",
      scopeTitle: row.scopeSummary || "",
      profitPct: Number(row.profitMarkupPct ?? 35),
      taxPct: Number(row.provisionRatePct ?? 9),
      commissionPct: Number(row.commissionPct ?? 0),
      quoteValue: Number(row.proposedQuoteValue) > 0 ? String(Number(row.proposedQuoteValue)) : "",
      lines: allLines.length > 0 ? allLines : [{ head: "PURCHASE", description: "", unit: "LPSM", duration: "", qty: 1, unitCost: 0 }],
    }];
  }

  function updateEstimationLines(lines: any[]) {
    const totals = lines.reduce(
      (acc, l) => {
        const qty = Number(l.qty) || 0;
        const dur = l.duration && !Number.isNaN(Number(l.duration)) && Number(l.duration) > 0 ? Number(l.duration) : 1;
        const amt = Math.round(qty * dur * (Number(l.unitCost) || 0) * 100) / 100;
        if (["PURCHASE", "MATERIAL", "FINISHING", "TRANSPORTATION"].includes(l.head)) acc.purchaseTotal += amt;
        else if (l.head === "LABOUR") acc.labourTotal += amt;
        else if (l.head === "OVERHEAD") acc.overheadTotal += amt;
        else acc.miscTotal += amt;
        return acc;
      },
      { purchaseTotal: 0, labourTotal: 0, overheadTotal: 0, miscTotal: 0 },
    );
    setForm((prev) => ({
      ...prev,
      lines,
      ...(lines.length > 0
        ? {
            purchaseTotal: Math.round(totals.purchaseTotal * 100) / 100,
            labourTotal: Math.round(totals.labourTotal * 100) / 100,
            overheadTotal: Math.round(totals.overheadTotal * 100) / 100,
            miscTotal: Math.round(totals.miscTotal * 100) / 100,
          }
        : {}),
    }));
  }

  function stripBoqMeta(text?: string | null) {
    if (!text) return "";
    return String(text).replace(/\n?<!--BOQ_PROC:[\s\S]*?-->/, "").trim();
  }

  function parseBoqProcAmounts(row: Record<string, any>): number[] {
    const match = String(row?.remarks || "").match(/<!--BOQ_PROC:([\s\S]*?)-->/);
    if (match) {
      try {
        const parsed = JSON.parse(match[1]);
        if (Array.isArray(parsed)) return parsed.map((n) => Number(n) || 0);
      } catch {
        // ignore parse error
      }
    }
    return [];
  }

  function updateBoqLines(lines: any[]) {
    const totals = lines.reduce(
      (acc, l) => {
        const amt = l.totalAmount !== undefined && l.totalAmount !== ""
          ? Math.round((Number(l.totalAmount) || 0) * 100) / 100
          : Math.round((Number(l.qty) || 0) * (Number(l.unitPrice) || 0) * 100) / 100;
        if (["MATERIAL", "PURCHASE", "FINISHING", "FREIGHT", "CIVIL", "CUSTOM_CHARGES", "IMPORT_DUTY_TAX", "TRANSIT", "TRANSPORTATION"].includes(l.head)) acc.purchaseAmt += amt;
        else if (l.head === "LABOUR") acc.labourAmt += amt;
        else acc.otherAmt += amt;
        return acc;
      },
      { purchaseAmt: 0, labourAmt: 0, otherAmt: 0 },
    );
    setForm((prev) => ({
      ...prev,
      lines,
      ...(lines.length > 0
        ? {
            purchaseAmt: Math.round(totals.purchaseAmt * 100) / 100,
            labourAmt: Math.round(totals.labourAmt * 100) / 100,
            otherAmt: Math.round(totals.otherAmt * 100) / 100,
          }
        : {}),
    }));
  }

  function updateQuoteLines(lines: any[]) {
    const subtotal = Math.round(
      lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0) * 100,
    ) / 100;
    setForm((prev) => ({
      ...prev,
      lines,
      ...(lines.length > 0 ? { subtotal } : {}),
    }));
  }

  function openCreate() {
    setEditingId(null);
    const today = new Date().toISOString().slice(0, 10);
    setForm({
      clientType: "NEW_LEAD",
      inspectionRequired: true,
      docType: "BOQ",
      kind: "FOLLOW_UP",
      projectDurationUnit: "DAYS",
      currency: "AED",
      profitMarkupPct: 35,
      provisionRatePct: 9,
      commissionPct: 0,
      negotiationMode: "NONE",
      negotiationValue: 0,
      formatType: "CONCISE",
      validityDays: 30,
      registrationDate: today,
      lines: [],
    });
    setModal(tab === "leads" ? "lead" : tab === "clients" ? "client" : tab === "inspections" ? "inspection" : tab === "estimations" ? "estimation" : tab === "boq" ? "boq" : tab === "quotations" ? "quotation" : tab === "activities" ? "activity" : "enquiry");
  }

  function openEdit(kind: string, row: Record<string, any>) {
    const toDateInput = (v: any) => (v ? new Date(v).toISOString().slice(0, 10) : "");
    setEditingId(row.id);
    setForm({
      ...row,
      dueDate: toDateInput(row.dueDate),
      deadlineDate: toDateInput(row.deadlineDate),
      inspectionDate: toDateInput(row.inspectionDate),
      actualDate: toDateInput(row.actualDate),
      registrationDate: toDateInput(row.registrationDate),
      clientPoDate: toDateInput(row.clientPoDate),
      scheduledAt: row.scheduledAt ? new Date(row.scheduledAt).toISOString().slice(0, 16) : "",
      lines: Array.isArray(row.lines) ? row.lines : [],
      ...(kind === "estimation"
        ? {
            sheets: parseEstimationSheets(row),
            notes: stripSheetMeta(row.notes),
          }
        : {}),
      ...(kind === "boq"
        ? {
            lines: (Array.isArray(row.lines) ? row.lines : []).map((l: any, idx: number) => ({
              ...l,
              poDate: l.poDate ? new Date(l.poDate).toISOString().slice(0, 10) : "",
              totalAmount: Number(l.totalAmount ?? (Number(l.qty) || 0) * (Number(l.unitPrice) || 0)),
              procAmount: parseBoqProcAmounts(row)[idx] ?? 0,
            })),
            remarks: stripBoqMeta(row.remarks),
          }
        : {}),
    });
    setModal(kind);
  }

  async function submitForm(entity: string, payload: Record<string, any>) {
    setFeedback(null);
    try {
      if (editingId) {
        await apiFetch("/api/v1/crm", { method: "PATCH", body: JSON.stringify({ entity, id: editingId, ...payload }) });
        setFeedback({ type: "success", text: "Record updated successfully." });
      } else {
        await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity, ...payload }) });
        setFeedback({ type: "success", text: "Record created successfully." });
      }
      setModal(null);
      setEditingId(null);
      setForm({});
      await load();
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Failed to save" });
    }
  }

  async function patch(payload: Record<string, any>, successMsg?: string) {
    setFeedback(null);
    try {
      const res = await apiFetch("/api/v1/crm", { method: "PATCH", body: JSON.stringify(payload) });
      await load();
      if (successMsg) setFeedback({ type: "success", text: successMsg });
      return res;
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Action failed" });
      return null;
    }
  }

  function continueToEstimation(enquiryId: string, estObj?: any) {
    setViewInspectionId(null);
    setScopeInsp(null);
    setTab("estimations");
    const est = estObj || (data.estimations || []).find((x: any) => x.enquiryId === enquiryId);
    if (est) {
      if (est.status === "DRAFT") {
        openEdit("estimation", est);
      } else {
        setViewEstimationId(est.id);
      }
    } else {
      setEditingId(null);
      setForm({ enquiryId, projectDurationUnit: "DAYS", currency: "AED", profitMarkupPct: 35, provisionRatePct: 9, negotiationMode: "NONE", lines: [] });
      setModal("estimation");
    }
  }

  async function convertQuote(quotationId: string) {
    setFeedback(null);
    try {
      await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "convert_quote_to_project", quotationId }) });
      await load();
      setFeedback({ type: "success", text: "Quotation converted into Project & Work Order!" });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Conversion failed" });
    }
  }

  async function confirmDelete() {
    if (!confirm) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/crm?entity=${encodeURIComponent(confirm.entity)}&id=${encodeURIComponent(confirm.id)}`, { method: "DELETE" });
      setConfirm(null);
      await load();
      setFeedback({ type: "success", text: confirm.isArchive ? "Record archived successfully." : "Record deleted successfully." });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Delete failed" });
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <div className="p-8 text-center text-sm text-slate-500">Loading CRM & Sales...</div>;

  const q = search.toLowerCase();
  const enquiries = data.enquiries.filter((e: any) => !q || e.companyName.toLowerCase().includes(q) || e.inquiryNo.toLowerCase().includes(q));
  const clients = data.clients.filter((c: any) => !q || c.name.toLowerCase().includes(q) || (c.phone || "").toLowerCase().includes(q));
  const quotations = data.quotations.filter((x: any) => !q || x.quoteNo.toLowerCase().includes(q) || x.companyName.toLowerCase().includes(q));

  return (
    <div className="space-y-5">
      <PageHeader
        title="CRM & Sales"
        subtitle="Enquiries, follow-ups, site inspections, estimations, BOQ/POQ, quotations & clients"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" /> Print</Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                downloadCsv(
                  "enquiries.csv",
                  ["Inquiry No", "Date", "Company", "POC", "Mobile", "Status"],
                  data.enquiries.map((e: any) => [e.inquiryNo, formatDate(e.enquiryDate), e.companyName, e.pocName, e.pocMobile, e.status]),
                )
              }
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </Button>
            {canCreate && (
              <Button size="sm" onClick={openCreate}>
                <Plus className="h-3.5 w-3.5" /> New {tabLabels[tab]}
              </Button>
            )}
          </>
        }
      />

      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />

      {/* Sunrow Soft KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile
          tone="mint"
          label="Enquiries"
          value={String(data.enquiries.length)}
          sub={`${data.enquiries.filter((e: any) => !["CLOSED", "REJECTED", "CONVERTED"].includes(e.status)).length} active in pipeline`}
        />
        <KpiTile
          tone="frost"
          label="Site Inspections"
          value={String(data.inspections.length)}
          sub={`${data.inspections.filter((i: any) => i.status === "VERIFIED").length} verified`}
        />
        <KpiTile
          tone="amber"
          label="Estimations"
          value={String(data.estimations.length)}
          sub={`${data.estimations.filter((e: any) => e.status === "SUBMITTED" || e.status === "MANAGER_APPROVED").length} pending approval`}
        />
        <KpiTile
          tone="sky"
          label="Quotations"
          value={String(data.quotations.length)}
          sub={`${data.quotations.filter((qt: any) => qt.clientStage === "CONFIRMED").length} confirmed`}
        />
      </div>

      {/* PHASE 1 DOCUMENT FLOW STEPPER */}
      <Card className="p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Phase 1 Document Flow (Enquiry → Quotation Submission)</span>
          <span className="text-[11px] text-slate-400">Click any stage to open</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-9 text-[11px]">
          {[
            { label: "A. Intake", count: data.enquiries.filter((e: any) => !e.isFinalized && e.status === "RECEIVED").length, target: "enquiries" as TabId },
            { label: "B. Clarify", count: data.enquiries.filter((e: any) => (e.clarifications || []).some((c: any) => c.status === "OPEN")).length, target: "enquiries" as TabId },
            { label: "C. Finalized", count: data.enquiries.filter((e: any) => e.isFinalized).length, target: "enquiries" as TabId },
            { label: "D. Inspect", count: data.inspections.filter((i: any) => i.status !== "VERIFIED").length, target: "inspections" as TabId },
            { label: "E. BOQ/POQ", count: data.boqs.length, target: "boq" as TabId },
            { label: "F. Estimate", count: data.estimations.filter((e: any) => e.status === "DRAFT" || e.status === "REVISED").length, target: "estimations" as TabId },
            { label: "G. Mgr→GM", count: data.estimations.filter((e: any) => e.status === "SUBMITTED" || e.status === "MANAGER_APPROVED").length, target: "estimations" as TabId },
            { label: "H–I. Quote", count: data.quotations.filter((qt: any) => qt.approvalStatus !== "APPROVED").length, target: "quotations" as TabId },
            { label: "J. Sent", count: data.quotations.filter((qt: any) => qt.clientStage === "SENT" || qt.clientStage === "CONFIRMED").length, target: "quotations" as TabId },
          ].map((st) => (
            <button
              key={st.label}
              type="button"
              onClick={() => setTab(st.target)}
              className="flex flex-col items-start rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-left hover:border-brand-300 hover:bg-brand-50/50 transition"
            >
              <span className="font-medium text-slate-600 truncate w-full">{st.label}</span>
              <span className="text-sm font-bold text-slate-900">{st.count}</span>
            </button>
          ))}
        </div>
      </Card>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          active={tab}
          onChange={(id) => setTab(id as TabId)}
          tabs={[
            { id: "leads", label: "Leads", count: (data.leads || []).filter((l: any) => l.status === "NEW").length },
            { id: "enquiries", label: "Enquiries", count: data.enquiries.length },
            { id: "inspections", label: "Site Inspections", count: data.inspections.length },
            { id: "estimations", label: "Estimations", count: data.estimations.length },
            { id: "boq", label: "BOQ / POQ", count: data.boqs.length },
            { id: "quotations", label: "Quotations", count: data.quotations.length },
            { id: "clients", label: "Clients", count: data.clients.length },
            { id: "activities", label: "Follow-ups", count: data.activities.filter((a: any) => a.status === "OPEN").length },
          ]}
        />
        <Input className="max-w-xs" placeholder="Search company, ref no..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {/* LEADS (MAIL + MANUAL INTAKE ENGINE) */}
      {tab === "leads" && (() => {
        const allLeads = (data.leads || []).filter((l: any) =>
          !q ||
          (l.companyName || "").toLowerCase().includes(q) ||
          (l.subject || "").toLowerCase().includes(q) ||
          (l.senderEmail || "").toLowerCase().includes(q) ||
          (l.leadNo || "").toLowerCase().includes(q),
        );
        const visibleLeads = allLeads.filter((l: any) => leadView === "active" ? l.status === "NEW" : l.status !== "NEW");
        const cfg = data.mailConfig;
        return (
          <div className="space-y-3">
            <Card className="p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Button size="sm" variant={leadView === "active" ? "primary" : "secondary"} onClick={() => setLeadView("active")}>
                  Active Leads ({allLeads.filter((l: any) => l.status === "NEW").length})
                </Button>
                <Button size="sm" variant={leadView === "history" ? "primary" : "secondary"} onClick={() => setLeadView("history")}>
                  History — Confirmed / Hold / Closed ({allLeads.filter((l: any) => l.status !== "NEW").length})
                </Button>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500">
                  {cfg ? `IMAP: ${cfg.username} · Every ${cfg.syncIntervalMin || 60}m${cfg.lastSyncAt ? ` · Last: ${formatDate(cfg.lastSyncAt)}` : ""}` : "Mail service not connected"}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={syncingLeads}
                  onClick={async () => {
                    setSyncingLeads(true);
                    setFeedback(null);
                    try {
                      const res = await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "leads_sync" }) });
                      await load();
                      setFeedback({ type: res.error ? "error" : "success", text: res.error ? res.error : `Synced mail: ${res.imported} new lead(s), ${res.skipped} skipped.` });
                    } catch (e) {
                      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Sync failed" });
                    } finally {
                      setSyncingLeads(false);
                    }
                  }}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingLeads ? "animate-spin" : ""}`} /> Sync Mail
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Mail Service Settings"
                  onClick={() => {
                    if (cfg) {
                      setImapForm({
                        provider: cfg.provider || "GMAIL",
                        host: cfg.host || "imap.gmail.com",
                        port: cfg.port || 993,
                        secure: cfg.secure ?? true,
                        username: cfg.username || "",
                        password: "",
                        mailbox: cfg.mailbox || "INBOX",
                        syncIntervalMin: cfg.syncIntervalMin || 60,
                        autoSyncEnabled: cfg.autoSyncEnabled ?? true,
                      });
                    }
                    setImapStatus(null);
                    setImapOpen(true);
                  }}
                >
                  <Settings className="h-3.5 w-3.5" /> Mail Settings
                </Button>
              </div>
            </Card>

            <Card className="p-4 overflow-x-auto">
              {visibleLeads.length === 0 ? (
                <EmptyState title={leadView === "active" ? "No active leads — connect IMAP Mail Settings or add a manual lead" : "No lead history yet"} />
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                      <th className="py-2 pr-3 whitespace-nowrap">Lead No</th>
                      <th className="py-2 pr-3">Source</th>
                      <th className="py-2 pr-3">Sender / Company</th>
                      <th className="py-2 pr-3">Subject / Scope</th>
                      <th className="py-2 pr-3">Missing Fields</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleLeads.map((l: any) => (
                      <tr key={l.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">
                          <button type="button" className="hover:underline" onClick={() => setViewLeadId(l.id)}>{l.leadNo}</button>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <Badge label={l.source} className={l.source === "EMAIL" ? "bg-sky-50 text-sky-700 border-sky-200" : ""} />
                          <div className="text-[10px] text-slate-400 mt-0.5">{formatDate(l.receivedAt)}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-semibold text-slate-900">
                          {l.companyName || l.senderName || "Unknown"}
                          <div className="text-[10px] font-normal text-slate-500">{l.pocEmail || l.senderEmail || l.pocMobile || "—"}</div>
                        </td>
                        <td className="py-2.5 pr-3 max-w-[220px] truncate text-slate-600">
                          {l.subject || l.scopeOfWorks || "—"}
                          {l.location && <div className="text-[10px] text-slate-400 truncate">Loc: {l.location}</div>}
                        </td>
                        <td className="py-2.5 pr-3">
                          {l.missingFields ? (
                            <div className="flex flex-wrap gap-1">
                              {l.missingFields.split(",").map((f: string) => (
                                <span key={f} className="inline-block rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                  Missing: {f.trim()}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <Badge label="Complete" className="bg-emerald-50 text-emerald-700 border-emerald-200" />
                          )}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <Badge status={l.status} />
                          {l.enquiry?.inquiryNo && <div className="text-[10px] font-mono text-brand-700 mt-0.5">→ {l.enquiry.inquiryNo}</div>}
                          {(l.holdReason || l.closeReason) && <div className="text-[10px] text-slate-500 max-w-[140px] truncate">{l.holdReason || l.closeReason}</div>}
                        </td>
                        <td className="py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <Button size="sm" variant="secondary" aria-label="Lead portfolio" onClick={() => setViewLeadId(l.id)}><Eye className="h-3.5 w-3.5" /></Button>
                            {l.status === "NEW" && canCreate && (
                              <Button
                                size="sm"
                                onClick={async () => {
                                  setFeedback(null);
                                  try {
                                    const res = await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "lead_confirm_to_enquiry", leadId: l.id }) });
                                    await load();
                                    setFeedback({ type: "success", text: `Confirmed ${l.leadNo} → ${res.enquiry?.inquiryNo}${res.missingFields ? ` (Missing tags: ${res.missingFields})` : ""}` });
                                  } catch (e) {
                                    setFeedback({ type: "error", text: e instanceof Error ? e.message : "Failed" });
                                  }
                                }}
                              >
                                <ArrowRightCircle className="h-3 w-3" /> Confirm → Enquiry
                              </Button>
                            )}
                            {l.status === "NEW" && canEdit && (
                              <>
                                <Button size="sm" variant="secondary" onClick={() => setLeadActionModal({ id: l.id, leadNo: l.leadNo, status: "HOLD", reason: "" })}>Hold</Button>
                                <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setLeadActionModal({ id: l.id, leadNo: l.leadNo, status: "CLOSED", reason: "" })}>Close</Button>
                              </>
                            )}
                            {(l.status === "HOLD" || l.status === "CLOSED") && canEdit && (
                              <Button size="sm" variant="secondary" onClick={() => patch({ entity: "lead_status", id: l.id, status: "NEW" }, `${l.leadNo} reopened`)}>Reopen</Button>
                            )}
                            {l.status === "CONFIRMED" && (
                              <Button size="sm" variant="secondary" onClick={() => setTab("enquiries")}>Open Enquiries</Button>
                            )}
                            {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" onClick={() => setConfirm({ entity: "lead", id: l.id, label: l.leadNo })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        );
      })()}

      {/* LEAD PORTFOLIO MODAL */}
      <Modal
        open={Boolean(viewLeadId)}
        onClose={() => setViewLeadId(null)}
        title={(() => {
          const lead = (data.leads || []).find((x: any) => x.id === viewLeadId);
          return lead ? `Lead Portfolio — ${lead.leadNo}` : "Lead Portfolio";
        })()}
        maxWidth="max-w-4xl"
      >
        {(() => {
          const lead = (data.leads || []).find((x: any) => x.id === viewLeadId);
          if (!lead) return <p className="text-xs text-slate-500">Lead not found.</p>;
          const capturedFields = [
            { label: "Company Name", value: lead.companyName },
            { label: "POC Name", value: lead.pocName },
            { label: "POC Mobile", value: lead.pocMobile },
            { label: "POC Email", value: lead.pocEmail || lead.senderEmail },
            { label: "Location", value: lead.location },
            { label: "Attachments", value: lead.attachmentNames },
          ];
          return (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-sm font-bold text-brand-700">{lead.leadNo}</span>
                  <Badge label={lead.source} className={lead.source === "EMAIL" ? "bg-sky-50 text-sky-700 border-sky-200" : ""} />
                  <Badge status={lead.status} />
                  <span className="text-slate-500">Received: {formatDate(lead.receivedAt)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {lead.status === "NEW" && canCreate && (
                    <Button
                      size="sm"
                      onClick={async () => {
                        setFeedback(null);
                        try {
                          const res = await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "lead_confirm_to_enquiry", leadId: lead.id }) });
                          await load();
                          setViewLeadId(null);
                          setFeedback({ type: "success", text: `Confirmed ${lead.leadNo} → ${res.enquiry?.inquiryNo}${res.missingFields ? ` (Missing tags: ${res.missingFields})` : ""}` });
                        } catch (e) {
                          setFeedback({ type: "error", text: e instanceof Error ? e.message : "Failed" });
                        }
                      }}
                    >
                      <ArrowRightCircle className="h-3.5 w-3.5" /> Confirm → Enquiry
                    </Button>
                  )}
                  {lead.status === "NEW" && canEdit && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => { setViewLeadId(null); setLeadActionModal({ id: lead.id, leadNo: lead.leadNo, status: "HOLD", reason: "" }); }}>Hold</Button>
                      <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => { setViewLeadId(null); setLeadActionModal({ id: lead.id, leadNo: lead.leadNo, status: "CLOSED", reason: "" }); }}>Close</Button>
                    </>
                  )}
                  {(lead.status === "HOLD" || lead.status === "CLOSED") && canEdit && (
                    <Button size="sm" variant="secondary" onClick={async () => { await patch({ entity: "lead_status", id: lead.id, status: "NEW" }, `${lead.leadNo} reopened`); setViewLeadId(null); }}>Reopen</Button>
                  )}
                  {lead.enquiryId && (
                    <Button size="sm" variant="secondary" onClick={() => { const eid = lead.enquiryId; setViewLeadId(null); setTab("enquiries"); openPortfolio(eid); }}>
                      Open Enquiry ({lead.enquiry?.inquiryNo || "View"})
                    </Button>
                  )}
                </div>
              </div>

              {lead.missingFields ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-amber-900">Missing Enquiry Fields:</span>
                  {lead.missingFields.split(",").map((f: string) => (
                    <span key={f} className="inline-block rounded bg-white border border-amber-300 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                      {f.trim()}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-emerald-800 font-medium">
                  All required Enquiry form fields captured by Mail Crawl Engine.
                </div>
              )}

              <Card className="p-4 space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Enquiry Form Field Mapping</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {capturedFields.map((cf) => (
                    <div key={cf.label} className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase text-slate-400">{cf.label}</span>
                        <span className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${cf.value ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>
                          {cf.value ? "Captured" : "Missing"}
                        </span>
                      </div>
                      <div className="mt-1 font-medium text-slate-800 break-words">{cf.value || "—"}</div>
                    </div>
                  ))}
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Scope of Works</div>
                  <div className="mt-1 text-slate-800 whitespace-pre-wrap">{lead.scopeOfWorks || "—"}</div>
                </div>
              </Card>

              <Card className="p-4 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Source Email / Crawl Details</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div><span className="text-slate-400">Subject:</span> <span className="font-medium text-slate-800">{lead.subject || "—"}</span></div>
                  <div><span className="text-slate-400">Sender:</span> <span className="font-medium text-slate-800">{lead.senderName ? `${lead.senderName} <${lead.senderEmail || ""}>` : lead.senderEmail || "—"}</span></div>
                  <div><span className="text-slate-400">Message ID:</span> <span className="font-mono text-[11px] text-slate-600">{lead.messageId || "—"}</span></div>
                  {(lead.holdReason || lead.closeReason) && (
                    <div><span className="text-slate-400">Reason:</span> <span className="font-medium text-rose-700">{lead.holdReason || lead.closeReason}</span></div>
                  )}
                </div>
                {lead.bodyPreview && (
                  <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-slate-700 whitespace-pre-wrap">
                    {lead.bodyPreview}
                  </div>
                )}
              </Card>
            </div>
          );
        })()}
      </Modal>

      {/* ENQUIRY PORTFOLIO MODAL */}
      <Modal
        open={Boolean(portfolioId && portfolioData?.enquiry)}
        onClose={() => { setPortfolioId(null); setPortfolioData(null); }}
        title={`Enquiry Portfolio — ${portfolioData?.enquiry?.inquiryNo || ""}`}
        maxWidth="max-w-5xl"
      >
      {portfolioId && portfolioData?.enquiry && (() => {
        const eq = portfolioData.enquiry;
        const tl = portfolioData.timeline || [];
        const hasOpenClar = (eq.clarifications || []).some((c: any) => c.status === "OPEN");
        const hasInsp = (eq.inspections || []).length > 0;
        const isScopeConfirmed = !eq.inspectionRequired || (eq.inspections || []).some((i: any) => i.status === "VERIFIED");
        const hasBoq = (eq.boqs || []).length > 0;
        const latestEst = (eq.estimations || [])[0];
        const hasApprovedEst = (eq.estimations || []).some((e: any) => e.status === "APPROVED");
        const latestQuote = (eq.quotations || [])[0];
        const hasApprovedQuote = (eq.quotations || []).some((q: any) => q.approvalStatus === "APPROVED");
        const hasSentQuote = (eq.quotations || []).some((q: any) => q.clientStage === "SENT" || q.clientStage === "CONFIRMED");

        const stages = [
          { label: "Enquiry", sub: formatDate(eq.enquiryDate), done: true },
          { label: "Finalized", sub: eq.isFinalized ? "Locked" : hasOpenClar ? "Clarify" : "Pending", done: eq.isFinalized },
          { label: "Inspection", sub: eq.inspectionRequired === false ? "Skipped" : hasInsp ? `${eq.inspections.length} visit` : "Pending", done: eq.inspectionRequired === false || hasInsp },
          { label: "Scope Gate", sub: isScopeConfirmed ? "Confirmed" : "Awaiting", done: isScopeConfirmed },
          { label: "BOQ / POQ", sub: hasBoq ? `${eq.boqs.length} sheet` : "Optional", done: hasBoq },
          { label: "Estimation", sub: hasApprovedEst ? "Approved" : latestEst ? latestEst.status.replace(/_/g, " ") : "Pending", done: hasApprovedEst },
          { label: "Quotation", sub: hasSentQuote ? "Sent" : hasApprovedQuote ? "Approved" : latestQuote ? latestQuote.approvalStatus : "Pending", done: hasApprovedQuote || hasSentQuote },
        ];

        const rangeMs: Record<string, number> = {
          "1M": 30 * 86400_000,
          "3M": 90 * 86400_000,
          "6M": 180 * 86400_000,
          "1Y": 365 * 86400_000,
        };
        const filteredTl = timelineRange === "ALL" ? tl : tl.filter((ev: any) => Date.now() - new Date(ev.at).getTime() <= rangeMs[timelineRange]);

        return (
          <div className="space-y-4">
            {/* Portfolio Top Bar */}
            <Card className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-base font-bold text-brand-700">{eq.inquiryNo}</span>
                    <Badge status={eq.status} />
                    <Badge label={`${Math.max(1, Math.floor((Date.now() - new Date(eq.updatedAt || eq.createdAt).getTime()) / 86400_000))}d in stage`} className="bg-slate-100 text-slate-700 border-slate-200" />
                    <Badge label={`${Math.max(1, Math.floor((Date.now() - new Date(eq.enquiryDate || eq.createdAt).getTime()) / 86400_000))}d old`} className="bg-slate-100 text-slate-700 border-slate-200" />
                    {eq.isFinalized && <Badge label="Locked" className="bg-emerald-50 text-emerald-700 border-emerald-200" />}
                    {eq.lead?.leadNo && <Badge label={`From ${eq.lead.leadNo}`} className="bg-sky-50 text-sky-700 border-sky-200" />}
                  </div>
                  <h2 className="text-lg font-bold text-slate-900">{eq.companyName}{eq.projectTitle ? ` — ${eq.projectTitle}` : ""}</h2>
                  {eq.missingFields && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {eq.missingFields.split(",").map((f: string) => (
                        <span key={f} className="inline-block rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                          Missing: {f.trim()}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canEdit && !eq.isFinalized && (
                    <Button size="sm" variant="secondary" onClick={() => openEdit("enquiry", eq)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                  )}
                  {canEdit && !eq.isFinalized && (
                    <Button size="sm" onClick={() => patch({ entity: "enquiry_finalize", id: eq.id }, `${eq.inquiryNo} finalized & locked`)}><Lock className="h-3.5 w-3.5" /> Finalize</Button>
                  )}
                  {canCreate && eq.isFinalized && eq.inspectionRequired && !hasInsp && (
                    <Button size="sm" onClick={() => { setEditingId(null); setForm({ enquiryId: eq.id }); setModal("inspection"); }}>+ Schedule Inspection</Button>
                  )}
                  {canCreate && eq.isFinalized && isScopeConfirmed && !latestEst && (
                    <Button size="sm" onClick={() => { setEditingId(null); setForm({ enquiryId: eq.id, projectDurationUnit: "DAYS", currency: "AED", profitMarkupPct: 35, provisionRatePct: 9, negotiationMode: "NONE", lines: [] }); setModal("estimation"); }}>+ Create Estimation</Button>
                  )}
                  {canCreate && hasApprovedEst && !latestQuote && (
                    <Button size="sm" onClick={() => { setEditingId(null); setForm({ companyName: eq.companyName, enquiryId: eq.id, estimationId: latestEst?.id || "", formatType: "CONCISE", validityDays: 30, subtotal: Number(latestEst?.proposedQuoteValue || latestEst?.grandTotal || 0), lines: [] }); setModal("quotation"); }}>+ Create Quotation</Button>
                  )}
                </div>
              </div>

              {/* Modern 7-Stage Progress Pill Stepper */}
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-7">
                {stages.map((st, idx) => (
                  <div
                    key={st.label}
                    className={`rounded-xl border px-3 py-2 transition ${st.done ? "border-emerald-200 bg-emerald-50/70" : "border-slate-200 bg-slate-50/60"}`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold">
                      <span className={st.done ? "text-emerald-800" : "text-slate-600"}>{idx + 1}. {st.label}</span>
                      {st.done ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Clock className="h-3 w-3 text-slate-400" />}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500 truncate">{st.sub}</div>
                  </div>
                ))}
              </div>
            </Card>

            {/* Portfolio Sub-Tabs + 2-Column Smart Layout */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2 space-y-4">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: "overview", label: "Overview" },
                    { id: "workflow", label: `Workflow Items (${(eq.inspections?.length || 0) + (eq.boqs?.length || 0) + (eq.estimations?.length || 0) + (eq.quotations?.length || 0)})` },
                    { id: "clarifications", label: `Clarifications (${eq.clarifications?.length || 0})` },
                    { id: "timeline", label: `Timeline (${tl.length})` },
                  ].map((pt) => (
                    <Button
                      key={pt.id}
                      size="sm"
                      variant={portfolioTab === pt.id ? "primary" : "secondary"}
                      onClick={() => setPortfolioTab(pt.id as any)}
                    >
                      {pt.label}
                    </Button>
                  ))}
                </div>

                {portfolioTab === "overview" && (
                  <div className="space-y-4">
                    <Card className="p-4 space-y-2">
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Scope of Works</div>
                      <p className="text-sm text-slate-800 whitespace-pre-wrap">{eq.scopeOfWorks}</p>
                      {(eq.referenceDrawingNo || eq.deadlineDate || eq.remarks) && (
                        <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-3 text-xs text-slate-600">
                          <div><span className="text-slate-400">Ref / Drawings:</span> {eq.referenceDrawingNo || "—"}</div>
                          <div><span className="text-slate-400">Target Deadline:</span> {eq.deadlineDate ? formatDate(eq.deadlineDate) : "—"}</div>
                          {eq.remarks && <div className="col-span-2"><span className="text-slate-400">Remarks:</span> {eq.remarks}</div>}
                        </div>
                      )}
                    </Card>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Card className="p-4 space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                          <User className="h-3.5 w-3.5" /> Person of Contact
                        </div>
                        <div className="text-sm font-semibold text-slate-900">{eq.pocName}</div>
                        <div className="flex items-center gap-1.5 text-xs text-slate-600"><Phone className="h-3 w-3" /> {eq.pocMobile}</div>
                        {eq.pocEmail && <div className="flex items-center gap-1.5 text-xs text-slate-600"><Mail className="h-3 w-3" /> {eq.pocEmail}</div>}
                      </Card>

                      <Card className="p-4 space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                          <MapPin className="h-3.5 w-3.5" /> Site & Location
                        </div>
                        <div className="text-sm font-semibold text-slate-900">{eq.location || "Region not set"}</div>
                        {eq.sitePersonName && <div className="text-xs text-slate-600">Site POC: {eq.sitePersonName} ({eq.siteContactNo || "—"})</div>}
                        {eq.address && <div className="text-xs text-slate-600">{eq.address}</div>}
                        {eq.mapUrl && (
                          <a href={eq.mapUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
                            Open Map <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </Card>
                    </div>

                    <Card className="p-4 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <FileText className="h-3.5 w-3.5" /> Drawings & Documents
                      </div>
                      {eq.attachmentNames || eq.drawings?.length || (eq.inspections || []).some((i: any) => i.attachmentNames || i.reportPdfName) ? (
                        <div className="flex flex-wrap gap-2">
                          {(eq.attachmentNames ? eq.attachmentNames.split(",") : []).map((name: string) => (
                            <span key={name} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700">
                              <FileText className="h-3.5 w-3.5 text-brand-600" /> {name.trim()}
                            </span>
                          ))}
                          {(eq.inspections || []).flatMap((i: any) => [
                            ...(i.reportPdfName ? [{ label: `Report: ${i.reportPdfName}`, isReport: true }] : []),
                            ...(i.attachmentNames ? i.attachmentNames.split(",").map((n: string) => ({ label: `Site Photo/Doc: ${n.trim()}`, isReport: false })) : []),
                          ]).map((item: any, idx: number) => (
                            <span key={idx} className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${item.isReport ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-sky-200 bg-sky-50 text-sky-800"}`}>
                              <FileText className="h-3.5 w-3.5" /> {item.label}
                            </span>
                          ))}
                          {(eq.drawings || []).map((d: any) => (
                            <span key={d.id} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700">
                              <FileText className="h-3.5 w-3.5 text-brand-600" /> {d.label} ({d.version})
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">No drawings or documents attached yet.</p>
                      )}
                    </Card>

                    <Card className="p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Site Inspection Details ({eq.inspections?.length || 0})</span>
                      </div>
                      {!(eq.inspections?.length) ? (
                        <p className="text-xs text-slate-500">No site inspection assigned yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {eq.inspections.map((ins: any) => (
                            <div key={ins.id} className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-slate-900">Inspector: {ins.inspectorName} · {formatDate(ins.scheduledAt)}</span>
                                <Badge status={ins.status} />
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-600">
                                <div><span className="text-slate-400">Findings:</span> {ins.findings || "—"}</div>
                                <div><span className="text-slate-400">Measurements:</span> {ins.measurements || "—"}</div>
                                <div><span className="text-slate-400">Site Conditions:</span> {ins.siteConditions || "—"}</div>
                                <div><span className="text-slate-400">Requirements:</span> {ins.requirements || "—"}</div>
                              </div>
                              {ins.voiceNotesTranscript && <div className="text-slate-600 italic"><span className="text-slate-400 not-italic">Voice Notes:</span> {ins.voiceNotesTranscript}</div>}
                              {ins.clientConfirmedScope && <div className="text-emerald-700 font-medium">Confirmed Scope ({ins.clientConfirmMethod}): {ins.clientConfirmedScope}</div>}
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>
                  </div>
                )}

                {portfolioTab === "workflow" && (
                  <div className="space-y-3">
                    <Card className="p-4 space-y-2">
                      <div className="text-xs font-semibold uppercase text-slate-500">Site Inspections ({eq.inspections?.length || 0})</div>
                      {!(eq.inspections?.length) ? <p className="text-xs text-slate-500">No inspections recorded.</p> : eq.inspections.map((i: any) => (
                        <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5 text-xs">
                          <div>
                            <div className="font-semibold text-slate-900">{i.inspectorName} · {formatDate(i.scheduledAt)}</div>
                            <div className="text-slate-500">{i.findings || i.measurements || "Awaiting visit findings"}</div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge status={i.status} />
                            {canEdit && !i.reportSentAt && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "inspection_report_send", id: i.id, reportPdfName: `${eq.inquiryNo}-report.pdf` }, "Report sent")}><Send className="h-3 w-3" /> Send Report</Button>}
                            {canApprove && i.status !== "VERIFIED" && <Button size="sm" variant="secondary" onClick={() => { setScopeInsp({ ...i, enquiry: eq }); setScopeForm({ reportPdfName: i.reportPdfName || `${eq.inquiryNo}-report.pdf`, decision: "VERIFIED", clientConfirmedScope: i.findings || eq.scopeOfWorks, clientConfirmMethod: "Email", clientConfirmNotes: "" }); }}>Confirm Scope</Button>}
                          </div>
                        </div>
                      ))}
                    </Card>

                    <Card className="p-4 space-y-2">
                      <div className="text-xs font-semibold uppercase text-slate-500">BOQ / POQ ({eq.boqs?.length || 0}) & Estimations ({eq.estimations?.length || 0})</div>
                      {!(eq.boqs?.length) && !(eq.estimations?.length) ? <p className="text-xs text-slate-500">No BOQ or Estimation created yet.</p> : (
                        <div className="space-y-2">
                          {(eq.boqs || []).map((b: any) => (
                            <div key={b.id} className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5 text-xs">
                              <div><span className="font-mono font-bold text-brand-700">{b.boqNo}</span> ({b.docType}) · Total {formatMoney(b.grandTotal, "")}</div>
                              <Badge status={b.status} />
                            </div>
                          ))}
                          {(eq.estimations || []).map((est: any) => (
                            <div key={est.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5 text-xs">
                              <div>
                                <span className="font-mono font-bold text-brand-700">{est.estNo}</span> v{est.version} · Cost {formatMoney(est.grandTotal, "")} · Floor {formatMoney(est.commercialFloor || est.grandTotal, "")} · Quote <strong>{formatMoney(est.proposedQuoteValue || est.grandTotal, "")}</strong>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Badge status={est.status} />
                                {canApprove && (est.status === "SUBMITTED" || est.status === "REVISED" || est.status === "DRAFT") && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "estimation_approve", id: est.id, stage: "MANAGER" }, "Manager approved")}>Mgr Approve</Button>}
                                {canApprove && est.status === "MANAGER_APPROVED" && <Button size="sm" onClick={() => patch({ entity: "estimation_approve", id: est.id, stage: "GENERAL_MANAGER" }, "GM approved")}>GM Approve</Button>}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>

                    <Card className="p-4 space-y-2">
                      <div className="text-xs font-semibold uppercase text-slate-500">Quotations ({eq.quotations?.length || 0})</div>
                      {!(eq.quotations?.length) ? <p className="text-xs text-slate-500">No quotations generated yet.</p> : eq.quotations.map((qt: any) => (
                        <div key={qt.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5 text-xs">
                          <div>
                            <span className="font-mono font-bold text-brand-700">{qt.quoteNo}</span> ({qt.formatType}) · Grand Total <strong>{formatMoney(qt.grandTotal, "")}</strong>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge status={qt.approvalStatus} />
                            <Badge status={qt.clientStage} />
                            {canApprove && qt.approvalStatus !== "APPROVED" && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "quotation_status", id: qt.id, approvalStatus: "APPROVED" }, "Quotation approved")}>Approve</Button>}
                            {canEdit && qt.approvalStatus === "APPROVED" && qt.clientStage === "OPEN" && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "quotation_send", id: qt.id }, "Quotation sent")}><Send className="h-3 w-3" /> Send</Button>}
                          </div>
                        </div>
                      ))}
                    </Card>
                  </div>
                )}

                {portfolioTab === "clarifications" && (
                  <Card className="p-4 space-y-3">
                      <form
                        className="flex flex-col gap-2 sm:flex-row sm:items-end"
                        onSubmit={async (ev) => {
                          ev.preventDefault();
                          if (!clarifyQuestion.trim()) return;
                          await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "enquiry_clarification", enquiryId: eq.id, question: clarifyQuestion, channel: clarifyChannel }) });
                          setClarifyQuestion("");
                          await load();
                        }}
                      >
                        <div className="w-36">
                          <Field label="Channel">
                            <Select value={clarifyChannel} onChange={(e) => setClarifyChannel(e.target.value as "EMAIL" | "PHONE")}>
                              <option value="EMAIL">Email Thread</option>
                              <option value="PHONE">Phone Call</option>
                            </Select>
                          </Field>
                        </div>
                        <div className="flex-1">
                          <Field label={eq.isFinalized ? "Ask Client (Post-Finalization / Site Clarification)" : "Ask Client"}>
                            <Input value={clarifyQuestion} onChange={(e) => setClarifyQuestion(e.target.value)} placeholder="Type clarification question..." />
                          </Field>
                        </div>
                        <Button size="sm" type="submit">Send / Log</Button>
                      </form>
                    <div className="space-y-2">
                      {!(eq.clarifications?.length) ? <p className="text-xs text-slate-500">No clarifications recorded.</p> : eq.clarifications.map((c: any) => (
                        <div key={c.id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-900">{c.question}</span>
                            <Badge status={c.status} />
                          </div>
                          {c.status === "RESOLVED" ? (
                            <div className="text-slate-600">Answer ({c.channel}): <strong>{c.answer}</strong></div>
                          ) : (
                            <div className="flex gap-2">
                              <Input placeholder="Record client reply..." value={resolveMap[c.id]?.answer || ""} onChange={(e) => setResolveMap({ ...resolveMap, [c.id]: { answer: e.target.value, channel: resolveMap[c.id]?.channel || "EMAIL" } })} />
                              <Button size="sm" type="button" onClick={async () => { const entry = resolveMap[c.id]; if (!entry?.answer?.trim()) return; await patch({ entity: "enquiry_clarification_resolve", id: c.id, answer: entry.answer, channel: entry.channel }, "Clarification resolved"); }}>Resolve</Button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </Card>
                )}

                {portfolioTab === "timeline" && (
                  <Card className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase text-slate-500">Project Timeline ({filteredTl.length} events)</span>
                      <div className="flex gap-1">
                        {(["1M", "3M", "6M", "1Y", "ALL"] as const).map((r) => (
                          <Button key={r} size="sm" variant={timelineRange === r ? "primary" : "secondary"} onClick={() => setTimelineRange(r)}>{r}</Button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-3 border-l-2 border-slate-200 pl-4 ml-2">
                      {filteredTl.map((ev: any) => (
                        <div key={ev.id} className="relative">
                          <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-brand-600 ring-4 ring-white" />
                          <div className="text-xs font-semibold text-slate-900">{ev.title}</div>
                          <div className="text-[11px] text-slate-600">{ev.detail}</div>
                          <div className="text-[10px] text-slate-400 mt-0.5">{formatDate(ev.at)} · by {ev.actor}</div>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
              </div>

              {/* Right Column: Commercial Snapshot & Accountability */}
              <div className="space-y-4">
                <Card className="p-4 space-y-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Commercial Snapshot</div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-slate-50 p-2.5">
                      <div className="text-[10px] text-slate-500">Cost Baseline (C)</div>
                      <div className="font-bold text-slate-900">{latestEst ? formatMoney(latestEst.grandTotal, latestEst.currency || "AED") : "—"}</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-2.5">
                      <div className="text-[10px] text-slate-500">Commercial Floor (F)</div>
                      <div className="font-bold text-brand-700">{latestEst ? formatMoney(latestEst.commercialFloor || latestEst.grandTotal, latestEst.currency || "AED") : "—"}</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-2.5">
                      <div className="text-[10px] text-slate-500">Proposed Quote (Q)</div>
                      <div className="font-bold text-slate-900">{latestEst ? formatMoney(latestEst.proposedQuoteValue || latestEst.grandTotal, latestEst.currency || "AED") : "—"}</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-2.5">
                      <div className="text-[10px] text-slate-500">Final Quotation</div>
                      <div className="font-bold text-emerald-700">{latestQuote ? formatMoney(latestQuote.grandTotal, "AED") : "—"}</div>
                    </div>
                  </div>
                </Card>

                <Card className="p-4 space-y-2 text-xs">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Accountability & Source</div>
                  <div className="flex justify-between"><span className="text-slate-500">Enquiry Date</span><span className="font-medium">{formatDate(eq.enquiryDate)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Type</span><span className="font-medium">{eq.clientType === "EXISTING_CLIENT" ? "Existing Client" : "New Lead"}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Lead Source</span><span className="font-medium">{eq.leadSource || "—"}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Logged By</span><span className="font-medium">{eq.loggedByName || "—"}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Finalized By</span><span className="font-medium">{eq.finalizedBy || "Pending"}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Inspection Gate</span><span className="font-medium">{eq.inspectionRequired === false ? "Deferred / No" : "Required"}</span></div>
                </Card>
              </div>
            </div>
          </div>
        );
      })()}
      </Modal>

      {/* ENQUIRIES */}
      {tab === "enquiries" && (
        <Card className="p-4 overflow-x-auto">
          {enquiries.length === 0 ? <EmptyState title="No enquiries yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Inquiry No</th><th className="py-2 pr-3 whitespace-nowrap">Date</th><th className="py-2 pr-3">Company</th><th className="py-2 pr-3 whitespace-nowrap">POC / Mobile</th><th className="py-2 pr-3">Scope</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {enquiries.map((e: any) => (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">
                      <button type="button" className="hover:underline text-left" onClick={() => openPortfolio(e.id)}>
                        {e.inquiryNo}
                      </button>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(e.enquiryDate)}</td>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">{e.companyName}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-slate-600">{e.pocName}<div className="text-[10px]">{e.pocMobile}</div></td>
                    <td className="py-2.5 pr-3 max-w-[200px] text-slate-600">
                      <div className="truncate">{e.scopeOfWorks}</div>
                      {e.missingFields && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {e.missingFields.split(",").map((f: string) => (
                            <span key={f} className="inline-block rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                              Missing: {f.trim()}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {canEdit ? (
                        <select className="rounded border border-slate-200 bg-white pl-2 pr-6 py-1 text-[11px]" value={e.status} onChange={(ev) => patch({ entity: "enquiry_status", id: e.id, status: ev.target.value }, "Status updated")}>
                          {["INSPECTION_SCHEDULED", "INSPECTION_COMPLETED"].includes(e.status) && (
                            <option value={e.status} disabled>{e.status.replace(/_/g, " ")} (Auto)</option>
                          )}
                          {["RECEIVED", "CLARIFICATION_REQUIRED", "FINALIZED", "ESTIMATED", "QUOTED", "APPROVED", "CONVERTED", "REJECTED", "CLOSED"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
                        </select>
                      ) : <Badge status={e.status} />}
                    </td>
                      <td className="py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <Button size="sm" variant="secondary" className="w-[84px] justify-center" onClick={() => openPortfolio(e.id)}>
                            <Eye className="h-3 w-3" /> Portfolio
                          </Button>
                          {canEdit && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className={`w-7 justify-center px-0 ${e.clientId ? "text-emerald-600 opacity-60 cursor-default" : ""}`}
                              title={e.clientId ? "Client Linked" : "Link to Client"}
                              disabled={Boolean(e.clientId)}
                              onClick={() => { if (!e.clientId) { setLinkClientEnq(e); setLinkClientId(""); } }}
                            >
                              <Link2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canCreate && (
                            <Button
                              size="sm"
                              variant="secondary"
                              className={`w-[102px] justify-center ${e.inspectionRequired === false ? "opacity-45 cursor-not-allowed" : ""}`}
                              title={e.inspectionRequired === false ? "Inspection Deferred / Not Required" : "Assign Site Inspection"}
                              disabled={e.inspectionRequired === false}
                              onClick={() => {
                                setEditingId(null);
                                setNewInspectorMode(false);
                                setForm({
                                  enquiryId: e.id,
                                  snapshotCompany: e.companyName || "",
                                  snapshotSitePerson: e.sitePersonName || e.pocName || "",
                                  snapshotSiteContact: e.siteContactNo || e.pocMobile || "",
                                  snapshotLocation: e.address || e.location || "",
                                  snapshotScope: e.scopeOfWorks || "",
                                });
                                setModal("inspection");
                              }}
                            >
                              <MapPin className="h-3 w-3" /> {e.inspectionRequired === false ? "No Insp" : "Assign Insp"}
                            </Button>
                          )}
                          {canEdit && (
                            <Button
                              size="sm"
                              variant="secondary"
                              className="w-[82px] justify-center"
                              onClick={() => setClarifyEnqId(e.id)}
                            >
                              <MessageSquare className="h-3 w-3" /> Clarify
                              {(e.clarifications || []).filter((c: any) => c.status === "OPEN").length > 0 && (
                                <span className="ml-0.5 rounded-full bg-amber-500 px-1.5 text-[10px] text-white">
                                  {(e.clarifications || []).filter((c: any) => c.status === "OPEN").length}
                                </span>
                              )}
                            </Button>
                          )}
                          {canEdit && !e.isFinalized ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              className="w-[84px] justify-center"
                              onClick={() => patch({ entity: "enquiry_finalize", id: e.id }, `${e.inquiryNo} finalized & locked`)}
                            >
                              <Lock className="h-3 w-3" /> Finalize
                            </Button>
                          ) : e.isFinalized ? (
                            <span className="inline-flex w-[84px] items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 py-1 text-[11px] font-semibold text-emerald-700">
                              <Lock className="mr-1 h-3 w-3" /> Locked
                            </span>
                          ) : null}
                          {canEdit && (
                            <Button size="sm" variant="ghost" className={`w-7 justify-center px-0 ${e.isFinalized ? "opacity-30 cursor-not-allowed" : ""}`} disabled={Boolean(e.isFinalized)} aria-label="Edit enquiry" onClick={() => openEdit("enquiry", e)}>
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canDelete && (
                            <Button size="sm" variant="ghost" className={`w-7 justify-center px-0 text-rose-600 hover:bg-rose-50 ${e.isFinalized ? "opacity-30 cursor-not-allowed" : ""}`} disabled={Boolean(e.isFinalized)} aria-label="Delete enquiry" onClick={() => setConfirm({ entity: "enquiry", id: e.id, label: `${e.inquiryNo} (${e.companyName})` })}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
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

      {/* INSPECTIONS PORTFOLIO MODAL */}
      <Modal
        open={Boolean(viewInspectionId)}
        onClose={() => setViewInspectionId(null)}
        title="Site Inspection Portfolio"
        maxWidth="max-w-4xl"
      >
      {viewInspectionId && (() => {
        const insp = (data.inspections || []).find((x: any) => x.id === viewInspectionId);
        if (!insp) return null;
        return (
          <div className="space-y-4">
            <Card className="p-4 flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-base font-bold text-brand-700">{insp.enquiry?.inquiryNo}</span>
                  <Badge status={insp.status} />
                </div>
                <h2 className="text-lg font-bold text-slate-900">{insp.enquiry?.companyName} — Site Inspection</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {canEdit && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setAddReportInsp(insp);
                      setAddReportForm({
                        actualDate: insp.actualDate ? new Date(insp.actualDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
                        status: "AUTO",
                        findings: insp.findings || "",
                        measurements: insp.measurements || "",
                        siteConditions: insp.siteConditions || "",
                        requirements: insp.requirements || "",
                        voiceNotesTranscript: insp.voiceNotesTranscript || "",
                        sitePhotos: insp.attachmentNames || "",
                        reportPdfName: insp.reportPdfName || "",
                        layoutDrawings: "",
                      });
                    }}
                  >
                    <Upload className="h-3.5 w-3.5" /> {(insp.reportPdfName || insp.findings || ["REPORT_CREATED", "COMPLETED", "VERIFIED"].includes(insp.status)) ? "Edit Report" : "Add / Upload Report"}
                  </Button>
                )}
                {canEdit && insp.status !== "VERIFIED" && !insp.reportSentAt && (
                  <Button size="sm" variant="secondary" onClick={() => patch({ entity: "inspection_report_send", id: insp.id, reportPdfName: insp.reportPdfName || `${insp.enquiry?.inquiryNo || "inspection"}-report.pdf` }, "Report sent to client")}><Send className="h-3.5 w-3.5" /> Send Report</Button>
                )}
                {insp.status === "VERIFIED" && (
                  <Badge label="Verified" className="bg-emerald-50 text-emerald-700 border-emerald-200" />
                )}
                {canApprove && insp.status !== "VERIFIED" && (
                  <Button size="sm" onClick={() => { setScopeInsp(insp); setScopeForm({ reportPdfName: insp.reportPdfName || `${insp.enquiry?.inquiryNo}-report.pdf`, decision: "VERIFIED", clientConfirmedScope: insp.clientConfirmedScope || insp.findings || insp.enquiry?.scopeOfWorks || "", clientConfirmMethod: insp.clientConfirmMethod || "Email", clientConfirmNotes: insp.clientConfirmNotes || "" }); }}><Check className="h-3.5 w-3.5" /> Verify &amp; Send Report</Button>
                )}
                {canCreate && insp.status === "VERIFIED" && (
                  <Button size="sm" onClick={() => continueToEstimation(insp.enquiryId)}>
                    {(data.estimations || []).some((x: any) => x.enquiryId === insp.enquiryId) ? "Open Estimation" : "+ Create Estimation"}
                  </Button>
                )}
                {canEdit && <Button size="sm" variant="secondary" onClick={() => openEdit("inspection", insp)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>}
              </div>
            </Card>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2 space-y-4">
                <Card className="p-4 space-y-2 text-xs">
                  <div className="font-semibold uppercase text-slate-500">Findings, Measurements & Site Conditions</div>
                  <div><span className="text-slate-400">Final Scope / Findings:</span> <p className="text-sm text-slate-800 mt-0.5">{insp.findings || "—"}</p></div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                    <div><span className="text-slate-400">Measurements:</span><div className="font-medium mt-0.5">{insp.measurements || "—"}</div></div>
                    <div><span className="text-slate-400">Site Conditions:</span><div className="font-medium mt-0.5">{insp.siteConditions || "—"}</div></div>
                    <div><span className="text-slate-400">Requirements:</span><div className="font-medium mt-0.5">{insp.requirements || "—"}</div></div>
                  </div>
                  {insp.voiceNotesTranscript && <div className="pt-2 border-t border-slate-100"><span className="text-slate-400">Voice Note Transcript:</span><div className="mt-0.5 italic text-slate-700">{insp.voiceNotesTranscript}</div></div>}
                </Card>
                <Card className="p-4 space-y-2 text-xs">
                  <div className="font-semibold uppercase text-slate-500">Photos, Reports & Attachments</div>
                  {insp.attachmentNames || insp.reportPdfName ? (
                    <div className="flex flex-wrap gap-2">
                      {insp.reportPdfName && <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800"><FileText className="h-3.5 w-3.5" /> {insp.reportPdfName}</span>}
                      {(insp.attachmentNames ? insp.attachmentNames.split(",") : []).map((n: string) => <span key={n} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700"><FileText className="h-3.5 w-3.5" /> {n.trim()}</span>)}
                    </div>
                  ) : <p className="text-slate-500">No photos or report files attached yet.</p>}
                </Card>
              </div>
              <Card className="p-4 space-y-2 text-xs h-fit">
                <div className="font-semibold uppercase text-slate-500">Assignment & Confirmation</div>
                <div className="flex justify-between"><span className="text-slate-500">Inspector</span><span className="font-medium">{insp.inspectorName}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Scheduled</span><span className="font-medium">{formatDate(insp.scheduledAt)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Actual Date</span><span className="font-medium">{insp.actualDate ? formatDate(insp.actualDate) : "—"}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Report Sent</span><span className="font-medium">{insp.reportSentAt ? formatDate(insp.reportSentAt) : "Pending"}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Scope Confirmed</span><span className="font-medium">{insp.clientConfirmedAt ? `${formatDate(insp.clientConfirmedAt)} (${insp.clientConfirmMethod})` : "Pending"}</span></div>
                {insp.notes && <div className="pt-2 border-t border-slate-100"><span className="text-slate-400">Inspector Notes:</span><div>{insp.notes}</div></div>}
              </Card>
            </div>
          </div>
        );
      })()}
      </Modal>

      {tab === "inspections" && (
        <Card className="p-4 overflow-x-auto">
          {data.inspections.length === 0 ? <EmptyState title="No site inspections scheduled" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Enquiry</th><th className="py-2 pr-3">Company</th><th className="py-2 pr-3">Inspector</th><th className="py-2 pr-3">Scheduled</th><th className="py-2 pr-3">Findings</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.inspections.map((i: any) => (
                  <tr key={i.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-semibold text-brand-700">{i.enquiry?.inquiryNo}</td>
                    <td className="py-2.5 pr-3 font-semibold">{i.enquiry?.companyName}</td>
                    <td className="py-2.5 pr-3">{i.inspectorName}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(i.scheduledAt)}</td>
                    <td className="py-2.5 pr-3 max-w-xs truncate text-slate-600">{i.findings || i.notes || "—"}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {canEdit ? (
                        <select
                          className="rounded border border-slate-200 bg-white pl-2 pr-6 py-1 text-[11px]"
                          value={i.status}
                          onChange={async (ev) => {
                            const val = ev.target.value;
                            const res = await patch({ entity: "inspection_update", id: i.id, status: val }, val === "VERIFIED" ? "Verified & moved to Estimation" : "Inspection status updated");
                            if (val === "VERIFIED" && res?.ok) {
                              continueToEstimation(i.enquiryId, res.estimation);
                            }
                          }}
                        >
                          <option value="AUTO">(Auto from uploads)</option>
                          <option value="SCHEDULED">Scheduled</option>
                          <option value="ACCEPTED">Accepted</option>
                          <option value="IN_PROGRESS">In Progress</option>
                          <option value="REPORT_CREATED">Report Created</option>
                          <option value="COMPLETED">Completed</option>
                          <option value="VERIFIED">Verified - Ready for Estimation</option>
                          <option value="REWORK_REQUIRED">Rework Required</option>
                          <option value="CANCELLED">Cancelled</option>
                        </select>
                      ) : <Badge status={i.status} />}
                    </td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="secondary" aria-label="View inspection" onClick={() => setViewInspectionId(i.id)}><Eye className="h-3.5 w-3.5" /></Button>
                        {canEdit && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setAddReportInsp(i);
                              setAddReportForm({
                                actualDate: i.actualDate ? new Date(i.actualDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
                                status: "AUTO",
                                findings: i.findings || "",
                                measurements: i.measurements || "",
                                siteConditions: i.siteConditions || "",
                                requirements: i.requirements || "",
                                voiceNotesTranscript: i.voiceNotesTranscript || "",
                                sitePhotos: i.attachmentNames || "",
                                reportPdfName: i.reportPdfName || "",
                                layoutDrawings: "",
                              });
                            }}
                          >
                            <Upload className="h-3 w-3" /> {(i.reportPdfName || i.findings || ["REPORT_CREATED", "COMPLETED", "VERIFIED"].includes(i.status)) ? "Edit Report" : "Add Report"}
                          </Button>
                        )}
                        <Button size="sm" variant="secondary" onClick={() => setReportDocInsp(i)}><FileText className="h-3 w-3" /> Report Doc</Button>
                        {canEdit && i.status !== "VERIFIED" && !i.reportSentAt && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => patch({ entity: "inspection_report_send", id: i.id, reportPdfName: i.reportPdfName || `${i.enquiry?.inquiryNo || "inspection"}-report.pdf` }, "Report sent to client")}
                          >
                            <Send className="h-3 w-3" /> Send Report
                          </Button>
                        )}
                        {i.status === "VERIFIED" && (
                          <Badge label="Verified" className="bg-emerald-50 text-emerald-700 border-emerald-200" />
                        )}
                        {canApprove && i.status !== "VERIFIED" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setScopeInsp(i);
                              setScopeForm({
                                reportPdfName: i.reportPdfName || `${i.enquiry?.inquiryNo || "inspection"}-report.pdf`,
                                decision: "VERIFIED",
                                clientConfirmedScope: i.clientConfirmedScope || i.findings || i.enquiry?.scopeOfWorks || "",
                                clientConfirmMethod: i.clientConfirmMethod || "Email",
                                clientConfirmNotes: i.clientConfirmNotes || "",
                              });
                            }}
                          >
                            <Check className="h-3 w-3" /> {i.reportSentAt ? "Verify" : "Verify & Send"}
                          </Button>
                        )}
                        {i.status === "VERIFIED" && (
                          <Button size="sm" variant="secondary" onClick={() => continueToEstimation(i.enquiryId)}>
                            <Check className="h-3 w-3 text-emerald-600" /> Completed → Estimation
                          </Button>
                        )}
                        {canEdit && <Button size="sm" variant="ghost" aria-label="Edit inspection" onClick={() => openEdit("inspection", i)}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete inspection" onClick={() => setConfirm({ entity: "inspection", id: i.id, label: `Inspection for ${i.enquiry?.inquiryNo}` })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* ESTIMATIONS PORTFOLIO MODAL */}
      <Modal
        open={Boolean(viewEstimationId)}
        onClose={() => setViewEstimationId(null)}
        title="Estimation Portfolio"
        maxWidth="max-w-5xl"
      >
      {viewEstimationId && (() => {
        const est = (data.estimations || []).find((x: any) => x.id === viewEstimationId);
        if (!est) return null;
        return (
          <div className="space-y-4">
            <Card className="p-4 flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-base font-bold text-brand-700">{est.estNo}</span>
                  <Badge label={`v${est.version || 1}`} />
                  <Badge status={est.status} />
                </div>
                <h2 className="text-lg font-bold text-slate-900">{est.companyName} ({est.enquiry?.inquiryNo})</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => downloadCsv(`${est.estNo}.csv`, ["Head", "Description", "Unit", "Duration", "Qty", "Rate", "Total"], (est.lines || []).map((l: any) => [l.head, l.description, l.unit, l.duration || "", l.qty, l.unitCost, l.totalCost]))}><Download className="h-3.5 w-3.5" /> Excel</Button>
                {canEdit && (est.status === "DRAFT" || est.status === "REVISED") && (
                  <Button size="sm" onClick={() => patch({ entity: "estimation_submit", id: est.id }, `${est.estNo} submitted for approval`)}><Send className="h-3.5 w-3.5" /> Submit for Approval</Button>
                )}
                {canApprove && est.status === "SUBMITTED" && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "estimation_approve", id: est.id, stage: "MANAGER" }, "Manager approved")}>Mgr Approve</Button>}
                {canApprove && est.status === "MANAGER_APPROVED" && <Button size="sm" onClick={() => patch({ entity: "estimation_approve", id: est.id, stage: "GENERAL_MANAGER" }, "GM approved")}>GM Approve</Button>}
                {canCreate && <Button size="sm" variant="secondary" onClick={async () => { await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "estimation_revise", estimationId: est.id }) }); await load(); setFeedback({ type: "success", text: `Created new revision from ${est.estNo}` }); setViewEstimationId(null); }}><RefreshCcw className="h-3.5 w-3.5" /> Revise</Button>}
                {canCreate && est.status === "APPROVED" && <Button size="sm" onClick={() => { setEditingId(null); setForm({ companyName: est.companyName, enquiryId: est.enquiryId, estimationId: est.id, formatType: "CONCISE", validityDays: 30, subtotal: Number(est.proposedQuoteValue || est.grandTotal), lines: [] }); setModal("quotation"); }}><ArrowRightCircle className="h-3.5 w-3.5" /> Convert → Quotation</Button>}
                {canEdit && <Button size="sm" variant="secondary" onClick={() => openEdit("estimation", est)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>}
                {canDelete && <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setConfirm({ entity: "estimation", id: est.id, label: est.estNo })}><Trash2 className="h-3.5 w-3.5" /></Button>}
              </div>
            </Card>
            <div className="space-y-4">
              <Card className="p-4 space-y-2 text-xs">
                <div className="font-semibold uppercase text-slate-500">Decision History</div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <div className="rounded-lg bg-slate-50 p-2.5"><div className="text-[10px] text-slate-400">Created</div><div className="font-medium">{formatDate(est.createdAt)}</div></div>
                  <div className="rounded-lg bg-slate-50 p-2.5"><div className="text-[10px] text-slate-400">Status</div><div className="font-semibold">{est.status.replace(/_/g, " ")}</div></div>
                  <div className="rounded-lg bg-slate-50 p-2.5"><div className="text-[10px] text-slate-400">Manager</div><div className="font-medium">{est.managerApprovedBy ? `${est.managerApprovedBy} (${formatDate(est.managerApprovedAt)})` : "Pending"}</div></div>
                  <div className="rounded-lg bg-slate-50 p-2.5"><div className="text-[10px] text-slate-400">General Manager</div><div className="font-medium">{est.gmApprovedBy ? `${est.gmApprovedBy} (${formatDate(est.gmApprovedAt)})` : "Pending"}</div></div>
                </div>
                {est.rejectionReason && <div className="rounded bg-rose-50 p-2 text-rose-700">Return Reason: {est.rejectionReason}</div>}
              </Card>

              <Card className="p-4 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                <div><div className="text-[10px] uppercase text-slate-400">Enquiry</div><button type="button" className="font-mono font-bold text-brand-700 hover:underline" onClick={() => { setViewEstimationId(null); openPortfolio(est.enquiryId); }}>{est.enquiry?.inquiryNo || "—"}</button></div>
                <div><div className="text-[10px] uppercase text-slate-400">Company</div><div className="font-semibold">{est.companyName}</div></div>
                <div><div className="text-[10px] uppercase text-slate-400">Linked Inspection</div><div className="font-medium">{est.enquiry?.inspections?.[0] ? `${est.enquiry.inspections[0].inspectorName} (${est.enquiry.inspections[0].status})` : "None"}</div></div>
                <div><div className="text-[10px] uppercase text-slate-400">Duration</div><div className="font-medium">{est.projectDurationValue ? `${est.projectDurationValue} ${est.projectDurationUnit}` : "—"}</div></div>
                <div><div className="text-[10px] uppercase text-slate-400">Negotiable Buffer</div><div className="font-semibold text-emerald-700">{formatMoney(est.negotiableBuffer || 0, est.currency || "AED")}</div></div>
              </Card>

              <Card className="p-4 space-y-2">
                <div className="text-xs font-semibold uppercase text-slate-500">Cost Heads (Rolled Up by Head)</div>
                {(() => {
                  const headMap: Record<string, number> = {};
                  (est.lines || []).forEach((l: any) => {
                    const h = String(l.head || "MISC").toUpperCase();
                    headMap[h] = (headMap[h] || 0) + Number(l.totalCost || 0);
                  });
                  const entries = Object.entries(headMap);
                  const fallback = [
                    ["PURCHASE", Number(est.purchaseTotal || 0)],
                    ["LABOUR", Number(est.labourTotal || 0)],
                    ["OVERHEAD", Number(est.overheadTotal || 0)],
                    ["MISC", Number(est.miscTotal || 0)],
                  ] as [string, number][];
                  const items = entries.length > 0 ? entries : fallback;
                  return (
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                      {items.map(([head, amt]) => (
                        <div key={head} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                          <div className="text-[10px] text-slate-500">{head}</div>
                          <div className="font-bold">{formatMoney(amt, est.currency || "AED")}</div>
                        </div>
                      ))}
                      <div className="rounded-lg bg-brand-600 p-2.5 text-white">
                        <div className="text-[10px] text-brand-100">TOTAL (LINE ITEMS)</div>
                        <div className="font-bold">{formatMoney(est.grandTotal, est.currency || "AED")}</div>
                      </div>
                    </div>
                  );
                })()}
              </Card>

              <Card className="p-4 overflow-x-auto space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase text-slate-500">Scope Sheets · EST-1: {est.scopeSummary || est.enquiry?.scopeOfWorks || "Project Scope"}</span>
                  <span className="text-[11px] text-slate-400">{est.lines?.length || 0} line(s)</span>
                </div>
                {!(est.lines?.length) ? <p className="text-xs text-slate-500">Lump-sum cost totals only (no line items).</p> : (
                  <table className="w-full text-left text-xs">
                    <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-1.5 pr-2">SL</th><th className="py-1.5 pr-2">Service Description</th><th className="py-1.5 pr-2">Head</th><th className="py-1.5 pr-2">Qty</th><th className="py-1.5 pr-2">Unit</th><th className="py-1.5 pr-2">Dur</th><th className="py-1.5 pr-2">Rate</th><th className="py-1.5 text-right">Amount</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {est.lines.map((l: any, idx: number) => (
                        <tr key={l.id}><td className="py-2 pr-2 text-slate-400">{idx + 1}</td><td className="py-2 pr-2 font-medium">{l.description}</td><td className="py-2 pr-2">{l.head}</td><td className="py-2 pr-2">{Number(l.qty)}</td><td className="py-2 pr-2">{l.unit}</td><td className="py-2 pr-2">{l.duration || "—"}</td><td className="py-2 pr-2">{formatMoney(l.unitCost, "")}</td><td className="py-2 font-bold text-right">{formatMoney(l.totalCost, "")}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <div className="border-t border-slate-200 pt-2 space-y-1 text-xs">
                  <div className="flex justify-between rounded bg-slate-50 px-2.5 py-1"><span className="font-semibold text-slate-600">TOTAL (COST BASELINE C)</span><span className="font-bold">{formatMoney(est.grandTotal, est.currency || "AED")}</span></div>
                  <div className="flex justify-between px-2.5 py-1"><span className="text-emerald-700">PROFIT - {Number(est.profitMarkupPct || 35)}%</span><span className="font-semibold text-emerald-700">{formatMoney(est.estimatedProfit || 0, "")}</span></div>
                  <div className="flex justify-between px-2.5 py-1"><span className="text-sky-700">CORPORATE TAX - {Number(est.provisionRatePct || 9)}% OF PROFIT</span><span className="font-semibold text-sky-700">{formatMoney(est.internalProvision || 0, "")}</span></div>
                  <div className="flex justify-between px-2.5 py-1"><span className="text-rose-600">COMMISSION CHARGES - {Number(est.commissionPct || 0)}%</span><span className="font-semibold text-rose-600">{formatMoney((Number(est.grandTotal || 0) * Number(est.commissionPct || 0)) / 100, "")}</span></div>
                  <div className="flex justify-between rounded bg-brand-600 px-2.5 py-1.5 text-white"><span className="font-semibold">GRAND TOTAL (FLOOR F)</span><span className="font-bold">{formatMoney(est.commercialFloor || est.grandTotal, est.currency || "AED")}</span></div>
                  <div className="flex justify-between rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-emerald-900"><span className="font-semibold">TOTAL QUOTE VALUE (Q)</span><span className="font-bold">{formatMoney(est.proposedQuoteValue || est.grandTotal, est.currency || "AED")}</span></div>
                </div>
              </Card>
            </div>
          </div>
        );
      })()}
      </Modal>

      {tab === "estimations" && (
        <Card className="p-4 overflow-x-auto">
          {data.estimations.length === 0 ? <EmptyState title="No estimations yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Est No</th><th className="py-2 pr-3">Company</th><th className="py-2 pr-3">Cost (C)</th><th className="py-2 pr-3">Floor (F)</th><th className="py-2 pr-3">Quote (Q)</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.estimations.map((e: any) => (
                  <tr key={e.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">
                      <button type="button" className="hover:underline" onClick={() => setViewEstimationId(e.id)}>{e.estNo}</button> <span className="text-[10px] font-normal text-slate-400">v{e.version || 1}</span>
                    </td>
                    <td className="py-2.5 pr-3 font-semibold">{e.companyName}<div className="text-[10px] text-slate-500">{e.enquiry?.inquiryNo || ""}</div></td>
                    <td className="py-2.5 pr-3">{formatMoney(e.grandTotal, "")}</td>
                    <td className="py-2.5 pr-3">{formatMoney(e.commercialFloor || e.grandTotal, "")}</td>
                    <td className="py-2.5 pr-3 font-bold text-slate-900">{formatMoney(e.proposedQuoteValue || e.grandTotal, "")}</td>
                    <td className="py-2.5 pr-3"><Badge status={e.status} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="secondary" aria-label="View estimation" onClick={() => setViewEstimationId(e.id)}><Eye className="h-3.5 w-3.5" /></Button>
                        {canEdit && <Button size="sm" variant="ghost" aria-label="Edit estimation" onClick={() => openEdit("estimation", e)}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canCreate && (
                          <Button size="sm" variant="secondary" title="Revise (New Version)" onClick={async () => { await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "estimation_revise", estimationId: e.id }) }); await load(); setFeedback({ type: "success", text: `Revised ${e.estNo}` }); }}><RefreshCcw className="h-3 w-3" /> Revise</Button>
                        )}
                        {canEdit && (
                          <Button size="sm" variant="ghost" title="Change Estimation Number" onClick={() => setRenumberEst({ id: e.id, estNo: e.estNo })}><Hash className="h-3.5 w-3.5" /></Button>
                        )}
                        <Button size="sm" variant="ghost" title="Export Excel / CSV" onClick={() => downloadCsv(`${e.estNo}.csv`, ["Head", "Description", "Unit", "Duration", "Qty", "Rate", "Total"], (e.lines || []).map((l: any) => [l.head, l.description, l.unit, l.duration || "", l.qty, l.unitCost, l.totalCost]))}><FileSpreadsheet className="h-3.5 w-3.5" /></Button>
                        {canApprove && (e.status === "SUBMITTED" || e.status === "REVISED" || e.status === "DRAFT") && (
                          <Button size="sm" variant="secondary" onClick={() => patch({ entity: "estimation_approve", id: e.id, stage: "MANAGER" }, "Manager approved — pending GM")}>Mgr Approve</Button>
                        )}
                        {canApprove && e.status === "MANAGER_APPROVED" && (
                          <Button size="sm" onClick={() => patch({ entity: "estimation_approve", id: e.id, stage: "GENERAL_MANAGER" }, "GM approved — ready for quotation")}>GM Approve</Button>
                        )}
                        {e.quotations && e.quotations.length > 0 ? (
                          <Button size="sm" variant="secondary" onClick={() => { setTab("quotations"); setViewQuotationId(e.quotations[0].id); }}><FileText className="h-3 w-3" /> Quotation</Button>
                        ) : canCreate && e.status === "APPROVED" ? (
                          <Button size="sm" onClick={() => { setEditingId(null); setForm({ companyName: e.companyName, enquiryId: e.enquiryId, estimationId: e.id, formatType: "CONCISE", validityDays: 30, subtotal: Number(e.proposedQuoteValue || e.grandTotal), lines: [] }); setModal("quotation"); }}><ArrowRightCircle className="h-3 w-3" /> Convert</Button>
                        ) : null}
                        {canApprove && e.status !== "APPROVED" && e.status !== "REVISED" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-rose-600"
                            onClick={() => setRejectModal({ entity: "estimation_reject", id: e.id, stage: e.status === "MANAGER_APPROVED" ? "GENERAL_MANAGER" : "MANAGER", label: e.estNo, reason: "" })}
                          >
                            <XCircle className="h-3.5 w-3.5" /> Return
                          </Button>
                        )}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete estimation" onClick={() => setConfirm({ entity: "estimation", id: e.id, label: e.estNo })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* BOQ / POQ PORTFOLIO MODAL */}
      <Modal
        open={Boolean(viewBoqId)}
        onClose={() => setViewBoqId(null)}
        title="BOQ / POQ Portfolio"
        maxWidth="max-w-5xl"
      >
      {viewBoqId && (() => {
        const b = (data.boqs || []).find((x: any) => x.id === viewBoqId);
        if (!b) return null;
        const procAmounts = parseBoqProcAmounts(b);
        const lines: any[] = Array.isArray(b.lines) ? b.lines : [];
        const estTotal = lines.length > 0
          ? lines.reduce((s: number, l: any) => s + Number(l.totalAmount || 0), 0)
          : Number(b.grandTotal || 0);
        const actualTotal = procAmounts.reduce((s: number, n: number) => s + (Number(n) || 0), 0);
        const remaining = estTotal - actualTotal;
        const variancePct = estTotal > 0 ? ((remaining / estTotal) * 100).toFixed(1) : "0.0";
        const linkedQuote = (data.quotations || []).find((x: any) => x.id === b.quotationId);
        const linkedEst = (data.estimations || []).find((x: any) => x.id === b.estimationId);
        const linkedEnq = (data.enquiries || []).find((x: any) => x.id === b.enquiryId);
        const totalCostHead = Number(b.purchaseAmt || 0) + Number(b.labourAmt || 0) + Number(b.otherAmt || 0);

        return (
          <div className="space-y-4 text-xs">
            {/* Header & Actions */}
            <Card className="p-4 flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-base font-bold text-brand-700">{b.boqNo}</span>
                  <Badge label={b.docType} className={b.docType === "POQ" ? "bg-purple-50 text-purple-700 border-purple-200" : "bg-sky-50 text-sky-700 border-sky-200"} />
                  <Badge status={b.status} />
                </div>
                <h2 className="text-lg font-bold text-slate-900">{b.companyName}</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    downloadCsv(
                      `${b.boqNo}.csv`,
                      ["SL", "Service", "Head", "Qty", "Unit", "Price", "Est Total", "Proc Amount", "PO Number", "Balance"],
                      lines.map((l: any, idx: number) => {
                        const p = procAmounts[idx] ?? 0;
                        const e = Number(l.totalAmount || 0);
                        return [idx + 1, l.service, l.head, l.qty, l.unit, l.unitPrice, e, p, l.poNumber || "", e - p];
                      }),
                    )
                  }
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Export CSV
                </Button>
                {canEdit && b.status !== "LOCKED" && (
                  <Button size="sm" variant="secondary" onClick={() => patch({ entity: "boq_status", id: b.id, status: "LOCKED" }, `${b.boqNo} locked`)}>
                    <Lock className="h-3.5 w-3.5" /> Lock
                  </Button>
                )}
                {canEdit && (
                  <Button size="sm" onClick={() => { setViewBoqId(null); openEdit("boq", b); }}>
                    <Pencil className="h-3.5 w-3.5" /> Edit BOQ
                  </Button>
                )}
              </div>
            </Card>

            {/* Linked References & Metadata */}
            <Card className="p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2.5">Linked References &amp; Scope Details</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                  <div className="text-[10px] uppercase text-slate-400">Enquiry</div>
                  {linkedEnq ? (
                    <button type="button" className="mt-0.5 font-mono font-bold text-brand-700 hover:underline" onClick={() => { setViewBoqId(null); openPortfolio(linkedEnq.id); }}>
                      {linkedEnq.inquiryNo}
                    </button>
                  ) : (
                    <div className="mt-0.5 font-medium text-slate-600">{b.enquiry?.inquiryNo || "—"}</div>
                  )}
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                  <div className="text-[10px] uppercase text-slate-400">Linked Estimation</div>
                  {linkedEst ? (
                    <button type="button" className="mt-0.5 font-mono font-bold text-brand-700 hover:underline" onClick={() => { setViewBoqId(null); setViewEstimationId(linkedEst.id); }}>
                      {linkedEst.estNo}
                    </button>
                  ) : (
                    <div className="mt-0.5 font-medium text-slate-600">—</div>
                  )}
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                  <div className="text-[10px] uppercase text-slate-400">Source Quotation</div>
                  {linkedQuote ? (
                    <button type="button" className="mt-0.5 font-mono font-bold text-brand-700 hover:underline" onClick={() => { setViewBoqId(null); setViewQuotationId(linkedQuote.id); }}>
                      {linkedQuote.quoteNo}
                    </button>
                  ) : (
                    <div className="mt-0.5 font-medium text-slate-600">{b.quotation?.quoteNo || "—"}</div>
                  )}
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                  <div className="text-[10px] uppercase text-slate-400">Created</div>
                  <div className="mt-0.5 font-medium text-slate-800">{b.createdAt ? formatDate(b.createdAt) : "—"}</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 sm:col-span-2">
                  <div className="text-[10px] uppercase text-slate-400">Selected Scope Option</div>
                  <div className="mt-0.5 font-medium text-slate-800">{b.selectedScopeOption || "—"}</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 sm:col-span-2">
                  <div className="text-[10px] uppercase text-slate-400">Work Package / Location</div>
                  <div className="mt-0.5 font-medium text-slate-800">{b.workPackage || "—"}</div>
                </div>
              </div>
            </Card>

            {/* 4 KPI Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Card className="p-3.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Estimation Total</div>
                <div className="mt-1 font-mono text-base font-bold text-slate-900">{formatMoney(estTotal, "AED")}</div>
              </Card>
              <Card className="p-3.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Procurement Actual</div>
                <div className="mt-1 font-mono text-base font-bold text-slate-900">{formatMoney(actualTotal, "AED")}</div>
              </Card>
              <Card className="p-3.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Remaining Balance</div>
                <div className={`mt-1 font-mono text-base font-bold ${remaining < 0 ? "text-rose-600" : "text-brand-700"}`}>{formatMoney(remaining, "AED")}</div>
              </Card>
              <Card className="p-3.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Variance</div>
                <div className={`mt-1 font-mono text-base font-bold ${remaining < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                  {formatMoney(remaining, "AED")} ({variancePct}%)
                </div>
              </Card>
            </div>

            {/* Cost Head Allocation Breakdown */}
            <Card className="p-4 space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Cost Head Allocation</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="text-[10px] text-slate-500">PURCHASE / MATERIAL</div>
                  <div className="font-mono font-bold text-slate-900">{formatMoney(b.purchaseAmt || 0, "AED")}</div>
                  <div className="text-[10px] text-slate-400">{totalCostHead > 0 ? `${((Number(b.purchaseAmt || 0) / totalCostHead) * 100).toFixed(0)}% of budget` : "0%"}</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="text-[10px] text-slate-500">LABOUR</div>
                  <div className="font-mono font-bold text-slate-900">{formatMoney(b.labourAmt || 0, "AED")}</div>
                  <div className="text-[10px] text-slate-400">{totalCostHead > 0 ? `${((Number(b.labourAmt || 0) / totalCostHead) * 100).toFixed(0)}% of budget` : "0%"}</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="text-[10px] text-slate-500">OTHER / OVERHEAD</div>
                  <div className="font-mono font-bold text-slate-900">{formatMoney(b.otherAmt || 0, "AED")}</div>
                  <div className="text-[10px] text-slate-400">{totalCostHead > 0 ? `${((Number(b.otherAmt || 0) / totalCostHead) * 100).toFixed(0)}% of budget` : "0%"}</div>
                </div>
                <div className="rounded-lg bg-brand-600 p-2.5 text-white">
                  <div className="text-[10px] text-brand-100">GRAND TOTAL</div>
                  <div className="font-mono font-bold">{formatMoney(b.grandTotal || 0, "AED")}</div>
                  <div className="text-[10px] text-brand-100">{lines.length} line item(s)</div>
                </div>
              </div>
            </Card>

            {/* Bill of Quantities Line Items */}
            <Card className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Bill of Quantities (Estimation vs Procurement)</span>
                <span className="text-[11px] text-slate-400">{lines.length} line(s)</span>
              </div>
              {lines.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 p-4 flex flex-wrap items-center justify-between gap-2 text-slate-500">
                  <span>Lump-sum budget allocation only (no individual BOQ line items added yet).</span>
                  {canEdit && (
                    <Button size="sm" variant="secondary" onClick={() => { setViewBoqId(null); openEdit("boq", b); }}>
                      <Pencil className="h-3 w-3" /> Add / Inherit Line Items
                    </Button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                        <th className="py-1.5 pr-2">SL</th>
                        <th className="py-1.5 pr-2">Service</th>
                        <th className="py-1.5 pr-2">Head</th>
                        <th className="py-1.5 pr-2">Unit</th>
                        <th className="py-1.5 pr-2">Price</th>
                        <th className="py-1.5 pr-2">Est. Total</th>
                        <th className="py-1.5 pr-2">Proc. Amt</th>
                        <th className="py-1.5 pr-2">PO No.</th>
                        <th className="py-1.5 pr-2">Balance</th>
                        <th className="py-1.5">Fund Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {lines.map((l: any, idx: number) => {
                        const procAmt = procAmounts[idx] ?? 0;
                        const estAmt = Number(l.totalAmount || 0);
                        const bal = estAmt - procAmt;
                        const ratio = estAmt > 0 ? procAmt / estAmt : 0;
                        const fundLabel = procAmt === 0 ? "—" : ratio > 1 ? "OVER" : ratio >= 0.8 ? "80%-99%" : "UNDER 80%";
                        const fundCls = fundLabel === "OVER" ? "bg-rose-50 text-rose-700 border-rose-200" : fundLabel === "80%-99%" ? "bg-amber-50 text-amber-800 border-amber-200" : fundLabel === "UNDER 80%" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-600 border-slate-200";
                        return (
                          <tr key={l.id || idx}>
                            <td className="py-2 pr-2 text-slate-400 font-mono">{idx + 1}</td>
                            <td className="py-2 pr-2 font-medium text-slate-800">{l.service}</td>
                            <td className="py-2 pr-2">{l.head}</td>
                            <td className="py-2 pr-2">{Number(l.qty)} {l.unit}</td>
                            <td className="py-2 pr-2 font-mono">{formatMoney(l.unitPrice, "")}</td>
                            <td className="py-2 pr-2 font-mono font-bold">{formatMoney(estAmt, "")}</td>
                            <td className="py-2 pr-2 font-mono">{formatMoney(procAmt, "")}</td>
                            <td className="py-2 pr-2">{l.poNumber || "—"}</td>
                            <td className={`py-2 pr-2 font-mono font-semibold ${bal < 0 ? "text-rose-600" : "text-slate-700"}`}>{formatMoney(bal, "")}</td>
                            <td className="py-2"><Badge label={fundLabel} className={fundCls} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-800">
                        <td colSpan={5} className="py-2 pr-2 text-right text-[11px] uppercase text-slate-500">Totals</td>
                        <td className="py-2 pr-2 font-mono">{formatMoney(estTotal, "")}</td>
                        <td className="py-2 pr-2 font-mono">{formatMoney(actualTotal, "")}</td>
                        <td></td>
                        <td className={`py-2 pr-2 font-mono ${remaining < 0 ? "text-rose-600" : "text-slate-800"}`}>{formatMoney(remaining, "")}</td>
                        <td></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </Card>

            {/* Assumptions, Exclusions & Remarks */}
            <Card className="p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2.5">Assumptions, Exclusions &amp; Remarks</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-slate-700">
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Assumptions</div>
                  <div className="mt-1 whitespace-pre-wrap">{b.assumptions || "—"}</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Exclusions</div>
                  <div className="mt-1 whitespace-pre-wrap">{b.exclusions || "—"}</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Remarks</div>
                  <div className="mt-1 whitespace-pre-wrap">{stripBoqMeta(b.remarks) || "—"}</div>
                </div>
              </div>
            </Card>
          </div>
        );
      })()}
      </Modal>

      {tab === "boq" && (
        <div className="space-y-3">
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <strong>BOQ vs POQ Distinction Preserved:</strong> Both BOQ (Bill of Quantities) and POQ sheets can be created and tracked distinctly until business confirmation finalizes the exact workflow rule.
          </div>
          <Card className="p-4 overflow-x-auto">
            {data.boqs.length === 0 ? <EmptyState title="No BOQ / POQ records yet" /> : (
              <table className="w-full text-left text-xs">
                <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">No</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Company</th><th className="py-2 pr-3">Purchase</th><th className="py-2 pr-3">Labour</th><th className="py-2 pr-3">Grand Total</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.boqs.map((b: any) => (
                    <tr key={b.id}>
                      <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">
                        <button type="button" className="hover:underline" onClick={() => setViewBoqId(b.id)}>{b.boqNo}</button>
                      </td>
                      <td className="py-2.5 pr-3"><Badge label={b.docType} className={b.docType === "POQ" ? "bg-purple-50 text-purple-700 border-purple-200" : "bg-sky-50 text-sky-700 border-sky-200"} /></td>
                      <td className="py-2.5 pr-3 font-semibold">{b.companyName}</td>
                      <td className="py-2.5 pr-3">{formatMoney(b.purchaseAmt, "")}</td>
                      <td className="py-2.5 pr-3">{formatMoney(b.labourAmt, "")}</td>
                      <td className="py-2.5 pr-3 font-bold">{formatMoney(b.grandTotal, "")}</td>
                      <td className="py-2.5 pr-3"><Badge status={b.status} /></td>
                      <td className="py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <Button size="sm" variant="secondary" aria-label="View BOQ" onClick={() => setViewBoqId(b.id)}><Eye className="h-3.5 w-3.5" /></Button>
                          {canEdit && b.status !== "LOCKED" && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "boq_status", id: b.id, status: "LOCKED" }, `${b.boqNo} locked`)}>Lock</Button>}
                          {canEdit && <Button size="sm" variant="ghost" aria-label="Edit BOQ" onClick={() => openEdit("boq", b)}><Pencil className="h-3.5 w-3.5" /></Button>}
                          {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete BOQ" onClick={() => setConfirm({ entity: "boq", id: b.id, label: b.boqNo })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* QUOTATIONS PORTFOLIO MODAL */}
      <Modal
        open={Boolean(viewQuotationId)}
        onClose={() => setViewQuotationId(null)}
        title="Quotation Portfolio"
        maxWidth="max-w-5xl"
      >
      {viewQuotationId && (() => {
        const qt = (data.quotations || []).find((x: any) => x.id === viewQuotationId);
        if (!qt) return null;
        return (
          <div className="space-y-4">
            <Card className="p-4 flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-base font-bold text-brand-700">{qt.quoteNo}</span>
                  <Badge label={`Rev ${qt.revision || 1}`} />
                  <Badge label={qt.formatType || "CONCISE"} />
                  <Badge status={qt.approvalStatus} />
                  <Badge status={qt.clientStage} />
                </div>
                <h2 className="text-lg font-bold text-slate-900">{qt.companyName}{qt.subject ? ` — ${qt.subject}` : ""}</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" /> Print / PDF</Button>
                {canEdit && (
                  <Button size="sm" variant="secondary" onClick={() => { setPoModalQuote(qt); setPoForm({ clientPoNumber: qt.clientPoNumber || "", clientPoDate: qt.clientPoDate ? new Date(qt.clientPoDate).toISOString().slice(0, 10) : "", clientPoUrl: qt.clientPoUrl || "" }); }}><Upload className="h-3.5 w-3.5" /> Upload PO</Button>
                )}
                {canCreate && (
                  <Button size="sm" variant="secondary" onClick={async () => { await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "quotation_revise", quotationId: qt.id }) }); await load(); setFeedback({ type: "success", text: `Created new revision from ${qt.quoteNo}` }); setViewQuotationId(null); }}><RefreshCcw className="h-3.5 w-3.5" /> Revise</Button>
                )}
                {canCreate && (
                  <Button size="sm" variant="secondary" onClick={() => { setViewQuotationId(null); setEditingId(null); setForm({ docType: "BOQ", companyName: qt.companyName, enquiryId: qt.enquiryId || "", estimationId: qt.estimationId || "", quotationId: qt.id, lines: [] }); setModal("boq"); }}>+ Add BOQ</Button>
                )}
                {canApprove && qt.approvalStatus !== "APPROVED" && <Button size="sm" onClick={() => patch({ entity: "quotation_status", id: qt.id, approvalStatus: "APPROVED" }, "Quotation approved")}>Approve</Button>}
                {canEdit && qt.approvalStatus === "APPROVED" && (
                  <Button size="sm" variant="secondary" onClick={() => { setEmailModalQuote(qt); setEmailForm({ to: "", cc: "", subject: `${qt.quoteNo} — ${qt.subject || qt.companyName}`, message: `Please find attached our commercial quotation ${qt.quoteNo}.` }); }}><Send className="h-3.5 w-3.5" /> Send by Email</Button>
                )}
                {canApprove && qt.approvalStatus === "APPROVED" && qt.clientStage !== "CONFIRMED" && <Button size="sm" onClick={() => convertQuote(qt.id)}><ArrowRightCircle className="h-3 w-3" /> Convert → Project</Button>}
              </div>
            </Card>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <Card className="lg:col-span-2 p-5 space-y-4 text-xs">
                <div className="flex justify-between border-b-2 border-slate-800 pb-3">
                  <div>
                    <div className="text-base font-extrabold tracking-tight text-slate-900 uppercase">{qt.companyName} — Commercial Offer</div>
                    <div className="text-slate-600 font-medium">{qt.subject || "Project Commercial Proposal"}</div>
                    <div className="text-slate-500">Ref: {qt.quoteNo} (Rev {qt.revision || 1}) · Project: {qt.projectName || "—"} · Validity: {qt.validityDays || 30} days</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500">Grand Total</div>
                    <div className="text-base font-bold text-brand-700">{formatMoney(qt.grandTotal, "AED")}</div>
                  </div>
                </div>
                {(qt.lines || []).length > 0 && (
                  <div>
                    <div className="font-semibold text-slate-800 mb-1">SECTION 4: COMMERCIAL OFFER</div>
                    <table className="w-full text-left text-xs">
                      <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-1.5 pr-2">Description</th><th className="py-1.5 pr-2">Duration</th><th className="py-1.5 pr-2">Qty</th><th className="py-1.5 pr-2">Unit Rate</th><th className="py-1.5">Total</th></tr></thead>
                      <tbody className="divide-y divide-slate-100">
                        {qt.lines.map((l: any) => <tr key={l.id}><td className="py-2 pr-2">{l.description}</td><td className="py-2 pr-2">{l.duration || "—"}</td><td className="py-2 pr-2">{Number(l.qty)}</td><td className="py-2 pr-2">{formatMoney(l.unitPrice, "")}</td><td className="py-2 font-bold">{formatMoney(l.totalAmount, "")}</td></tr>)}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="rounded bg-slate-50 px-3 py-2 text-[11px] font-semibold italic text-slate-700">
                  AMOUNT IN WORDS: {amountToWords(Number(qt.grandTotal || 0), "DIRHAMS")}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                  <div><div className="font-semibold text-slate-700">SECTION 1: SCOPE INCLUDES</div><p className="text-slate-600 mt-0.5 whitespace-pre-wrap">{qt.scopeIncludes || "—"}</p></div>
                  <div><div className="font-semibold text-slate-700">SECTION 2: SCOPE EXCLUDES</div><p className="text-slate-600 mt-0.5 whitespace-pre-wrap">{qt.scopeExcludes || "—"}</p></div>
                  <div><div className="font-semibold text-slate-700">SECTION 3: REFERENCE DRAWINGS</div><p className="text-slate-600 mt-0.5">{qt.refDrawings || "—"}</p></div>
                  <div><div className="font-semibold text-slate-700">PAYMENT & DELIVERY TERMS</div><p className="text-slate-600 mt-0.5">{qt.paymentTerms || "—"} {qt.deliveryAssumptions ? `· ${qt.deliveryAssumptions}` : ""}</p></div>
                </div>
                {qt.termsConditions && <div className="pt-2 border-t border-slate-100"><div className="font-semibold text-slate-700">Terms & Conditions</div><p className="text-slate-600 mt-0.5 whitespace-pre-wrap">{qt.termsConditions}</p></div>}
              </Card>
              <Card className="p-4 space-y-2 text-xs h-fit">
                <div className="font-semibold uppercase text-slate-500">Approval, PO & Totals</div>
                <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{formatMoney(qt.subtotal, "AED")}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Discount</span><span>{formatMoney(qt.discountAmount || 0, "AED")}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">VAT ({Number(qt.taxRate)}%)</span><span>{formatMoney(qt.taxAmount, "AED")}</span></div>
                <div className="flex justify-between font-bold text-slate-900"><span>Grand Total</span><span>{formatMoney(qt.grandTotal, "AED")}</span></div>
                <div className="pt-2 border-t border-slate-100 space-y-1">
                  <div className="flex justify-between"><span className="text-slate-500">Approved By</span><span>{qt.approvedBy || "Pending"}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Sent At</span><span>{qt.sentAt ? formatDate(qt.sentAt) : "Not sent"}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Client PO</span><span>{qt.clientPoNumber || "—"}</span></div>
                  {qt.clientPoUrl && <div className="text-brand-700 truncate">PO File: {qt.clientPoUrl}</div>}
                </div>
              </Card>
            </div>
          </div>
        );
      })()}
      </Modal>

      {tab === "quotations" && (
        <Card className="p-4 overflow-x-auto">
          {quotations.length === 0 ? <EmptyState title="No quotations yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Quote No</th><th className="py-2 pr-3">Company</th><th className="py-2 pr-3">Subtotal</th><th className="py-2 pr-3">Tax</th><th className="py-2 pr-3">Grand Total</th><th className="py-2 pr-3">Internal</th><th className="py-2 pr-3">Client</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {quotations.map((qt: any) => (
                  <tr key={qt.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">
                      <button type="button" className="hover:underline" onClick={() => setViewQuotationId(qt.id)}>{qt.quoteNo}</button>
                    </td>
                    <td className="py-2.5 pr-3 font-semibold">{qt.companyName}<div className="text-[10px] text-slate-500">{qt.clientPoNumber ? `PO: ${qt.clientPoNumber}` : ""}</div></td>
                    <td className="py-2.5 pr-3">{formatMoney(qt.subtotal, "")}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(qt.taxAmount, "")} ({Number(qt.taxRate)}%)</td>
                    <td className="py-2.5 pr-3 font-bold text-slate-900">{formatMoney(qt.grandTotal, "")}</td>
                    <td className="py-2.5 pr-3"><Badge status={qt.approvalStatus} /></td>
                    <td className="py-2.5 pr-3"><Badge status={qt.clientStage} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="secondary" aria-label="View quotation" onClick={() => setViewQuotationId(qt.id)}><Eye className="h-3.5 w-3.5" /></Button>
                        {canApprove && qt.approvalStatus !== "APPROVED" && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "quotation_status", id: qt.id, approvalStatus: "APPROVED" }, "Quotation approved")}>Approve</Button>}
                        {canApprove && qt.approvalStatus !== "APPROVED" && qt.approvalStatus !== "REJECTED" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-rose-600"
                            onClick={() => setRejectModal({ entity: "quotation_status", id: qt.id, label: qt.quoteNo, reason: "" })}
                          >
                            <XCircle className="h-3.5 w-3.5" /> Return
                          </Button>
                        )}
                        {canEdit && qt.approvalStatus === "APPROVED" && qt.clientStage === "OPEN" && (
                          <Button size="sm" variant="secondary" onClick={() => { setEmailModalQuote(qt); setEmailForm({ to: "", cc: "", subject: `${qt.quoteNo} — ${qt.subject || qt.companyName}`, message: `Please find attached our commercial quotation ${qt.quoteNo}.` }); }}><Send className="h-3 w-3" /> Send</Button>
                        )}
                        {canEdit && (
                          <Button size="sm" variant="ghost" title="Upload / Update PO" onClick={() => { setPoModalQuote(qt); setPoForm({ clientPoNumber: qt.clientPoNumber || "", clientPoDate: qt.clientPoDate ? new Date(qt.clientPoDate).toISOString().slice(0, 10) : "", clientPoUrl: qt.clientPoUrl || "" }); }}><Upload className="h-3.5 w-3.5" /></Button>
                        )}
                        {canApprove && qt.approvalStatus === "APPROVED" && qt.clientStage !== "CONFIRMED" && <Button size="sm" onClick={() => convertQuote(qt.id)}><ArrowRightCircle className="h-3 w-3" /> Convert</Button>}
                        {canEdit && <Button size="sm" variant="ghost" aria-label="Edit quotation" onClick={() => openEdit("quotation", qt)}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete quotation" onClick={() => setConfirm({ entity: "quotation", id: qt.id, label: qt.quoteNo })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* CLIENT PORTFOLIO MODAL */}
      <Modal
        open={Boolean(viewClientId)}
        onClose={() => setViewClientId(null)}
        title="Client Portfolio"
        maxWidth="max-w-4xl"
      >
      {viewClientId && (() => {
        const cl = (data.clients || []).find((x: any) => x.id === viewClientId);
        if (!cl) return null;
        const clEnqs = (data.enquiries || []).filter((e: any) => e.clientId === cl.id || e.companyName === cl.name);
        const clQuotes = (data.quotations || []).filter((q: any) => q.clientId === cl.id || q.companyName === cl.name);
        return (
          <div className="space-y-4">
            <Card className="p-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-slate-900">{cl.name}</h2>
                  {cl.trnNumber && <Badge label={`TRN: ${cl.trnNumber}`} />}
                </div>
                <div className="text-xs text-slate-500 mt-1">{cl.phone}{cl.altPhone ? ` · ${cl.altPhone}` : ""}{cl.email ? ` · ${cl.email}` : ""}{cl.location ? ` · ${cl.location}` : ""}</div>
              </div>
              {canEdit && <Button size="sm" variant="secondary" onClick={() => openEdit("client", cl)}><Pencil className="h-3.5 w-3.5" /> Edit Client</Button>}
            </Card>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <Card className="p-3"><div className="text-slate-500">Credit Limit</div><div className="text-base font-bold">{formatMoney(cl.creditLimit, "AED")} ({cl.creditDays}d)</div></Card>
              <Card className="p-3"><div className="text-slate-500">Old Balance</div><div className="text-base font-bold">{formatMoney(cl.oldBalance, "AED")}</div></Card>
              <Card className="p-3"><div className="text-slate-500">Current Exposure</div><div className="text-base font-bold text-brand-700">{formatMoney(cl.currentExposure, "AED")}</div></Card>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <Card className="p-4 space-y-2">
                <div className="font-semibold uppercase text-slate-500">Enquiries ({clEnqs.length})</div>
                {clEnqs.length === 0 ? <p className="text-slate-500">No enquiries linked.</p> : clEnqs.map((e: any) => (
                  <div key={e.id} className="flex justify-between rounded border border-slate-200 p-2"><span className="font-mono font-bold text-brand-700">{e.inquiryNo}</span><Badge status={e.status} /></div>
                ))}
              </Card>
              <Card className="p-4 space-y-2">
                <div className="font-semibold uppercase text-slate-500">Quotations ({clQuotes.length})</div>
                {clQuotes.length === 0 ? <p className="text-slate-500">No quotations linked.</p> : clQuotes.map((q: any) => (
                  <div key={q.id} className="flex justify-between rounded border border-slate-200 p-2"><span className="font-mono font-bold text-brand-700">{q.quoteNo}</span><span>{formatMoney(q.grandTotal, "AED")}</span></div>
                ))}
              </Card>
            </div>
          </div>
        );
      })()}
      </Modal>

      {tab === "clients" && (
        <Card className="p-4 overflow-x-auto">
          {clients.length === 0 ? <EmptyState title="No clients yet" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Client Name</th><th className="py-2 pr-3">TRN</th><th className="py-2 pr-3">Phone / Email</th><th className="py-2 pr-3">Credit Limit</th><th className="py-2 pr-3">Old Balance</th><th className="py-2 pr-3">Exposure</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {clients.map((c: any) => (
                  <tr key={c.id}>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">
                      <button type="button" className="hover:underline text-left" onClick={() => setViewClientId(c.id)}>{c.name}</button>
                      <div className="text-[10px] text-slate-500">{c.location || c.gradeCategory?.name || ""}</div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] whitespace-nowrap">{c.trnNumber || "—"}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{c.phone}<div className="text-[10px] text-slate-500">{c.email || ""}</div></td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(c.creditLimit, "")} ({c.creditDays}d)</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(c.oldBalance, "")}</td>
                    <td className="py-2.5 pr-3 font-bold text-slate-900 whitespace-nowrap">{formatMoney(c.currentExposure, "")}</td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="secondary" aria-label="View client" onClick={() => setViewClientId(c.id)}><Eye className="h-3.5 w-3.5" /></Button>
                        {canEdit && <Button size="sm" variant="ghost" aria-label="Edit client" onClick={() => openEdit("client", c)}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Archive client" onClick={() => setConfirm({ entity: "client", id: c.id, label: c.name, isArchive: true })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* ACTIVITIES / FOLLOW-UPS */}
      {tab === "activities" && (
        <Card className="p-4 overflow-x-auto">
          {data.activities.length === 0 ? <EmptyState title="No follow-ups or reminders" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Title</th><th className="py-2 pr-3">Client / Enquiry</th><th className="py-2 pr-3 whitespace-nowrap">Due</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.activities.map((a: any) => (
                  <tr key={a.id}>
                    <td className="py-2.5 pr-3"><Badge label={a.kind.replace(/_/g, " ")} /></td>
                    <td className="py-2.5 pr-3 font-semibold">{a.title}</td>
                    <td className="py-2.5 pr-3">{a.client?.name || a.enquiry?.inquiryNo || "—"}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(a.dueDate)}</td>
                    <td className="py-2.5 pr-3"><Badge status={a.status} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {canEdit && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "activity_toggle", id: a.id }, "Follow-up updated")}>{a.status === "DONE" ? "Reopen" : "Done"}</Button>}
                        {canEdit && <Button size="sm" variant="ghost" aria-label="Edit follow-up" onClick={() => openEdit("activity", a)}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Delete follow-up" onClick={() => setConfirm({ entity: "activity", id: a.id, label: a.title })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* IMAPFLOW MAIL SERVICE SETTINGS MODAL */}
      <Modal open={imapOpen} onClose={() => setImapOpen(false)} title="Mail Service Integration (ImapFlow)" maxWidth="max-w-3xl">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setImapStatus(null);
            try {
              await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "mail_config_save", ...imapForm }) });
              const syncRes = await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "leads_sync" }) });
              await load();
              setImapStatus({ type: syncRes.error ? "err" : "ok", text: syncRes.error ? `Saved, but sync error: ${syncRes.error}` : `Saved & synced: ${syncRes.imported} imported, ${syncRes.skipped} skipped.` });
            } catch (err) {
              setImapStatus({ type: "err", text: err instanceof Error ? err.message : "Failed to save IMAP settings" });
            }
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mail Provider Preset">
              <Select
                value={imapForm.provider}
                onChange={(e) => {
                  const p = e.target.value;
                  const preset = IMAP_PRESETS[p] || IMAP_PRESETS.CUSTOM;
                  setImapForm({ ...imapForm, provider: p, host: preset.host || imapForm.host, port: preset.port, secure: preset.secure });
                }}
              >
                <option value="GMAIL">Gmail / Google Workspace</option>
                <option value="OUTLOOK">Microsoft 365 / Outlook</option>
                <option value="ZOHO">Zoho Mail</option>
                <option value="CUSTOM">Custom IMAP Server</option>
              </Select>
            </Field>
            <Field label="Mailbox Folder">
              <Input value={imapForm.mailbox} onChange={(e) => setImapForm({ ...imapForm, mailbox: e.target.value })} placeholder="INBOX" />
            </Field>
          </div>
          <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-900 space-y-1">
            <div className="font-semibold flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" /> Guided Setup Instructions ({imapForm.provider})</div>
            {(IMAP_PRESETS[imapForm.provider] || IMAP_PRESETS.CUSTOM).guide.map((step) => (
              <div key={step}>{step}</div>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="IMAP Host" required><Input className="col-span-2" required value={imapForm.host} onChange={(e) => setImapForm({ ...imapForm, host: e.target.value })} placeholder="imap.gmail.com" /></Field>
            <Field label="Port" required><Input type="number" required value={imapForm.port} onChange={(e) => setImapForm({ ...imapForm, port: Number(e.target.value) })} /></Field>
            <Field label="Encryption">
              <Select value={imapForm.secure ? "TLS" : "PLAIN"} onChange={(e) => setImapForm({ ...imapForm, secure: e.target.value === "TLS" })}>
                <option value="TLS">SSL / TLS (993)</option>
                <option value="PLAIN">STARTTLS / Plain</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mailbox Email / Username" required><Input type="email" required value={imapForm.username} onChange={(e) => setImapForm({ ...imapForm, username: e.target.value })} placeholder="team@starfabtech.com" /></Field>
            <Field label="App Password / Credential" required={!data.mailConfig}><Input type="password" required={!data.mailConfig} value={imapForm.password} onChange={(e) => setImapForm({ ...imapForm, password: e.target.value })} placeholder={data.mailConfig ? "Leave blank to keep saved password" : "16-char App Password"} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Auto-Sync Interval (Minutes)"><Input type="number" min={5} max={1440} value={imapForm.syncIntervalMin} onChange={(e) => setImapForm({ ...imapForm, syncIntervalMin: Number(e.target.value) })} /></Field>
            <Field label="1-Hour Auto-Sync Engine">
              <Select value={imapForm.autoSyncEnabled ? "ON" : "OFF"} onChange={(e) => setImapForm({ ...imapForm, autoSyncEnabled: e.target.value === "ON" })}>
                <option value="ON">Enabled (Every {imapForm.syncIntervalMin} min)</option>
                <option value="OFF">Manual Sync Only</option>
              </Select>
            </Field>
          </div>
          {imapStatus && (
            <AlertBanner
              feedback={{ type: imapStatus.type === "ok" ? "success" : "error", text: imapStatus.text }}
              onClose={() => setImapStatus(null)}
            />
          )}
          <div className="flex justify-between gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={async () => {
                setImapStatus(null);
                try {
                  const res = await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "mail_config_test", ...imapForm }) });
                  setImapStatus({ type: res.ok ? "ok" : "err", text: res.ok ? `Connected! Found ${res.messages ?? 0} message(s) in ${imapForm.mailbox}.` : res.error || "Connection failed" });
                } catch (err) {
                  setImapStatus({ type: "err", text: err instanceof Error ? err.message : "Test failed" });
                }
              }}
            >
              Test Connection
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setImapOpen(false)}>Close</Button>
              <Button type="submit">Save & Sync Now</Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* NEW MANUAL LEAD MODAL */}
      <Modal open={modal === "lead"} onClose={() => { setModal(null); setEditingId(null); }} title="New Lead" maxWidth="max-w-3xl">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submitForm("lead", form); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Company Name"><Input value={form.companyName || ""} onChange={(e) => setForm({ ...form, companyName: e.target.value })} /></Field>
            <Field label="Location">
              <Select value={form.location || ""} onChange={(e) => setForm({ ...form, location: e.target.value })}>
                <option value="">-- select region --</option>
                <option value="ABU DHABI">ABU DHABI</option>
                <option value="DUBAI">DUBAI</option>
                <option value="SHARJAH">SHARJAH</option>
                <option value="AJMAN">AJMAN</option>
                <option value="UMM AL QUWAIN">UMM AL QUWAIN</option>
                <option value="RAS AL KHAIMAH">RAS AL KHAIMAH</option>
                <option value="FUJAIRAH">FUJAIRAH</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="POC Name"><Input value={form.pocName || ""} onChange={(e) => setForm({ ...form, pocName: e.target.value })} /></Field>
            <Field label="POC Mobile"><Input value={form.pocMobile || ""} onChange={(e) => setForm({ ...form, pocMobile: e.target.value })} /></Field>
            <Field label="POC Email"><Input type="email" value={form.pocEmail || ""} onChange={(e) => setForm({ ...form, pocEmail: e.target.value })} /></Field>
          </div>
          <Field label="Subject"><Input value={form.subject || ""} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field>
          <Field label="Scope of Works"><Textarea rows={3} value={form.scopeOfWorks || ""} onChange={(e) => setForm({ ...form, scopeOfWorks: e.target.value })} /></Field>
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Lead</Button></div>
        </form>
      </Modal>

      {/* HOLD / CLOSE LEAD MODAL */}
      <Modal
        open={Boolean(leadActionModal)}
        onClose={() => setLeadActionModal(null)}
        title={`${leadActionModal?.status === "HOLD" ? "Hold Lead for Later" : "Close Lead"} — ${leadActionModal?.leadNo || ""}`}
      >
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!leadActionModal) return;
            await patch({ entity: "lead_status", id: leadActionModal.id, status: leadActionModal.status, reason: leadActionModal.reason }, `${leadActionModal.leadNo} moved to History (${leadActionModal.status})`);
            setLeadActionModal(null);
          }}
        >
          <Field label="Reason" required>
            <Textarea rows={2} required value={leadActionModal?.reason || ""} onChange={(e) => leadActionModal && setLeadActionModal({ ...leadActionModal, reason: e.target.value })} placeholder="Why is this lead being held or closed?" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setLeadActionModal(null)}>Cancel</Button>
            <Button type="submit" variant={leadActionModal?.status === "CLOSED" ? "danger" : "primary"}>Confirm</Button>
          </div>
        </form>
      </Modal>

      {/* CREATE / EDIT MODALS */}
      <Modal open={modal === "enquiry"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Enquiry" : "New Enquiry"} maxWidth="max-w-3xl">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submitForm("enquiry", form); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Client Type" required>
              <div className="flex items-center gap-4 pt-1.5 text-xs">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="radio" name="clientType" checked={(form.clientType || "NEW_LEAD") === "NEW_LEAD"} onChange={() => setForm({ ...form, clientType: "NEW_LEAD", clientId: "" })} />
                  New Lead
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="radio" name="clientType" checked={form.clientType === "EXISTING_CLIENT"} onChange={() => setForm({ ...form, clientType: "EXISTING_CLIENT" })} />
                  Existing Client
                </label>
              </div>
            </Field>
            <Field label="Logged By" required>
              <Select value={form.loggedByName || ""} onChange={(e) => setForm({ ...form, loggedByName: e.target.value })}>
                <option value="">Current User (Auto)</option>
                {(data.users || []).map((u: any) => <option key={u.id} value={u.fullName}>{u.fullName} ({u.role})</option>)}
              </Select>
            </Field>
          </div>
          {form.clientType === "EXISTING_CLIENT" && (
            <Field label="Select Existing Client">
              <Select
                value={form.clientId || ""}
                onChange={(e) => {
                  const c = data.clients.find((x: any) => x.id === e.target.value);
                  setForm({
                    ...form,
                    clientId: e.target.value,
                    companyName: c?.name || form.companyName || "",
                    pocMobile: c?.phone || form.pocMobile || "",
                    pocEmail: c?.email || form.pocEmail || "",
                    location: c?.location || form.location || "",
                    address: c?.address || form.address || "",
                  });
                }}
              >
                <option value="">Select client</option>
                {data.clients.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Company Name" required>
              <Input
                required
                list="crm-client-names"
                value={form.companyName || ""}
                onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                placeholder="Start typing client or company..."
              />
              <datalist id="crm-client-names">
                {data.clients.map((c: any) => <option key={c.id} value={c.name} />)}
              </datalist>
            </Field>
            <Field label="Project Title"><Input value={form.projectTitle || ""} onChange={(e) => setForm({ ...form, projectTitle: e.target.value })} placeholder="e.g. Rooftop Steel Tank Works" /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="POC Name" required><Input required value={form.pocName || ""} onChange={(e) => setForm({ ...form, pocName: e.target.value })} /></Field>
            <Field label="POC Mobile" required><Input required value={form.pocMobile || ""} onChange={(e) => setForm({ ...form, pocMobile: e.target.value })} /></Field>
            <Field label="POC Email"><Input type="email" value={form.pocEmail || ""} onChange={(e) => setForm({ ...form, pocEmail: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Site Person Name"><Input value={form.sitePersonName || ""} onChange={(e) => setForm({ ...form, sitePersonName: e.target.value })} /></Field>
            <Field label="Site Contact No"><Input value={form.siteContactNo || ""} onChange={(e) => setForm({ ...form, siteContactNo: e.target.value })} /></Field>
            <Field label="Site Email"><Input type="email" value={form.siteEmail || ""} onChange={(e) => setForm({ ...form, siteEmail: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Location">
              <Select value={form.location || ""} onChange={(e) => setForm({ ...form, location: e.target.value })}>
                <option value="">-- select region --</option>
                <option value="ABU DHABI">ABU DHABI</option>
                <option value="DUBAI">DUBAI</option>
                <option value="SHARJAH">SHARJAH</option>
                <option value="AJMAN">AJMAN</option>
                <option value="UMM AL QUWAIN">UMM AL QUWAIN</option>
                <option value="RAS AL KHAIMAH">RAS AL KHAIMAH</option>
                <option value="FUJAIRAH">FUJAIRAH</option>
              </Select>
            </Field>
            <Field label="Location Map URL"><Input value={form.mapUrl || ""} onChange={(e) => setForm({ ...form, mapUrl: e.target.value })} placeholder="Google Maps URL or lat,lng (e.g. 25.3463,55.4209)" /></Field>
          </div>
          <Field label="Address"><Textarea rows={2} value={form.address || ""} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Full site address" /></Field>
          <Field label="Scope of Works" required><Textarea rows={3} required value={form.scopeOfWorks || ""} onChange={(e) => setForm({ ...form, scopeOfWorks: e.target.value })} placeholder="Describe scope, materials, deliverables..." /></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Inspection Date"><Input type="date" value={form.inspectionDate || ""} onChange={(e) => setForm({ ...form, inspectionDate: e.target.value })} /></Field>
            <Field label="Lead Source">
              <Select value={form.leadSource || ""} onChange={(e) => setForm({ ...form, leadSource: e.target.value })}>
                <option value="">-- select source --</option>
                <option value="Website">Website</option>
                <option value="Referral">Referral</option>
                <option value="Walk-in">Walk-in</option>
                <option value="Call">Call</option>
                <option value="Email">Email</option>
                <option value="Other">Other</option>
              </Select>
            </Field>
            <Field label="Site Inspection Required?">
              <Select value={form.inspectionRequired === false ? "NO" : "YES"} onChange={(e) => setForm({ ...form, inspectionRequired: e.target.value === "YES" })}>
                <option value="YES">Yes — Schedule Visit</option>
                <option value="NO">No — Skip / Defer</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Reference / Drawing Nos"><Input value={form.referenceDrawingNo || ""} onChange={(e) => setForm({ ...form, referenceDrawingNo: e.target.value })} /></Field>
            <Field label="Target Deadline"><Input type="date" value={form.deadlineDate || ""} onChange={(e) => setForm({ ...form, deadlineDate: e.target.value })} /></Field>
          </div>
          {form.inspectionRequired === false && (
            <Field label="Deferral / Skip Reason"><Input value={form.deferredReason || ""} onChange={(e) => setForm({ ...form, deferredReason: e.target.value })} placeholder="e.g. Site unavailable before PO (post-PO follow-up)" /></Field>
          )}
          <Field label="Drawings / Documents (PDF / DWG / DOC / DOCX / JPG / PNG)">
            <Input
              type="file"
              multiple
              accept=".pdf,.dwg,.doc,.docx,.jpg,.jpeg,.png"
              onChange={(e) => {
                const names = Array.from(e.target.files || []).map((f) => f.name).join(", ");
                if (names) setForm({ ...form, attachmentNames: names });
              }}
            />
            {form.attachmentNames && <div className="mt-1 text-[11px] text-slate-500">Attached: {form.attachmentNames}</div>}
          </Field>
          <Field label="Remarks"><Textarea rows={2} value={form.remarks || ""} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></Field>
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">{editingId ? "Save Changes" : "Save Enquiry"}</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "client"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Client" : "Add Client"} maxWidth="max-w-3xl">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submitForm("client", form); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Customer Name" required><Input required value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="VAT/TRN No"><Input value={form.trnNumber || ""} onChange={(e) => setForm({ ...form, trnNumber: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Phone1" required><Input required value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label="Phone2"><Input value={form.altPhone || ""} onChange={(e) => setForm({ ...form, altPhone: e.target.value })} /></Field>
            <Field label="Email" required><Input type="email" required value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Select Location">
              <Select value={form.location || ""} onChange={(e) => setForm({ ...form, location: e.target.value })}>
                <option value="">-- select region --</option>
                <option value="ABU DHABI">ABU DHABI</option>
                <option value="DUBAI">DUBAI</option>
                <option value="SHARJAH">SHARJAH</option>
                <option value="AJMAN">AJMAN</option>
                <option value="UMM AL QUWAIN">UMM AL QUWAIN</option>
                <option value="RAS AL KHAIMAH">RAS AL KHAIMAH</option>
                <option value="FUJAIRAH">FUJAIRAH</option>
              </Select>
            </Field>
            <Field label="Grade Category">
              <Select value={form.gradeCategoryId || ""} onChange={(e) => setForm({ ...form, gradeCategoryId: e.target.value })}>
                <option value="">None</option>
                {(data.gradeCategories || []).map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Address"><Textarea rows={2} value={form.address || ""} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Credit Limit" required><Input type="number" required value={form.creditLimit ?? 0} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} /></Field>
            <Field label="Credit Days" required><Input type="number" required value={form.creditDays ?? 30} onChange={(e) => setForm({ ...form, creditDays: e.target.value })} /></Field>
            <Field label="Old Balance"><Input type="number" value={form.oldBalance ?? 0} onChange={(e) => setForm({ ...form, oldBalance: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Registration Date" required><Input type="date" required value={form.registrationDate || ""} onChange={(e) => setForm({ ...form, registrationDate: e.target.value })} /></Field>
            <Field label="Created By" required>
              <Select value={form.createdByName || ""} onChange={(e) => setForm({ ...form, createdByName: e.target.value })}>
                <option value="">Current User (Auto)</option>
                {(data.users || []).map((u: any) => <option key={u.id} value={u.fullName}>{u.fullName}</option>)}
              </Select>
            </Field>
          </div>
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">{editingId ? "Save Changes" : "Save Client"}</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "inspection"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Site Inspection" : "Schedule Site Inspection"} maxWidth="max-w-3xl">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submitForm("inspection", form); }}>
          {!editingId && (
            <Field label="Enquiry" required>
              <Select
                required
                value={form.enquiryId || ""}
                onChange={(e) => {
                  const enq = (data.enquiries || []).find((x: any) => x.id === e.target.value);
                  setForm({
                    ...form,
                    enquiryId: e.target.value,
                    snapshotCompany: enq?.companyName || "",
                    snapshotSitePerson: enq?.sitePersonName || enq?.pocName || "",
                    snapshotSiteContact: enq?.siteContactNo || enq?.pocMobile || "",
                    snapshotLocation: enq?.address || enq?.location || "",
                    snapshotScope: enq?.scopeOfWorks || "",
                  });
                }}
              >
                <option value="">Select enquiry</option>
                {data.enquiries.map((e: any) => <option key={e.id} value={e.id}>{e.inquiryNo} — {e.companyName}</option>)}
              </Select>
            </Field>
          )}
          {form.snapshotCompany && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-2.5 space-y-2 text-xs">
              <div className="font-semibold text-amber-900">Site Snapshot (Pre-filled from Enquiry)</div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Company Name"><Input value={form.snapshotCompany || ""} onChange={(e) => setForm({ ...form, snapshotCompany: e.target.value })} /></Field>
                <Field label="Site Person"><Input value={form.snapshotSitePerson || ""} onChange={(e) => setForm({ ...form, snapshotSitePerson: e.target.value })} /></Field>
                <Field label="Site Contact"><Input value={form.snapshotSiteContact || ""} onChange={(e) => setForm({ ...form, snapshotSiteContact: e.target.value })} /></Field>
                <Field label="Site Location / Map"><Input value={form.snapshotLocation || ""} onChange={(e) => setForm({ ...form, snapshotLocation: e.target.value })} /></Field>
              </div>
              <Field label="Scope of Works"><Input value={form.snapshotScope || ""} onChange={(e) => setForm({ ...form, snapshotScope: e.target.value })} /></Field>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Inspector" required>
              <div className="flex gap-1.5">
                {newInspectorMode ? (
                  <Input required value={form.inspectorName || ""} onChange={(e) => setForm({ ...form, inspectorName: e.target.value })} placeholder="Type new inspector name..." />
                ) : (
                  <Select required value={form.inspectorName || ""} onChange={(e) => setForm({ ...form, inspectorName: e.target.value })}>
                    <option value="">-- select inspector --</option>
                    {(data.users || []).map((u: any) => <option key={u.id} value={u.fullName}>{u.fullName}</option>)}
                  </Select>
                )}
                <Button type="button" size="sm" variant="secondary" onClick={() => setNewInspectorMode(!newInspectorMode)}>
                  {newInspectorMode ? "List" : "+ Add New"}
                </Button>
              </div>
            </Field>
            <Field label="Status">
              <Select value={form.status || "SCHEDULED"} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                <option value="AUTO">(Auto from uploads)</option>
                <option value="SCHEDULED">Scheduled</option>
                <option value="ACCEPTED">Accepted</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="REPORT_CREATED">Report Created</option>
                <option value="COMPLETED">Completed</option>
                <option value="VERIFIED">Verified - Ready for Estimation</option>
                <option value="REWORK_REQUIRED">Rework Required</option>
                <option value="CANCELLED">Cancelled</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Scheduled Date & Time" required><Input type="datetime-local" required value={form.scheduledAt || ""} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} /></Field>
            <Field label="Actual Inspection Date"><Input type="date" value={form.actualDate || ""} onChange={(e) => setForm({ ...form, actualDate: e.target.value })} /></Field>
          </div>
          <Field label="Final Scope of Work / Findings"><Textarea rows={2} value={form.findings || ""} onChange={(e) => setForm({ ...form, findings: e.target.value })} /></Field>
          <Field label="Measurements"><Textarea rows={2} value={form.measurements || ""} onChange={(e) => setForm({ ...form, measurements: e.target.value })} placeholder="e.g. tank dia 1.5m x 2.0m, roof slab 4 x 6m" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Site Conditions"><Textarea rows={2} value={form.siteConditions || ""} onChange={(e) => setForm({ ...form, siteConditions: e.target.value })} placeholder="Access, parking, power, water" /></Field>
            <Field label="Requirements"><Textarea rows={2} value={form.requirements || ""} onChange={(e) => setForm({ ...form, requirements: e.target.value })} placeholder="Permits, scaffolding, crane, PPE" /></Field>
          </div>
          <Field label="Voice Note Transcript (English)"><Textarea rows={2} value={form.voiceNotesTranscript || ""} onChange={(e) => setForm({ ...form, voiceNotesTranscript: e.target.value })} /></Field>
          <Field label="Site Photos / Inspection Report / Layout Drawings">
            <Input
              type="file"
              multiple
              accept=".pdf,.dwg,.doc,.docx,.jpg,.jpeg,.png"
              onChange={(e) => {
                const names = Array.from(e.target.files || []).map((f) => f.name).join(", ");
                if (names) setForm({ ...form, attachmentNames: names });
              }}
            />
            {form.attachmentNames && <div className="mt-1 text-[11px] text-slate-500">Attached: {form.attachmentNames}</div>}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Notes for Inspector"><Input value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Special instructions, parking, access" /></Field>
            <Field label="Reschedule / Return Reason"><Input value={form.rescheduleReason || ""} onChange={(e) => setForm({ ...form, rescheduleReason: e.target.value })} /></Field>
          </div>
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">{editingId ? "Save Changes" : "Schedule"}</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "estimation"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? `Edit ${form.estNo || "Estimation"}` : "New Estimation"} maxWidth="max-w-5xl">
        {(() => {
          const sheets: any[] = Array.isArray(form.sheets) && form.sheets.length > 0
            ? form.sheets
            : [{
                code: "EST-1",
                scopeTitle: form.scopeSummary || "",
                profitPct: form.profitMarkupPct ?? 35,
                taxPct: form.provisionRatePct ?? 9,
                commissionPct: form.commissionPct ?? 0,
                quoteValue: form.proposedQuoteValue ?? "",
                lines: Array.isArray(form.lines) && form.lines.length > 0 ? form.lines : [{ head: "PURCHASE", description: "", unit: "LPSM", duration: "", qty: 1, unitCost: 0 }],
              }];
          const setSheets = (nextSheets: any[]) => {
            const flatLines = nextSheets.flatMap((s) => s.lines || []);
            setForm((prev) => ({ ...prev, sheets: nextSheets, lines: flatLines }));
          };
          const sheetCalcs = sheets.map((s) => ({ sheet: s, ...computeSheetTotals(s) }));
          const subtotalQuotes = Math.round(sheetCalcs.reduce((acc, x) => acc + x.quoteValue, 0) * 100) / 100;
          const negVal = Number(form.negotiationValue) || 0;
          const finalGrandTotal = Math.round((
            form.negotiationMode === "ADD"
              ? subtotalQuotes + negVal
              : form.negotiationMode === "SUBTRACT"
                ? subtotalQuotes - negVal
                : form.negotiationMode === "DISCOUNT_PCT"
                  ? subtotalQuotes * (1 - negVal / 100)
                  : subtotalQuotes
          ) * 100) / 100;

          const handleSubmitEstimation = (e: React.FormEvent) => {
            e.preventDefault();
            const flatLines = sheets.flatMap((s) =>
              (s.lines || []).filter((l: any) => String(l.description || "").trim().length > 0),
            );
            const headTotals = flatLines.reduce(
              (acc: { purchaseTotal: number; labourTotal: number; overheadTotal: number; miscTotal: number }, l: any) => {
                const qty = Number(l.qty) || 0;
                const dur = l.duration && !Number.isNaN(Number(l.duration)) && Number(l.duration) > 0 ? Number(l.duration) : 1;
                const amt = Math.round(qty * dur * (Number(l.unitCost) || 0) * 100) / 100;
                if (["PURCHASE", "MATERIAL", "FINISHING", "TRANSPORTATION", "FREIGHT", "TRANSIT", "CUSTOM_CHARGES", "IMPORT_DUTY_TAX", "CIVIL"].includes(l.head)) acc.purchaseTotal += amt;
                else if (l.head === "LABOUR") acc.labourTotal += amt;
                else if (["OVERHEAD", "RENTAL", "INSURANCE_CHARGE", "TRANSIT_INSURANCE"].includes(l.head)) acc.overheadTotal += amt;
                else acc.miscTotal += amt;
                return acc;
              },
              { purchaseTotal: 0, labourTotal: 0, overheadTotal: 0, miscTotal: 0 },
            );
            const firstSheet = sheets[0] || {};
            const meta = sheets.map((s, idx) => ({
              code: s.code || `EST-${idx + 1}`,
              scopeTitle: s.scopeTitle || "",
              profitPct: Number(s.profitPct ?? 35),
              taxPct: Number(s.taxPct ?? 9),
              commissionPct: Number(s.commissionPct ?? 0),
              quoteValue: s.quoteValue ?? "",
              lineCount: (s.lines || []).filter((l: any) => String(l.description || "").trim().length > 0).length,
            }));
            const cleanNotes = stripSheetMeta(form.notes);
            const packedNotes = `${cleanNotes ? `${cleanNotes}\n` : ""}<!--EST_SHEETS:${JSON.stringify(meta)}-->`;
            const readableScope = sheets
              .map((s, idx) => `${s.code || `EST-${idx + 1}`}${s.scopeTitle ? `: ${s.scopeTitle}` : ""}`)
              .join(" | ");
            submitForm("estimation", {
              ...form,
              lines: flatLines,
              purchaseTotal: Math.round(headTotals.purchaseTotal * 100) / 100,
              labourTotal: Math.round(headTotals.labourTotal * 100) / 100,
              overheadTotal: Math.round(headTotals.overheadTotal * 100) / 100,
              miscTotal: Math.round(headTotals.miscTotal * 100) / 100,
              profitMarkupPct: Number(firstSheet.profitPct ?? 35),
              provisionRatePct: Number(firstSheet.taxPct ?? 9),
              commissionPct: Number(firstSheet.commissionPct ?? 0),
              proposedQuoteValue: finalGrandTotal,
              scopeSummary: readableScope || form.scopeSummary || "",
              notes: packedNotes,
            });
          };

          return (
            <form className="space-y-4" onSubmit={handleSubmitEstimation}>
              {editingId && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 text-xs">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Estimation</div>
                    <div className="mt-0.5 font-mono font-bold text-brand-700">{form.estNo} · v{form.version || 1}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Status</div>
                    <div className="mt-0.5"><Badge status={form.status || "DRAFT"} /></div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Created</div>
                    <div className="mt-0.5 font-medium text-slate-700">{form.createdAt ? formatDate(form.createdAt) : "—"}</div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                {editingId ? (
                  <div className="sm:col-span-6">
                    <Field label="EST No" required>
                      <Input required value={form.estNo || ""} onChange={(e) => setForm({ ...form, estNo: e.target.value })} />
                    </Field>
                    <p className="mt-1 text-[11px] text-slate-400">Editable to close series gaps; every revision shares this number.</p>
                  </div>
                ) : (
                  <>
                    <div className="sm:col-span-6">
                      <Field label="Enquiry" required>
                        <Select required value={form.enquiryId || ""} onChange={(e) => setForm({ ...form, enquiryId: e.target.value })}>
                          <option value="">Select enquiry</option>
                          {data.enquiries.map((e: any) => <option key={e.id} value={e.id}>{e.inquiryNo} — {e.companyName}</option>)}
                        </Select>
                      </Field>
                    </div>
                    <div className="sm:col-span-6">
                      <Field label="Copy Sheets from Previous Estimation">
                        <div className="flex gap-1.5">
                          <Select value={estTemplateId} onChange={(e) => setEstTemplateId(e.target.value)}>
                            <option value="">— select estimation —</option>
                            {(data.estimations || []).map((x: any) => <option key={x.id} value={x.id}>{x.estNo} — {x.companyName}</option>)}
                          </Select>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              const src = (data.estimations || []).find((x: any) => x.id === estTemplateId);
                              if (!src) return;
                              const loadedSheets = parseEstimationSheets(src);
                              setForm((prev) => ({
                                ...prev,
                                sheets: loadedSheets,
                                lines: loadedSheets.flatMap((s: any) => s.lines || []),
                                scopeSummary: prev.scopeSummary || src.scopeSummary || "",
                                assumptions: prev.assumptions || src.assumptions || "",
                              }));
                            }}
                          >
                            Load Sheets
                          </Button>
                        </div>
                      </Field>
                    </div>
                  </>
                )}
                <div className={editingId ? "sm:col-span-2" : "sm:col-span-4"}>
                  <Field label="Project Duration"><Input type="number" value={form.projectDurationValue ?? ""} onChange={(e) => setForm({ ...form, projectDurationValue: e.target.value })} /></Field>
                </div>
                <div className={editingId ? "sm:col-span-2" : "sm:col-span-4"}>
                  <Field label="Duration Unit">
                    <Select value={form.projectDurationUnit || "DAYS"} onChange={(e) => setForm({ ...form, projectDurationUnit: e.target.value })}>
                      <option value="DAYS">Days</option>
                      <option value="MONTHS">Months</option>
                    </Select>
                  </Field>
                </div>
                <div className={editingId ? "sm:col-span-2" : "sm:col-span-4"}>
                  <Field label="Currency"><Input value={form.currency || "AED"} onChange={(e) => setForm({ ...form, currency: e.target.value })} /></Field>
                </div>
              </div>

              <datalist id="crm-services-list">
                {(data.services || []).map((s: any) => <option key={s.id} value={s.name} />)}
              </datalist>

              {/* Multi-Scope Estimation Sheets */}
              <div className="space-y-3">
                {sheetCalcs.map(({ sheet, costTotal, profitAmt, taxAmt, commissionAmt, grandTotal }, sIdx) => (
                  <div key={sIdx} className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm">
                    <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                      <span className="inline-flex items-center rounded-md border border-brand-200 bg-brand-50 px-2 py-0.5 font-mono text-xs font-bold text-brand-700">
                        {sheet.code || `EST-${sIdx + 1}`}
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Scope</span>
                      <Input
                        className="flex-1 min-w-[200px]"
                        placeholder="e.g. Supply & Delivery of GLS Tank"
                        value={sheet.scopeTitle || ""}
                        onChange={(e) => {
                          const next = [...sheets];
                          next[sIdx] = { ...sheet, scopeTitle: e.target.value };
                          setSheets(next);
                        }}
                      />
                      {sheets.length > 1 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="text-rose-600 hover:bg-rose-50"
                          onClick={() => {
                            const next = sheets
                              .filter((_, i) => i !== sIdx)
                              .map((s, idx) => ({ ...s, code: `EST-${idx + 1}` }));
                            setSheets(next);
                          }}
                        >
                          Remove Sheet
                        </Button>
                      )}
                    </div>

                    <div className="p-3 overflow-x-auto space-y-2">
                      <div className="grid grid-cols-12 gap-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400 min-w-[740px] px-1">
                        <span className="col-span-1">SL</span>
                        <span className="col-span-3">Service Description</span>
                        <span className="col-span-2">Head</span>
                        <span className="col-span-1">Qty</span>
                        <span className="col-span-1">Unit</span>
                        <span className="col-span-1">Rate</span>
                        <span className="col-span-1">Duration</span>
                        <span className="col-span-1 text-right">Amount</span>
                        <span className="col-span-1 text-right"></span>
                      </div>
                      {(sheet.lines || []).map((ln: any, lIdx: number) => {
                        const dur = ln.duration && !Number.isNaN(Number(ln.duration)) && Number(ln.duration) > 0 ? Number(ln.duration) : 1;
                        const rowAmt = (Number(ln.qty) || 0) * dur * (Number(ln.unitCost) || 0);
                        return (
                          <div key={lIdx} className="grid grid-cols-12 gap-2 items-center text-xs min-w-[740px]">
                            <span className="col-span-1 font-mono text-slate-400 pl-1">{lIdx + 1}</span>
                            <Input
                              className="col-span-3"
                              list="crm-services-list"
                              placeholder="Type service or pick..."
                              value={ln.description || ""}
                              onChange={(e) => {
                                const nextLines = [...(sheet.lines || [])];
                                nextLines[lIdx] = { ...ln, description: e.target.value };
                                const next = [...sheets];
                                next[sIdx] = { ...sheet, lines: nextLines };
                                setSheets(next);
                              }}
                            />
                            <Select
                              className="col-span-2"
                              value={ln.head || "PURCHASE"}
                              onChange={(e) => {
                                const nextLines = [...(sheet.lines || [])];
                                nextLines[lIdx] = { ...ln, head: e.target.value };
                                const next = [...sheets];
                                next[sIdx] = { ...sheet, lines: nextLines };
                                setSheets(next);
                              }}
                            >
                              <option value="CIVIL">Civil</option>
                              <option value="CUSTOM_CHARGES">Custom Charges</option>
                              <option value="FINISHING">Finishing</option>
                              <option value="FREIGHT">Freight</option>
                              <option value="IMPORT_DUTY_TAX">Import Duty and Tax</option>
                              <option value="INSURANCE_CHARGE">Insurance Charge</option>
                              <option value="LABOUR">Labour</option>
                              <option value="MATERIAL">Material</option>
                              <option value="MISC">Misc</option>
                              <option value="OVERHEAD">Overhead</option>
                              <option value="PURCHASE">Purchase</option>
                              <option value="RENTAL">Rental</option>
                              <option value="SUBCONTRACT">Subcontract</option>
                              <option value="TRANSIT">Transit</option>
                              <option value="TRANSIT_INSURANCE">Transit Insurance</option>
                              <option value="TRANSPORTATION">Transportation</option>
                            </Select>
                            <Input
                              className="col-span-1"
                              type="number"
                              value={ln.qty ?? 1}
                              onChange={(e) => {
                                const nextLines = [...(sheet.lines || [])];
                                nextLines[lIdx] = { ...ln, qty: e.target.value };
                                const next = [...sheets];
                                next[sIdx] = { ...sheet, lines: nextLines };
                                setSheets(next);
                              }}
                            />
                            <Input
                              className="col-span-1"
                              value={ln.unit || "LPSM"}
                              onChange={(e) => {
                                const nextLines = [...(sheet.lines || [])];
                                nextLines[lIdx] = { ...ln, unit: e.target.value };
                                const next = [...sheets];
                                next[sIdx] = { ...sheet, lines: nextLines };
                                setSheets(next);
                              }}
                            />
                            <Input
                              className="col-span-1"
                              type="number"
                              value={ln.unitCost ?? 0}
                              onChange={(e) => {
                                const nextLines = [...(sheet.lines || [])];
                                nextLines[lIdx] = { ...ln, unitCost: e.target.value };
                                const next = [...sheets];
                                next[sIdx] = { ...sheet, lines: nextLines };
                                setSheets(next);
                              }}
                            />
                            <Input
                              className="col-span-1"
                              placeholder="5 Days"
                              value={ln.duration || ""}
                              onChange={(e) => {
                                const nextLines = [...(sheet.lines || [])];
                                nextLines[lIdx] = { ...ln, duration: e.target.value };
                                const next = [...sheets];
                                next[sIdx] = { ...sheet, lines: nextLines };
                                setSheets(next);
                              }}
                            />
                            <span className="col-span-1 text-right font-mono font-semibold text-slate-700 truncate">
                              {formatMoney(rowAmt, "")}
                            </span>
                            <div className="col-span-1 text-right">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="text-rose-600 hover:bg-rose-50"
                                onClick={() => {
                                  const nextLines = (sheet.lines || []).filter((_: any, i: number) => i !== lIdx);
                                  const next = [...sheets];
                                  next[sIdx] = { ...sheet, lines: nextLines.length > 0 ? nextLines : [{ head: "PURCHASE", description: "", unit: "LPSM", duration: "", qty: 1, unitCost: 0 }] };
                                  setSheets(next);
                                }}
                              >
                                ×
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            const next = [...sheets];
                            next[sIdx] = {
                              ...sheet,
                              lines: [...(sheet.lines || []), { head: "PURCHASE", description: "", unit: "LPSM", duration: "", qty: 1, unitCost: 0 }],
                            };
                            setSheets(next);
                          }}
                        >
                          + Add Line Item
                        </Button>
                        <span className="text-[11px] text-slate-400">Tip: type any new service name or pick from Services Master.</span>
                      </div>
                    </div>

                    {/* Per-sheet Cost & Markup Footer */}
                    <div className="border-t border-slate-200 bg-slate-50/70 px-3.5 py-3 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center text-xs">
                      <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold uppercase text-emerald-700">Profit %</span>
                            <span className="font-mono font-semibold text-emerald-700">{formatMoney(profitAmt, "")}</span>
                          </div>
                          <Input
                            className="mt-1"
                            type="number"
                            step="0.1"
                            value={sheet.profitPct ?? 35}
                            onChange={(e) => {
                              const next = [...sheets];
                              next[sIdx] = { ...sheet, profitPct: e.target.value };
                              setSheets(next);
                            }}
                          />
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold uppercase text-sky-700">Corp. Tax %</span>
                            <span className="font-mono font-semibold text-sky-700">{formatMoney(taxAmt, "")}</span>
                          </div>
                          <Input
                            className="mt-1"
                            type="number"
                            step="0.1"
                            value={sheet.taxPct ?? 9}
                            onChange={(e) => {
                              const next = [...sheets];
                              next[sIdx] = { ...sheet, taxPct: e.target.value };
                              setSheets(next);
                            }}
                          />
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold uppercase text-rose-600">Commission %</span>
                            <span className="font-mono font-semibold text-rose-600">{formatMoney(commissionAmt, "")}</span>
                          </div>
                          <Input
                            className="mt-1"
                            type="number"
                            step="0.1"
                            value={sheet.commissionPct ?? 0}
                            onChange={(e) => {
                              const next = [...sheets];
                              next[sIdx] = { ...sheet, commissionPct: e.target.value };
                              setSheets(next);
                            }}
                          />
                        </div>
                      </div>
                      <div className="lg:col-span-5 space-y-1.5">
                        <div className="flex items-center justify-between text-slate-600">
                          <span className="font-medium">Sheet Cost Total</span>
                          <span className="font-mono font-semibold text-slate-800">{formatMoney(costTotal, form.currency || "AED")}</span>
                        </div>
                        <div className="flex items-center justify-between text-brand-700">
                          <span className="font-semibold">Sheet Grand Total</span>
                          <span className="font-mono font-bold">{formatMoney(grandTotal, form.currency || "AED")}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <span className="font-semibold text-emerald-700 whitespace-nowrap">Quote Value</span>
                          <Input
                            className="max-w-[160px] text-right font-mono font-semibold"
                            type="number"
                            step="0.01"
                            placeholder={grandTotal.toFixed(2)}
                            value={sheet.quoteValue ?? ""}
                            onChange={(e) => {
                              const next = [...sheets];
                              next[sIdx] = { ...sheet, quoteValue: e.target.value };
                              setSheets(next);
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = sheets.length + 1;
                    setSheets([
                      ...sheets,
                      {
                        code: `EST-${nextIdx}`,
                        scopeTitle: "",
                        profitPct: 35,
                        taxPct: 9,
                        commissionPct: 0,
                        quoteValue: "",
                        lines: [{ head: "PURCHASE", description: "", unit: "LPSM", duration: "", qty: 1, unitCost: 0 }],
                      },
                    ]);
                  }}
                  className="w-full rounded-xl border border-dashed border-slate-300 bg-slate-50/40 py-2.5 text-xs font-semibold text-slate-600 transition hover:border-brand-400 hover:bg-brand-50/40 hover:text-brand-700"
                >
                  + Add another Scope (EST sheet)
                </button>
              </div>

              {/* Estimation Summary across all scopes + Negotiation Gap */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Estimation Summary</div>
                <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-3">
                  {sheetCalcs.map(({ sheet, quoteValue }, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2">
                      <span className="text-slate-700 truncate">
                        <span className="font-mono font-bold text-brand-700">{sheet.code || `EST-${idx + 1}`}</span>
                        {sheet.scopeTitle ? <span className="ml-2 text-slate-500">{sheet.scopeTitle}</span> : null}
                      </span>
                      <span className="font-mono font-semibold text-slate-800 whitespace-nowrap">{formatMoney(quoteValue, form.currency || "AED")}</span>
                    </div>
                  ))}
                  <div className="border-t border-slate-100 pt-1.5 flex items-center justify-between font-semibold text-slate-700">
                    <span>Subtotal (All Scopes)</span>
                    <span className="font-mono">{formatMoney(subtotalQuotes, form.currency || "AED")}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-4">
                    <Field label="Negotiation Gap">
                      <Select value={form.negotiationMode || "NONE"} onChange={(e) => setForm({ ...form, negotiationMode: e.target.value })}>
                        <option value="NONE">None</option>
                        <option value="ADD">Add (+)</option>
                        <option value="SUBTRACT">Subtract (-)</option>
                        <option value="DISCOUNT_PCT">Discount (%)</option>
                      </Select>
                    </Field>
                  </div>
                  <div className="sm:col-span-3">
                    <Field label="Adjustment Value">
                      <Input
                        type="number"
                        step="0.01"
                        disabled={!form.negotiationMode || form.negotiationMode === "NONE"}
                        value={form.negotiationValue ?? 0}
                        onChange={(e) => setForm({ ...form, negotiationValue: e.target.value })}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-5">
                    <div className="flex items-center justify-between rounded-lg bg-brand-600 px-3.5 py-2.5 text-white">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-brand-100">Grand Total</span>
                      <span className="font-mono text-base font-bold">{formatMoney(finalGrandTotal, form.currency || "AED")}</span>
                    </div>
                  </div>
                </div>
              </div>

              <Field label="Remarks">
                <Textarea rows={2} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Assumptions, exclusions, notes..." />
              </Field>

              <div className="flex justify-end gap-2 pt-1">
                <Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button>
                <Button type="submit">{editingId ? "Save Changes" : "Submit Estimation"}</Button>
              </div>
            </form>
          );
        })()}
      </Modal>

      <Modal open={modal === "boq"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? `Edit ${form.boqNo || "BOQ / POQ"}` : "Add BOQ / POQ"} maxWidth="max-w-6xl">
        {(() => {
          const lines: any[] = Array.isArray(form.lines) ? form.lines : [];
          const linkedQuote = (data.quotations || []).find((q: any) => q.id === form.quotationId);
          const estTotalSum = Math.round(lines.reduce((acc, l) => {
            const val = l.totalAmount !== undefined && l.totalAmount !== "" ? Number(l.totalAmount) || 0 : (Number(l.qty) || 0) * (Number(l.unitPrice) || 0);
            return acc + val;
          }, 0) * 100) / 100;
          const procActualSum = Math.round(lines.reduce((acc, l) => acc + (Number(l.procAmount) || 0), 0) * 100) / 100;
          const remainingBalance = Math.round((estTotalSum - procActualSum) * 100) / 100;
          const variancePct = estTotalSum > 0 ? ((procActualSum - estTotalSum) / estTotalSum) * 100 : 0;

          const submitBoq = (targetStatus?: string) => {
            const cleanLines = lines.filter((l) => String(l.service || "").trim().length > 0).map((l) => ({
              service: l.service,
              head: l.head || "MATERIAL",
              unit: l.unit || "LOT",
              qty: Number(l.qty) || 1,
              unitPrice: Number(l.unitPrice) || 0,
              totalAmount: l.totalAmount !== undefined && l.totalAmount !== "" ? Number(l.totalAmount) || 0 : (Number(l.qty) || 1) * (Number(l.unitPrice) || 0),
              poNumber: l.poNumber || "",
              poDate: l.poDate || "",
            }));
            const procArr = lines.filter((l) => String(l.service || "").trim().length > 0).map((l) => Number(l.procAmount) || 0);
            const cleanRemarks = stripBoqMeta(form.remarks);
            const packedRemarks = `${cleanRemarks ? `${cleanRemarks}\n` : ""}<!--BOQ_PROC:${JSON.stringify(procArr)}-->`;
            submitForm("boq", {
              ...form,
              status: targetStatus || form.status || "OPEN",
              lines: cleanLines,
              remarks: packedRemarks,
            });
          };

          return (
            <form className="space-y-4 text-xs" onSubmit={(e) => { e.preventDefault(); submitBoq(editingId ? form.status : "OPEN"); }}>
              {/* Source Quotation / BOQ Header Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Quotation</div>
                  <div className="mt-0.5 font-mono font-bold text-brand-700">{linkedQuote?.quoteNo || "—"}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Customer</div>
                  <div className="mt-0.5 font-semibold text-slate-800 truncate">{form.companyName || linkedQuote?.companyName || "—"}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Quotation Total</div>
                  <div className="mt-0.5 font-mono font-bold text-slate-900">{linkedQuote ? formatMoney(linkedQuote.totalAmount || 0, "AED") : "—"}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">BOQ Status</div>
                  <div className="mt-0.5"><Badge status={form.status || "DRAFT"} /></div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Lines</div>
                  <div className="mt-0.5 font-mono font-bold text-slate-900">{lines.length}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-start">
                <Field label="Document Type" required>
                  <Select value={form.docType || "BOQ"} onChange={(e) => setForm({ ...form, docType: e.target.value })}>
                    <option value="BOQ">BOQ (Bill of Quantities)</option>
                    <option value="POQ">POQ (Preserved separately)</option>
                  </Select>
                </Field>
                <Field label="Source Quotation (Optional)">
                  <Select
                    value={form.quotationId || ""}
                    onChange={(e) => {
                      const qId = e.target.value;
                      const qt = (data.quotations || []).find((x: any) => x.id === qId);
                      const linkedEst = qt?.estimationId ? (data.estimations || []).find((x: any) => x.id === qt.estimationId) : null;
                      if (linkedEst && (linkedEst.lines || []).length > 0) {
                        const inherited = linkedEst.lines.map((l: any) => ({
                          service: l.description,
                          head: l.head || "MATERIAL",
                          unit: l.unit || "LOT",
                          qty: Number(l.qty) || 1,
                          unitPrice: Number(l.unitCost) || 0,
                          totalAmount: Number(l.totalCost ?? (Number(l.qty) || 1) * (Number(l.unitCost) || 0)),
                          procAmount: 0,
                          poNumber: "",
                          poDate: "",
                        }));
                        updateBoqLines(inherited);
                        setForm((prev) => ({
                          ...prev,
                          quotationId: qId,
                          estimationId: linkedEst.id,
                          enquiryId: prev.enquiryId || qt?.enquiryId || linkedEst.enquiryId || "",
                          companyName: prev.companyName || qt?.companyName || linkedEst.companyName || "",
                        }));
                      } else if (qt) {
                        setForm((prev) => ({
                          ...prev,
                          quotationId: qId,
                          enquiryId: prev.enquiryId || qt.enquiryId || "",
                          companyName: prev.companyName || qt.companyName || "",
                        }));
                      } else {
                        setForm({ ...form, quotationId: qId });
                      }
                    }}
                  >
                    <option value="">None</option>
                    {(data.quotations || []).map((q: any) => <option key={q.id} value={q.id}>{q.quoteNo} — {q.companyName}</option>)}
                  </Select>
                </Field>
                <Field label="Link Estimation (Auto-Inherits)">
                  <Select
                    value={form.estimationId || ""}
                    onChange={(e) => {
                      const estId = e.target.value;
                      const est = (data.estimations || []).find((x: any) => x.id === estId);
                      if (est && (est.lines || []).length > 0) {
                        const inherited = est.lines.map((l: any) => ({
                          service: l.description,
                          head: l.head || "MATERIAL",
                          unit: l.unit || "LOT",
                          qty: Number(l.qty) || 1,
                          unitPrice: Number(l.unitCost) || 0,
                          totalAmount: Number(l.totalCost ?? (Number(l.qty) || 1) * (Number(l.unitCost) || 0)),
                          procAmount: 0,
                          poNumber: "",
                          poDate: "",
                        }));
                        updateBoqLines(inherited);
                        setForm((prev) => ({ ...prev, estimationId: estId, enquiryId: prev.enquiryId || est.enquiryId || "", companyName: prev.companyName || est.companyName }));
                      } else {
                        setForm({ ...form, estimationId: estId });
                      }
                    }}
                  >
                    <option value="">None</option>
                    {data.estimations.map((e: any) => <option key={e.id} value={e.id}>{e.estNo} — {e.companyName}</option>)}
                  </Select>
                </Field>
                <Field label="Company Name" required>
                  <Input required value={form.companyName || ""} onChange={(e) => setForm({ ...form, companyName: e.target.value })} />
                </Field>
              </div>

              {/* Bill of Quantities: Estimation vs Procurement Split Table */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
                  <div>
                    <span className="font-semibold text-slate-800">Bill of Quantities</span>
                    <span className="ml-2 text-[11px] text-slate-500">Estimation TOTAL is editable to re-allocate budget; track actual spend in Procurement.</span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => updateBoqLines([...lines, { service: "", head: "MATERIAL", unit: "NOS", qty: 1, unitPrice: 0, totalAmount: 0, procAmount: 0, poNumber: "", poDate: "" }])}
                  >
                    + Add Row
                  </Button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[980px]">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        <th colSpan={6} className="py-1.5 px-2.5 border-r border-slate-200">Estimation (Budget Allocation)</th>
                        <th colSpan={6} className="py-1.5 px-2.5">Procurement (Actual Spend &amp; Fund Status)</th>
                      </tr>
                      <tr className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        <th className="py-2 px-2 w-10">SL</th>
                        <th className="py-2 px-2">Service</th>
                        <th className="py-2 px-2 w-32">Head</th>
                        <th className="py-2 px-2 w-28">Qty / Unit</th>
                        <th className="py-2 px-2 w-24">Price</th>
                        <th className="py-2 px-2 w-28 border-r border-slate-200">Total</th>
                        <th className="py-2 px-2 w-28">Amount</th>
                        <th className="py-2 px-2 w-28">PO Number</th>
                        <th className="py-2 px-2 w-32">Date</th>
                        <th className="py-2 px-2 w-24 text-right">Balance</th>
                        <th className="py-2 px-2 w-28 text-center">Fund Status</th>
                        <th className="py-2 px-2 w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {lines.length === 0 ? (
                        <tr>
                          <td colSpan={12} className="py-6 text-center text-slate-400">
                            Select a Source Quotation or Estimation above to auto-inherit lines, or click &ldquo;+ Add Row&rdquo;.
                          </td>
                        </tr>
                      ) : lines.map((ln: any, idx: number) => {
                        const estAmt = ln.totalAmount !== undefined && ln.totalAmount !== "" ? Number(ln.totalAmount) || 0 : (Number(ln.qty) || 0) * (Number(ln.unitPrice) || 0);
                        const procAmt = Number(ln.procAmount) || 0;
                        const bal = estAmt - procAmt;
                        const ratio = estAmt > 0 ? procAmt / estAmt : 0;
                        const fundLabel = procAmt === 0 ? "—" : ratio > 1 ? "OVER" : ratio >= 0.8 ? "80%-99%" : "UNDER 80%";
                        const fundCls = fundLabel === "OVER"
                          ? "bg-rose-50 text-rose-700 border-rose-200"
                          : fundLabel === "80%-99%"
                            ? "bg-amber-50 text-amber-800 border-amber-200"
                            : fundLabel === "UNDER 80%"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-slate-100 text-slate-500 border-slate-200";
                        return (
                          <tr key={idx} className="hover:bg-slate-50/50">
                            <td className="py-1.5 px-2 font-mono text-slate-400">{idx + 1}</td>
                            <td className="py-1.5 px-1.5">
                              <Input
                                list="crm-services-list"
                                placeholder="Service"
                                value={ln.service || ""}
                                onChange={(e) => {
                                  const next = [...lines]; next[idx] = { ...ln, service: e.target.value }; updateBoqLines(next);
                                }}
                              />
                            </td>
                            <td className="py-1.5 px-1.5">
                              <Select
                                value={ln.head || "MATERIAL"}
                                onChange={(e) => {
                                  const next = [...lines]; next[idx] = { ...ln, head: e.target.value }; updateBoqLines(next);
                                }}
                              >
                                <option value="MATERIAL">Material</option>
                                <option value="PURCHASE">Purchase</option>
                                <option value="LABOUR">Labour</option>
                                <option value="FINISHING">Finishing</option>
                                <option value="FREIGHT">Freight</option>
                                <option value="SUBCONTRACT">Subcontract</option>
                                <option value="OVERHEAD">Overhead</option>
                                <option value="MISC">Misc</option>
                              </Select>
                            </td>
                            <td className="py-1.5 px-1.5">
                              <div className="flex gap-1">
                                <Input
                                  className="w-14"
                                  type="number"
                                  value={ln.qty ?? 1}
                                  onChange={(e) => {
                                    const q = Number(e.target.value) || 0;
                                    const next = [...lines];
                                    next[idx] = { ...ln, qty: e.target.value, totalAmount: Math.round(q * (Number(ln.unitPrice) || 0) * 100) / 100 };
                                    updateBoqLines(next);
                                  }}
                                />
                                <Input
                                  className="w-14"
                                  value={ln.unit || "NOS"}
                                  onChange={(e) => {
                                    const next = [...lines]; next[idx] = { ...ln, unit: e.target.value }; updateBoqLines(next);
                                  }}
                                />
                              </div>
                            </td>
                            <td className="py-1.5 px-1.5">
                              <Input
                                type="number"
                                value={ln.unitPrice ?? 0}
                                onChange={(e) => {
                                  const p = Number(e.target.value) || 0;
                                  const next = [...lines];
                                  next[idx] = { ...ln, unitPrice: e.target.value, totalAmount: Math.round((Number(ln.qty) || 0) * p * 100) / 100 };
                                  updateBoqLines(next);
                                }}
                              />
                            </td>
                            <td className="py-1.5 px-1.5 border-r border-slate-200">
                              <Input
                                className="text-right font-mono font-semibold"
                                type="number"
                                step="0.01"
                                value={ln.totalAmount ?? estAmt}
                                onChange={(e) => {
                                  const next = [...lines]; next[idx] = { ...ln, totalAmount: e.target.value }; updateBoqLines(next);
                                }}
                              />
                            </td>
                            <td className="py-1.5 px-1.5">
                              <Input
                                className="text-right font-mono"
                                type="number"
                                step="0.01"
                                value={ln.procAmount ?? 0}
                                onChange={(e) => {
                                  const next = [...lines]; next[idx] = { ...ln, procAmount: e.target.value }; updateBoqLines(next);
                                }}
                              />
                            </td>
                            <td className="py-1.5 px-1.5">
                              <Input
                                placeholder="PO No."
                                value={ln.poNumber || ""}
                                onChange={(e) => {
                                  const next = [...lines]; next[idx] = { ...ln, poNumber: e.target.value }; updateBoqLines(next);
                                }}
                              />
                            </td>
                            <td className="py-1.5 px-1.5">
                              <Input
                                type="date"
                                value={ln.poDate || ""}
                                onChange={(e) => {
                                  const next = [...lines]; next[idx] = { ...ln, poDate: e.target.value }; updateBoqLines(next);
                                }}
                              />
                            </td>
                            <td className={`py-1.5 px-2 text-right font-mono font-semibold ${bal < 0 ? "text-rose-600" : "text-slate-700"}`}>
                              {formatMoney(bal, "")}
                            </td>
                            <td className="py-1.5 px-2 text-center">
                              <Badge label={fundLabel} className={fundCls} />
                            </td>
                            <td className="py-1.5 px-1 text-center">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="text-rose-600 hover:bg-rose-50"
                                onClick={() => {
                                  const next = lines.filter((_, i) => i !== idx);
                                  updateBoqLines(next);
                                }}
                              >
                                ×
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {lines.length > 0 && (
                      <tfoot>
                        <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-800">
                          <td colSpan={5} className="py-2 px-2.5 text-right uppercase text-[11px] text-slate-500">Totals</td>
                          <td className="py-2 px-2.5 text-right font-mono border-r border-slate-200">{formatMoney(estTotalSum, "")}</td>
                          <td className="py-2 px-2.5 text-right font-mono">{formatMoney(procActualSum, "")}</td>
                          <td colSpan={2}></td>
                          <td className={`py-2 px-2.5 text-right font-mono ${remainingBalance < 0 ? "text-rose-600" : "text-slate-800"}`}>{formatMoney(remainingBalance, "")}</td>
                          <td colSpan={2}></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>

              {/* Fund Status Legend */}
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600">
                <span className="font-semibold text-slate-700">Fund status legend:</span>
                <span className="inline-flex items-center gap-1"><Badge label="UNDER 80%" className="bg-emerald-50 text-emerald-700 border-emerald-200" /> within budget</span>
                <span className="inline-flex items-center gap-1"><Badge label="80%-99%" className="bg-amber-50 text-amber-800 border-amber-200" /> nearing limit</span>
                <span className="inline-flex items-center gap-1"><Badge label="OVER" className="bg-rose-50 text-rose-700 border-rose-200" /> negative balance — approval required</span>
                <span className="inline-flex items-center gap-1"><Badge label="—" className="bg-slate-100 text-slate-500 border-slate-200" /> no spend recorded</span>
              </div>

              {/* 4 Summary KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Estimation Total</div>
                  <div className="mt-1 font-mono text-base font-bold text-slate-900">{formatMoney(estTotalSum, "AED")}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Procurement Actual</div>
                  <div className="mt-1 font-mono text-base font-bold text-slate-900">{formatMoney(procActualSum, "AED")}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Remaining Balance</div>
                  <div className={`mt-1 font-mono text-base font-bold ${remainingBalance < 0 ? "text-rose-600" : "text-brand-700"}`}>{formatMoney(remainingBalance, "AED")}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Variance</div>
                  <div className={`mt-1 font-mono text-base font-bold ${procActualSum > estTotalSum ? "text-rose-600" : "text-emerald-700"}`}>
                    {formatMoney(procActualSum - estTotalSum, "AED")} ({variancePct.toFixed(1)}%)
                  </div>
                </div>
              </div>

              <Field label="Remarks">
                <Textarea rows={2} value={form.remarks || ""} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="Internal notes about this BOQ (procurement strategy, vendor instructions, ...)" />
              </Field>

              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button>
                <Button variant="secondary" type="button" onClick={() => submitBoq("DRAFT")}>Save Draft</Button>
                <Button type="submit">{editingId ? "Save Changes" : "Create BOQ"}</Button>
              </div>
            </form>
          );
        })()}
      </Modal>

      <Modal open={modal === "quotation"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Quotation" : "New Quotation"} maxWidth="max-w-4xl">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submitForm("quotation", form); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Company Name" required><Input required value={form.companyName || ""} onChange={(e) => setForm({ ...form, companyName: e.target.value })} /></Field>
            <Field label="Quotation Format">
              <Select value={form.formatType || "CONCISE"} onChange={(e) => setForm({ ...form, formatType: e.target.value })}>
                <option value="CONCISE">Concise (1–2 pages)</option>
                <option value="DETAILED">Detailed (Multi-page)</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Subject" required><Input required value={form.subject || ""} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Commercial offer subject" /></Field>
            <Field label="Project Name"><Input value={form.projectName || ""} onChange={(e) => setForm({ ...form, projectName: e.target.value })} /></Field>
          </div>
          {!editingId && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Link Enquiry (Optional)"><Select value={form.enquiryId || ""} onChange={(e) => setForm({ ...form, enquiryId: e.target.value })}><option value="">None</option>{data.enquiries.map((e: any) => <option key={e.id} value={e.id}>{e.inquiryNo} — {e.companyName}</option>)}</Select></Field>
              <Field label="Link Estimation (Optional)"><Select value={form.estimationId || ""} onChange={(e) => setForm({ ...form, estimationId: e.target.value })}><option value="">None</option>{data.estimations.map((e: any) => <option key={e.id} value={e.id}>{e.estNo} — {e.companyName}</option>)}</Select></Field>
            </div>
          )}
          <div className="rounded-lg border border-slate-200 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Commercial Offer Line Items</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setForm({ ...form, lines: [...(form.lines || []), { description: "", duration: "", unit: "LOT", qty: 1, unitPrice: 0 }] })}
              >
                + Add Line
              </Button>
            </div>
            {(form.lines || []).map((ln: any, idx: number) => (
              <div key={idx} className="grid grid-cols-12 gap-1.5 items-center text-xs">
                <Input className="col-span-4" placeholder="Description" value={ln.description || ""} onChange={(e) => {
                  const next = [...form.lines]; next[idx] = { ...ln, description: e.target.value }; updateQuoteLines(next);
                }} />
                <Input className="col-span-2" placeholder="Work Duration" value={ln.duration || ""} onChange={(e) => {
                  const next = [...form.lines]; next[idx] = { ...ln, duration: e.target.value }; updateQuoteLines(next);
                }} />
                <Input className="col-span-2" type="number" placeholder="Unit Rate" value={ln.unitPrice ?? 0} onChange={(e) => {
                  const next = [...form.lines]; next[idx] = { ...ln, unitPrice: e.target.value }; updateQuoteLines(next);
                }} />
                <Input className="col-span-2" type="number" placeholder="Qty" value={ln.qty ?? 1} onChange={(e) => {
                  const next = [...form.lines]; next[idx] = { ...ln, qty: e.target.value }; updateQuoteLines(next);
                }} />
                <Input className="col-span-1" placeholder="Unit" value={ln.unit || "LOT"} onChange={(e) => {
                  const next = [...form.lines]; next[idx] = { ...ln, unit: e.target.value }; updateQuoteLines(next);
                }} />
                <Button type="button" size="sm" variant="ghost" className="col-span-1 text-rose-600" onClick={() => {
                  const next = form.lines.filter((_: any, i: number) => i !== idx); updateQuoteLines(next);
                }}>×</Button>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Subtotal (Before Tax)" required><Input type="number" required value={form.subtotal ?? ""} onChange={(e) => setForm({ ...form, subtotal: e.target.value })} /></Field>
            <Field label="Discount (AED)"><Input type="number" value={form.discountAmount ?? 0} onChange={(e) => setForm({ ...form, discountAmount: e.target.value })} /></Field>
            <Field label="VAT %"><Input type="number" step="0.1" value={form.taxRate ?? 5} onChange={(e) => setForm({ ...form, taxRate: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Validity (Days)"><Input type="number" value={form.validityDays ?? 30} onChange={(e) => setForm({ ...form, validityDays: e.target.value })} /></Field>
            <Field label="PO Number"><Input value={form.clientPoNumber || ""} onChange={(e) => setForm({ ...form, clientPoNumber: e.target.value })} placeholder="e.g. PO-2026-0042" /></Field>
            <Field label="PO Date"><Input type="date" value={form.clientPoDate || ""} onChange={(e) => setForm({ ...form, clientPoDate: e.target.value })} /></Field>
          </div>
          <Field label="PO Document (PDF / JPG / PNG)">
            <Input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              onChange={(e) => {
                const name = e.target.files?.[0]?.name || "";
                if (name) setForm({ ...form, clientPoUrl: name });
              }}
            />
            {form.clientPoUrl && <div className="mt-1 text-[11px] text-slate-500">PO File: {form.clientPoUrl}</div>}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Inclusions (Scope Includes)"><Textarea rows={2} value={form.scopeIncludes || ""} onChange={(e) => setForm({ ...form, scopeIncludes: e.target.value })} /></Field>
            <Field label="Excludes (Scope Excludes)"><Textarea rows={2} value={form.scopeExcludes || ""} onChange={(e) => setForm({ ...form, scopeExcludes: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Ref Drawings"><Textarea rows={2} value={form.refDrawings || ""} onChange={(e) => setForm({ ...form, refDrawings: e.target.value })} /></Field>
            <Field label="Terms & Conditions"><Textarea rows={2} value={form.termsConditions || ""} onChange={(e) => setForm({ ...form, termsConditions: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Payment Terms"><Input value={form.paymentTerms || ""} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} placeholder="50% Advance / 50% Handover" /></Field>
            <Field label="Delivery / Duration Assumptions"><Input value={form.deliveryAssumptions || ""} onChange={(e) => setForm({ ...form, deliveryAssumptions: e.target.value })} /></Field>
          </div>
          <Field label="Remarks"><Textarea rows={2} value={form.remarks || ""} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></Field>
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">{editingId ? "Save Changes" : "Create Quotation"}</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "activity"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Follow-up" : "New Follow-up / Reminder"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submitForm("activity", form); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type"><Select value={form.kind || "FOLLOW_UP"} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="FOLLOW_UP">Follow-up</option><option value="REMINDER">Reminder</option><option value="CALLBACK">Callback</option><option value="AMC">AMC Renewal</option></Select></Field>
            <Field label="Due Date" required><Input type="date" required value={form.dueDate || ""} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Title" required><Input required value={form.title || ""} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
            <Field label="Employee / Assigned To">
              <Select value={form.assignedTo || ""} onChange={(e) => setForm({ ...form, assignedTo: e.target.value })}>
                <option value="">Current User (Auto)</option>
                {(data.users || []).map((u: any) => <option key={u.id} value={u.fullName}>{u.fullName}</option>)}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Link Client (Optional)">
              <Select value={form.clientId || ""} onChange={(e) => setForm({ ...form, clientId: e.target.value })}>
                <option value="">None</option>
                {data.clients.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Link Enquiry (Optional)">
              <Select value={form.enquiryId || ""} onChange={(e) => setForm({ ...form, enquiryId: e.target.value })}>
                <option value="">None</option>
                {data.enquiries.map((e: any) => <option key={e.id} value={e.id}>{e.inquiryNo} — {e.companyName}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Notes"><Textarea rows={2} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save</Button></div>
        </form>
      </Modal>

      {/* CLARIFICATION MODAL (ASK CLIENT GATE) */}
      <Modal
        open={Boolean(clarifyEnqId)}
        onClose={() => { setClarifyEnqId(null); setClarifyQuestion(""); }}
        title="Enquiry Clarifications (Ask Client)"
      >
        {(() => {
          const activeEnq = (data.enquiries || []).find((x: any) => x.id === clarifyEnqId);
          if (!activeEnq) return null;
          const clars = activeEnq.clarifications || [];
          return (
            <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
              <form
                className="space-y-2 rounded-lg border border-slate-200 p-3"
                onSubmit={async (ev) => {
                  ev.preventDefault();
                  if (!clarifyQuestion.trim()) return;
                  await apiFetch("/api/v1/crm", {
                    method: "POST",
                    body: JSON.stringify({ entity: "enquiry_clarification", enquiryId: activeEnq.id, question: clarifyQuestion, channel: clarifyChannel }),
                  });
                  setClarifyQuestion("");
                  await load();
                  setFeedback({ type: "success", text: "Clarification question logged." });
                }}
              >
                <Field label="Channel">
                  <Select value={clarifyChannel} onChange={(e) => setClarifyChannel(e.target.value as "EMAIL" | "PHONE")}>
                    <option value="EMAIL">Email Thread</option>
                    <option value="PHONE">Phone Call</option>
                  </Select>
                </Field>
                <Field label={activeEnq.isFinalized ? "Question for Client (Post-Finalization / Site Clarification)" : "Question for Client"} required>
                  <Textarea rows={2} required value={clarifyQuestion} onChange={(e) => setClarifyQuestion(e.target.value)} placeholder="Ask missing site/scope/drawing details..." />
                </Field>
                <div className="flex justify-end"><Button size="sm" type="submit">Send / Log Question</Button></div>
              </form>
              <div className="space-y-2">
                {clars.length === 0 ? <p className="text-xs text-slate-500">No clarifications logged for {activeEnq.inquiryNo}.</p> : clars.map((c: any) => (
                  <div key={c.id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">{c.question}</span>
                      <Badge status={c.status} />
                    </div>
                    {c.status === "RESOLVED" ? (
                      <div className="text-slate-600">Answer ({c.channel}): <strong>{c.answer}</strong></div>
                    ) : (
                      <div className="flex gap-2">
                        <Input
                          placeholder="Enter client reply..."
                          value={resolveMap[c.id]?.answer || ""}
                          onChange={(e) => setResolveMap({ ...resolveMap, [c.id]: { answer: e.target.value, channel: resolveMap[c.id]?.channel || "EMAIL" } })}
                        />
                        <Button
                          size="sm"
                          type="button"
                          onClick={async () => {
                            const entry = resolveMap[c.id];
                            if (!entry?.answer?.trim()) return;
                            await patch({ entity: "enquiry_clarification_resolve", id: c.id, answer: entry.answer, channel: entry.channel }, "Clarification resolved");
                          }}
                        >
                          Resolve
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* VERIFY INSPECTION / CLIENT SCOPE CONFIRMATION MODAL */}
      <Modal
        open={Boolean(scopeInsp)}
        onClose={() => setScopeInsp(null)}
        title={`Verify Inspection — ${scopeInsp?.enquiry?.inquiryNo || ""}`}
        maxWidth="max-w-2xl"
      >
        {scopeInsp && (
          <form
            className="space-y-4 text-xs"
            onSubmit={async (ev) => {
              ev.preventDefault();
              if (scopeForm.decision === "REWORK_REQUIRED") {
                await patch(
                  {
                    entity: "inspection_update",
                    id: scopeInsp.id,
                    status: "REWORK_REQUIRED",
                    notes: scopeForm.clientConfirmNotes || "Needs Rework",
                  },
                  "Inspection marked Needs Rework",
                );
              } else {
                const res = await patch(
                  { entity: "inspection_confirm_scope", id: scopeInsp.id, ...scopeForm },
                  "Inspection verified — moved to Estimation",
                );
                if (res?.ok) {
                  continueToEstimation(scopeInsp.enquiryId, res.estimation);
                  return;
                }
              }
              setScopeInsp(null);
            }}
          >
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
              <div><div className="text-[10px] uppercase text-slate-500">Company</div><div className="font-semibold text-slate-900 truncate">{scopeInsp.enquiry?.companyName}</div></div>
              <div><div className="text-[10px] uppercase text-slate-500">Inspector</div><div className="font-semibold text-slate-900 truncate">{scopeInsp.inspectorName}</div></div>
              <div><div className="text-[10px] uppercase text-slate-500">Photos / Files</div><div className="font-bold text-slate-900">{scopeInsp.attachmentNames ? scopeInsp.attachmentNames.split(",").length : 0}</div></div>
              <div><div className="text-[10px] uppercase text-slate-500">Report Doc</div><div className="font-bold text-slate-900">{scopeInsp.reportPdfName ? 1 : 0}</div></div>
              <div><div className="text-[10px] uppercase text-slate-500">Actual</div><div className="font-semibold text-slate-900">{formatDate(scopeInsp.actualDate || scopeInsp.scheduledAt)}</div></div>
            </div>

            <div className="rounded-lg border border-slate-200 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">Inspector&apos;s Findings</span>
                <Button type="button" size="sm" variant="secondary" onClick={() => { const id = scopeInsp.id; setScopeInsp(null); setViewInspectionId(id); }}>
                  <Eye className="h-3 w-3" /> Open Full Inspection Portfolio
                </Button>
              </div>
              <div className="rounded bg-slate-50 p-2 text-slate-700">{scopeInsp.findings || scopeInsp.enquiry?.scopeOfWorks || "No findings recorded yet."}</div>
            </div>

            <Field label="Verification Decision" required>
              <div className="flex items-center gap-5 pt-1 text-xs">
                <label className="flex items-center gap-1.5 cursor-pointer font-medium text-emerald-800">
                  <input type="radio" name="verifyDecision" checked={scopeForm.decision === "VERIFIED"} onChange={() => setScopeForm({ ...scopeForm, decision: "VERIFIED" })} />
                  Verified — Ready for Estimation
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer font-medium text-rose-700">
                  <input type="radio" name="verifyDecision" checked={scopeForm.decision === "REWORK_REQUIRED"} onChange={() => setScopeForm({ ...scopeForm, decision: "REWORK_REQUIRED" })} />
                  Needs Rework
                </label>
              </div>
            </Field>

            {scopeForm.decision === "VERIFIED" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Report PDF Reference"><Input value={scopeForm.reportPdfName} onChange={(e) => setScopeForm({ ...scopeForm, reportPdfName: e.target.value })} /></Field>
                  <Field label="Confirmation Method">
                    <Select value={scopeForm.clientConfirmMethod} onChange={(e) => setScopeForm({ ...scopeForm, clientConfirmMethod: e.target.value })}>
                      <option value="Email">Email</option>
                      <option value="Phone">Phone</option>
                      <option value="WhatsApp">WhatsApp</option>
                      <option value="Signed Report">Signed Report</option>
                    </Select>
                  </Field>
                </div>
                <Field label="Confirmed Scope / Selected Option" required>
                  <Textarea rows={2} required value={scopeForm.clientConfirmedScope} onChange={(e) => setScopeForm({ ...scopeForm, clientConfirmedScope: e.target.value })} />
                </Field>
              </>
            )}

            <Field label="Remarks" required={scopeForm.decision === "REWORK_REQUIRED"}>
              <Textarea rows={2} required={scopeForm.decision === "REWORK_REQUIRED"} value={scopeForm.clientConfirmNotes} onChange={(e) => setScopeForm({ ...scopeForm, clientConfirmNotes: e.target.value })} placeholder="Notes for the inspector / project manager" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" type="button" onClick={() => setScopeInsp(null)}>Cancel</Button>
              <Button type="submit" variant={scopeForm.decision === "REWORK_REQUIRED" ? "danger" : "primary"}>{scopeForm.decision === "REWORK_REQUIRED" ? "Mark Needs Rework" : "Verify, Send Report & Move to Estimation"}</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* MANDATORY RETURN / REJECTION REASON MODAL (EST-03 / QUO-02) */}
      <Modal
        open={Boolean(rejectModal)}
        onClose={() => setRejectModal(null)}
        title={`Return ${rejectModal?.label || ""} for Revision`}
      >
        <form
          className="space-y-3"
          onSubmit={async (ev) => {
            ev.preventDefault();
            if (!rejectModal) return;
            if (rejectModal.entity === "estimation_reject") {
              await patch({ entity: "estimation_reject", id: rejectModal.id, stage: rejectModal.stage, rejectionReason: rejectModal.reason }, "Returned to BA for revision");
            } else {
              await patch({ entity: "quotation_status", id: rejectModal.id, approvalStatus: "REJECTED", comments: rejectModal.reason }, "Quotation returned to BA");
            }
            setRejectModal(null);
          }}
        >
          <Field label="Mandatory Return / Rejection Reason" required>
            <Textarea
              rows={3}
              required
              value={rejectModal?.reason || ""}
              onChange={(e) => rejectModal && setRejectModal({ ...rejectModal, reason: e.target.value })}
              placeholder="Specify required cost, scope, or pricing corrections..."
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" type="button" onClick={() => setRejectModal(null)}>Cancel</Button>
            <Button type="submit" variant="danger">Return for Rework</Button>
          </div>
        </form>
      </Modal>

      {/* LINK ENQUIRY TO CLIENT MODAL */}
      <Modal open={Boolean(linkClientEnq)} onClose={() => setLinkClientEnq(null)} title={`Link ${linkClientEnq?.inquiryNo || ""} to Client`}>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!linkClientEnq || !linkClientId) return;
            await patch({ entity: "enquiry_link_client", id: linkClientEnq.id, clientId: linkClientId }, `Linked ${linkClientEnq.inquiryNo} to client`);
            setLinkClientEnq(null);
          }}
        >
          <Field label="Select Client" required>
            <Select required value={linkClientId} onChange={(e) => setLinkClientId(e.target.value)}>
              <option value="">Choose client...</option>
              {(data.clients || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setLinkClientEnq(null)}>Cancel</Button>
            <Button type="submit">Link Client</Button>
          </div>
        </form>
      </Modal>

      {/* UPLOAD / UPDATE PO MODAL */}
      <Modal open={Boolean(poModalQuote)} onClose={() => setPoModalQuote(null)} title={`Upload PO — ${poModalQuote?.quoteNo || ""}`}>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!poModalQuote) return;
            await patch({ entity: "quotation_po", id: poModalQuote.id, ...poForm }, `PO saved on ${poModalQuote.quoteNo}`);
            setPoModalQuote(null);
          }}
        >
          <Field label="PO Number" required><Input required value={poForm.clientPoNumber} onChange={(e) => setPoForm({ ...poForm, clientPoNumber: e.target.value })} placeholder="e.g. PO-2026-0042" /></Field>
          <Field label="PO Date"><Input type="date" value={poForm.clientPoDate} onChange={(e) => setPoForm({ ...poForm, clientPoDate: e.target.value })} /></Field>
          <Field label="PO Document (PDF / JPG / PNG)">
            <Input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => { const n = e.target.files?.[0]?.name || ""; if (n) setPoForm({ ...poForm, clientPoUrl: n }); }} />
            {poForm.clientPoUrl && <div className="mt-1 text-[11px] text-slate-500">Selected: {poForm.clientPoUrl}</div>}
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPoModalQuote(null)}>Cancel</Button>
            <Button type="submit">Save PO</Button>
          </div>
        </form>
      </Modal>

      {/* SEND QUOTATION BY EMAIL MODAL */}
      <Modal open={Boolean(emailModalQuote)} onClose={() => setEmailModalQuote(null)} title={`Send Quotation — ${emailModalQuote?.quoteNo || ""}`}>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!emailModalQuote) return;
            await patch({ entity: "quotation_send", id: emailModalQuote.id, ...emailForm }, `${emailModalQuote.quoteNo} marked Sent`);
            setEmailModalQuote(null);
          }}
        >
          <Field label="To (Client Email)" required><Input type="email" required value={emailForm.to} onChange={(e) => setEmailForm({ ...emailForm, to: e.target.value })} placeholder="client@company.com" /></Field>
          <Field label="CC"><Input value={emailForm.cc} onChange={(e) => setEmailForm({ ...emailForm, cc: e.target.value })} placeholder="team@starfabtech.com" /></Field>
          <Field label="Subject" required><Input required value={emailForm.subject} onChange={(e) => setEmailForm({ ...emailForm, subject: e.target.value })} /></Field>
          <Field label="Message"><Textarea rows={3} value={emailForm.message} onChange={(e) => setEmailForm({ ...emailForm, message: e.target.value })} /></Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEmailModalQuote(null)}>Cancel</Button>
            <Button type="submit"><Send className="h-3.5 w-3.5" /> Send Email</Button>
          </div>
        </form>
      </Modal>

      {/* ADD / UPLOAD SITE INSPECTION REPORT FORM MODAL */}
      <Modal
        open={Boolean(addReportInsp)}
        onClose={() => setAddReportInsp(null)}
        title={`Site Inspection Report — ${addReportInsp?.enquiry?.inquiryNo || ""}`}
        maxWidth="max-w-3xl"
      >
        {addReportInsp && (
          <form
            className="space-y-4 text-xs"
            onSubmit={async (e) => {
              e.preventDefault();
              const combinedAttachments = [addReportForm.sitePhotos, addReportForm.layoutDrawings]
                .filter(Boolean)
                .join(", ");
              const res = await patch(
                {
                  entity: "inspection_update",
                  id: addReportInsp.id,
                  actualDate: addReportForm.actualDate,
                  status: addReportForm.status,
                  findings: addReportForm.findings,
                  measurements: addReportForm.measurements,
                  siteConditions: addReportForm.siteConditions,
                  requirements: addReportForm.requirements,
                  voiceNotesTranscript: addReportForm.voiceNotesTranscript,
                  attachmentNames: combinedAttachments || undefined,
                  reportPdfName: addReportForm.reportPdfName || undefined,
                },
                addReportForm.status === "VERIFIED" ? "Inspection report saved & moved to Estimation" : "Inspection report saved",
              );
              const enqId = addReportInsp.enquiryId;
              setAddReportInsp(null);
              if (addReportForm.status === "VERIFIED" && res?.ok) {
                continueToEstimation(enqId, res.estimation);
              }
            }}
          >
            <div className="grid grid-cols-3 gap-3 rounded-lg border border-sky-200 bg-sky-50/70 p-3">
              <div><div className="text-[10px] uppercase text-slate-500">Inspection</div><div className="font-mono font-bold text-brand-700">{addReportInsp.enquiry?.inquiryNo}</div></div>
              <div><div className="text-[10px] uppercase text-slate-500">Company</div><div className="font-semibold text-slate-900">{addReportInsp.enquiry?.companyName}</div></div>
              <div><div className="text-[10px] uppercase text-slate-500">Inspector</div><div className="font-semibold text-slate-900">{addReportInsp.inspectorName}</div></div>
            </div>

            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Visit Details</div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Actual Inspection Date" required><Input type="date" required value={addReportForm.actualDate} onChange={(e) => setAddReportForm({ ...addReportForm, actualDate: e.target.value })} /></Field>
                <Field label="Status">
                  <Select value={addReportForm.status} onChange={(e) => setAddReportForm({ ...addReportForm, status: e.target.value })}>
                    <option value="AUTO">(Auto from uploads)</option>
                    <option value="SCHEDULED">Scheduled</option>
                    <option value="IN_PROGRESS">In Progress</option>
                    <option value="REPORT_CREATED">Report Created</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="VERIFIED">Verified - Ready for Estimation</option>
                    <option value="REWORK_REQUIRED">Rework Required</option>
                    <option value="CANCELLED">Cancelled</option>
                  </Select>
                </Field>
              </div>
            </div>

            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Findings</div>
              <Field label="Final Scope of Work" required><Textarea rows={3} required value={addReportForm.findings} onChange={(e) => setAddReportForm({ ...addReportForm, findings: e.target.value })} placeholder="Describe final confirmed site scope..." /></Field>
              <Field label="Measurements"><Textarea rows={2} value={addReportForm.measurements} onChange={(e) => setAddReportForm({ ...addReportForm, measurements: e.target.value })} placeholder="e.g. tank dia 1.5m x 2.0m, roof slab 4 x 6m, etc." /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Site Conditions"><Textarea rows={2} value={addReportForm.siteConditions} onChange={(e) => setAddReportForm({ ...addReportForm, siteConditions: e.target.value })} placeholder="Access, parking, power, water, noise constraints" /></Field>
                <Field label="Requirements"><Textarea rows={2} value={addReportForm.requirements} onChange={(e) => setAddReportForm({ ...addReportForm, requirements: e.target.value })} placeholder="Permits, scaffolding, crane, special tools, PPE" /></Field>
              </div>
              <Field label="Voice Note Transcript (English)"><Textarea rows={2} value={addReportForm.voiceNotesTranscript} onChange={(e) => setAddReportForm({ ...addReportForm, voiceNotesTranscript: e.target.value })} /></Field>
            </div>

            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Photos & Documents</div>
              <Field label="Site Photos (JPG / PNG / GIF — Multiple files allowed)">
                <Input type="file" multiple accept=".jpg,.jpeg,.png,.gif" onChange={(e) => { const n = Array.from(e.target.files || []).map((f) => f.name).join(", "); if (n) setAddReportForm({ ...addReportForm, sitePhotos: n }); }} />
                {addReportForm.sitePhotos && <div className="mt-1 text-[11px] text-slate-500">Photos: {addReportForm.sitePhotos}</div>}
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Inspection Report File (PDF / DOC / DOCX)">
                  <Input type="file" accept=".pdf,.doc,.docx" onChange={(e) => { const n = e.target.files?.[0]?.name || ""; if (n) setAddReportForm({ ...addReportForm, reportPdfName: n }); }} />
                  {addReportForm.reportPdfName && <div className="mt-1 text-[11px] text-emerald-700">Report: {addReportForm.reportPdfName}</div>}
                </Field>
                <Field label="Layout Drawings (DWG / PDF / JPG / PNG)">
                  <Input type="file" multiple accept=".dwg,.pdf,.jpg,.jpeg,.png" onChange={(e) => { const n = Array.from(e.target.files || []).map((f) => f.name).join(", "); if (n) setAddReportForm({ ...addReportForm, layoutDrawings: n }); }} />
                  {addReportForm.layoutDrawings && <div className="mt-1 text-[11px] text-slate-500">Drawings: {addReportForm.layoutDrawings}</div>}
                </Field>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" type="button" onClick={() => setAddReportInsp(null)}>Cancel</Button>
              <Button type="submit">Save Inspection Report</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* INSPECTION REPORT DOCUMENT GENERATOR MODAL */}
      <Modal
        open={Boolean(reportDocInsp)}
        onClose={() => setReportDocInsp(null)}
        title={`Site Inspection Report — ${reportDocInsp?.enquiry?.inquiryNo || ""}`}
        maxWidth="max-w-3xl"
      >
        {reportDocInsp && (
          <div className="space-y-4 max-h-[80vh] overflow-y-auto pr-1 text-xs">
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex justify-between border-b-2 border-slate-800 pb-3">
                <div>
                  <div className="text-base font-extrabold text-slate-900">SITE INSPECTION REPORT</div>
                  <div className="text-slate-500">Enquiry: {reportDocInsp.enquiry?.inquiryNo} · {reportDocInsp.enquiry?.companyName}</div>
                </div>
                <div className="text-right text-slate-600">
                  <div>Inspector: <strong>{reportDocInsp.inspectorName}</strong></div>
                  <div>Date: {formatDate(reportDocInsp.actualDate || reportDocInsp.scheduledAt)}</div>
                </div>
              </div>
              <div><div className="font-semibold text-slate-700">Original Scope</div><p className="text-slate-600 mt-0.5">{reportDocInsp.enquiry?.scopeOfWorks || "—"}</p></div>
              <div><div className="font-semibold text-slate-700">Inspection Findings / Final Scope</div><p className="text-slate-800 mt-0.5">{reportDocInsp.findings || "—"}</p></div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                <div><div className="font-semibold text-slate-700">Measurements</div><p className="text-slate-600">{reportDocInsp.measurements || "—"}</p></div>
                <div><div className="font-semibold text-slate-700">Site Conditions</div><p className="text-slate-600">{reportDocInsp.siteConditions || "—"}</p></div>
                <div><div className="font-semibold text-slate-700">Requirements</div><p className="text-slate-600">{reportDocInsp.requirements || "—"}</p></div>
              </div>
              {reportDocInsp.voiceNotesTranscript && (
                <div className="pt-2 border-t border-slate-100"><div className="font-semibold text-slate-700">Translated Voice Remarks</div><p className="text-slate-600 italic">{reportDocInsp.voiceNotesTranscript}</p></div>
              )}
              {reportDocInsp.attachmentNames && (
                <div className="pt-2 border-t border-slate-100"><div className="font-semibold text-slate-700">Site Photos & Attachments</div><p className="text-slate-600">{reportDocInsp.attachmentNames}</p></div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" type="button" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" /> Print / Save PDF</Button>
              {canEdit && (
                <Button
                  type="button"
                  onClick={async () => {
                    await patch({ entity: "inspection_report_send", id: reportDocInsp.id, reportPdfName: `${reportDocInsp.enquiry?.inquiryNo || "inspection"}-report.pdf` }, "Report generated & submitted to client");
                    setReportDocInsp(null);
                  }}
                >
                  <Send className="h-3.5 w-3.5" /> Submit as Report
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* RENUMBER ESTIMATION MODAL */}
      <Modal open={Boolean(renumberEst)} onClose={() => setRenumberEst(null)} title="Change Estimation Number">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!renumberEst) return;
            await patch({ entity: "estimation_renumber", id: renumberEst.id, estNo: renumberEst.estNo }, "Estimation number updated");
            setRenumberEst(null);
          }}
        >
          <Field label="Estimation Number" required>
            <Input required value={renumberEst?.estNo || ""} onChange={(e) => renumberEst && setRenumberEst({ ...renumberEst, estNo: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setRenumberEst(null)}>Cancel</Button>
            <Button type="submit">Save Number</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.isArchive ? "Archive Record?" : "Delete Record?"}
        description={confirm ? `Are you sure you want to ${confirm.isArchive ? "archive" : "permanently delete"} "${confirm.label}"? This action is logged in the company audit trail.` : ""}
        confirmLabel={confirm?.isArchive ? "Archive" : "Delete"}
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
