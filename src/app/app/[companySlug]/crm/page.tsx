"use client";

import { sellingRates } from "@/lib/quotePricing";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRightCircle, Check, CheckCircle2, Clock, Download, ExternalLink, Eye, FileSpreadsheet, FileText, Hash, Image as ImageIcon, Languages, Link2, Lock, Mail, MapPin, MessageSquare, Mic, Pencil, Phone, Plus, Printer, RefreshCcw, RefreshCw, Send, Settings, Square, Trash2, Upload, User, X, XCircle } from "lucide-react";
import { DocumentButtons } from "@/components/app/DocumentButtons";
import { EmailDialog } from "@/components/app/EmailDialog";
import { useHashView } from "@/lib/useHashView";
import { canApproveQuotation } from "@/lib/permissions";
import { hasOpenClarification, leadStep, missingForInspection } from "@/lib/enquiryReady";
import type { NameListJob } from "@/lib/nameLists";
import { useJobCodes } from "@/lib/useJobCodes";
import { ApiError, useTenantApi } from "@/lib/useTenantApi";
import { usePermissions } from "@/components/app/PermissionsContext";
import { AlertBanner, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, KpiTile, Modal, PageHeader, PageRecordsSkeleton, Select, Tabs, Textarea } from "@/components/ui/primitives";
import { amountToWords } from "@/lib/amountToWords";
import { downloadCsv, formatDate, formatMoney as money } from "@/lib/utils";
import { estimationTitle, followTitle, inspectionScope, latestScope, quotationScope, readScope, shortTitle, withoutScope } from "@/lib/jobScope";
import { FormDraft } from "@/components/app/FormDraft";
import { JobCode } from "@/components/app/JobCode";
import { withoutSecrets } from "@/lib/drafts";
import { LeadToEnquiry } from "@/components/app/LeadToEnquiry";
import type { LeadFile } from "@/lib/leadFiles";
import { ReasonDialog } from "@/components/app/ReasonDialog";
import { VisitDate } from "@/components/app/VisitDate";
import { dateWaitsFor } from "@/lib/visitDate";
import { EnquiryDetails } from "@/components/app/EnquiryDetails";
import { DecimalsBox, QtyInput, useDecimalQty } from "@/components/app/QtyInput";
import { borFormLine, borStep, durationOf, emptyBorLine, writeDuration } from "@/lib/borState";
import { hasClientPo, isOverallQuote, isPoReceived, isSupplierCopy, jobKey } from "@/lib/clientPo";

type TabId = "leads" | "enquiries" | "inspections" | "report_creation" | "bor" | "estimations" | "quotations" | "purchase_orders" | "activities";

const tabLabels: Record<TabId, string> = {
  leads: "Lead",
  enquiries: "Enquiry",
  inspections: "Inspection",
  report_creation: "Report",
  bor: "BOR",
  estimations: "Estimation",
  quotations: "Quotation",
  purchase_orders: "Purchase Order",
  activities: "Follow-up",
};

const FOLLOW_UP_TYPES = [
  { stage: "LEAD", label: "Lead to enquiry", record: "Lead" },
  { stage: "ENQUIRY", label: "Enquiry to site inspection", record: "Enquiry" },
  { stage: "QUOTATION", label: "Quotation to PO", record: "Quotation" },
];

const followUpLabel = (stage?: string | null) =>
  FOLLOW_UP_TYPES.find((t) => t.stage === stage)?.label ?? `Earlier type: ${(stage || "ENQUIRY").replace(/_/g, " ").toLowerCase()}`;

const VOICE_LANGUAGES = [
  { code: "en", speechLocale: "en-US", label: "English" },
  { code: "ta", speechLocale: "ta-IN", label: "Tamil (தமிழ்)" },
  { code: "ml", speechLocale: "ml-IN", label: "Malayalam (മലയാളം)" },
  { code: "te", speechLocale: "te-IN", label: "Telugu (తెలుగు)" },
  { code: "hi", speechLocale: "hi-IN", label: "Hindi (हिन्दी)" },
  { code: "ar", speechLocale: "ar-AE", label: "Arabic (العربية)" },
  { code: "ur", speechLocale: "ur-PK", label: "Urdu (اردو)" },
];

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

/** The original name inside a stored file's address. Older records hold only a file name. */
function storedFileName(url: string): string {
  if (!url.startsWith("/api/v1/files")) return url;
  const key = new URLSearchParams(url.split("?")[1]).get("key") || "";
  return key.split("/").pop()?.replace(/^\d+-[0-9a-f]{24}-/, "") || "View file";
}

export default function CrmPage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const router = useRouter();
  const { apiFetch: sendRequest } = useTenantApi(companySlug);
  const { codes: jobCodes } = useJobCodes(companySlug);
  const [noteRequest, setNoteRequest] = useState<{ title: string; message: string; action: string; text: string; resolve: (note: string | null) => void } | null>(null);

  const askForNote = useCallback(async (title: string, message: string, action: string) => {
    const note = await new Promise<string | null>((resolve) => setNoteRequest({ title, message, action, text: "", resolve }));
    setNoteRequest(null);
    return note;
  }, []);

  /** When a step waits for a client follow-up, asks for the closing note, closes the follow-up and tries the step again. */
  const apiFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      try {
        return await sendRequest(url, init);
      } catch (e) {
        const followUp = e instanceof ApiError ? e.data.followUp : null;
        if (!followUp) throw e;
        const remarks = await askForNote(`Client follow-up on ${followUp.label}`, (e as ApiError).message, "Close follow-up and continue");
        if (!remarks) throw e;
        await sendRequest("/api/v1/crm", { method: "PATCH", body: JSON.stringify({ entity: "followup_close", id: followUp.recordId, stage: followUp.stage, remarks }) });
        return sendRequest(url, init);
      }
    },
    [sendRequest, askForNote],
  );
  const { can, canSeeCrmPanel, allowedPanels, canApproveStage, needsReason, showPrices, role, userId } = usePermissions();
  // An amount that this person may not see is a dash, not a misleading zero.
  const formatMoney: typeof money = (value, currency) => (showPrices ? money(value, currency) : "—");
  const [tab, setTab] = useState<TabId>("leads");
  useEffect(() => {
    if (allowedPanels.length > 0 && !allowedPanels.includes(tab as any)) {
      setTab(allowedPanels[0] as TabId);
    }
  }, [allowedPanels, tab]);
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
  const [viewActivityId, setViewActivityId] = useState<string | null>(null);
  const [linkClientEnq, setLinkClientEnq] = useState<any>(null);
  const [linkClientId, setLinkClientId] = useState("");
  const [poModalQuote, setPoModalQuote] = useState<any>(null);
  const [poForm, setPoForm] = useState({ clientPoNumber: "", clientPoDate: "", clientPoUrl: "", poRemarks: "" });
  const [poReviseQuote, setPoReviseQuote] = useState<any>(null);
  const [poReviseRemarks, setPoReviseRemarks] = useState("");
  const [leadTransferModal, setLeadTransferModal] = useState<{ lead: any; direct: boolean } | null>(null);
  const [dailyLogActivity, setDailyLogActivity] = useState<any>(null);
  const [dailyLogForm, setDailyLogForm] = useState({ logDate: new Date().toISOString().slice(0, 10), remarks: "", nextFollowUpDate: "" });
  const [followUpFilter, setFollowUpFilter] = useState<{ stage: string; person: string; view: "all" | "today" | "overdue" }>({ stage: "ALL", person: "ALL", view: "all" });
  const [quoteAgingFilter, setQuoteAgingFilter] = useState<number>(0);
  const [inspFilter, setInspFilter] = useState<"all" | "today" | "pending">("all");
  const [emailModalQuote, setEmailModalQuote] = useState<any>(null);
  const [offSent, setOffSent] = useState<any>(null);
  const [inspectorModal, setInspectorModal] = useState(false);
  const [inspectorForm, setInspectorForm] = useState({ fullName: "", designation: "Inspector", phone: "", email: "" });
  const [vendorModal, setVendorModal] = useState<{ slotIdx: number | null; estId?: string } | null>(null);
  const [vendorForm, setVendorForm] = useState({ name: "", vendorType: "SUPPLIER", phone: "", email: "", trade: "", trnNumber: "", address: "" });
  const [quoteTemplatesOpen, setQuoteTemplatesOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<any>(null);
  const [previewQuoteFormat, setPreviewQuoteFormat] = useState<"OVERVIEW" | "FULL_QUOTE" | "DETAILED_QUOTE" | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ name: string; source: string; url?: string; mime?: string; details?: string } | null>(null);
  const [fileObjectUrls, setFileObjectUrls] = useState<Record<string, { url: string; mime: string }>>({});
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
    voiceNoteUrl: "",
    voiceNoteLang: "en",
    voiceTranscriptNative: "",
    voiceTranscriptEn: "",
    sitePhotos: "",
    reportPdfName: "",
    layoutDrawings: "",
  });
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [translatingVoice, setTranslatingVoice] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const speechRecRef = useRef<any>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const [borModal, setBorModal] = useState<any>(null);
  const decimalQty = useDecimalQty();
  const [viewBorId, setViewBorId] = useState<string | null>(null);
  const [preEstQuotes, setPreEstQuotes] = useState<Record<string, any[]>>({});
  const [preEstRemarks, setPreEstRemarks] = useState<Record<string, string>>({});
  const [preEstId, setPreEstId] = useState<string | null>(null);
  const [estVendorTab, setEstVendorTab] = useState<"BEST" | "NEW" | "OLD" | "ALL">("BEST");
  const [estMenuId, setEstMenuId] = useState<string | null>(null);

  useEffect(() => {
    if (!estMenuId) return;
    const onDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest("[data-est-menu]")) return;
      setEstMenuId(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setEstMenuId(null);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [estMenuId]);
  const [verifyEstPreview, setVerifyEstPreview] = useState<any>(null);
  const [estSelectedQuotes, setEstSelectedQuotes] = useState<Record<number, { vendorName: string; source: string; unitRate: number; predictedTotal: number }>>({});
  const [smartPaste, setSmartPaste] = useState<{ vendorIdx: number; text: string } | null>(null);
  const [supplierQuoteModal, setSupplierQuoteModal] = useState<{ estId: string; slotIdx: number | null; draft: any; pasteText: string } | null>(null);
  const [rfqLinks, setRfqLinks] = useState<any[]>([]);
  const [rfqShareOpen, setRfqShareOpen] = useState(false);
  const [rfqDraft, setRfqDraft] = useState<{ vendorId: string; supplierName: string; expiryHours: number }>({ vendorId: "", supplierName: "", expiryHours: 48 });

  useEffect(() => {
    if (!preEstId) {
      setRfqLinks([]);
      setRfqShareOpen(false);
      return;
    }
    apiFetch(`/api/v1/rfq-links?estimationId=${encodeURIComponent(preEstId)}`)
      .then((rows) => setRfqLinks(Array.isArray(rows) ? rows : []))
      .catch(() => setRfqLinks([]));
  }, [preEstId]);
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
  const [reasonRequest, setReasonRequest] = useState<{ text: string; resolve: (reason: string | null) => void } | null>(null);
  const [rejectModal, setRejectModal] = useState<{ entity: "estimation_reject" | "quotation_status" | "po_verify"; id: string; stage?: string; label: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [cacheHydrated, setCacheHydrated] = useState(false);
  const [cachedReportInspId, setCachedReportInspId] = useState<string | null>(null);
  const crmCacheKey = companySlug && userId ? `ruhvion:crm-cache:${companySlug}:${userId}` : "";

  useEffect(() => {
    if (!crmCacheKey) return;
    try {
      const raw = localStorage.getItem(crmCacheKey);
      if (raw) {
        const c = JSON.parse(raw);
        if (c.tab) setTab(c.tab === "pre_est" ? "estimations" : c.tab);
        if (c.leadView) setLeadView(c.leadView);
        if (typeof c.search === "string") setSearch(c.search);
        if (c.modal !== undefined) setModal(c.modal);
        if (c.editingId !== undefined) setEditingId(c.editingId);
        if (c.form && typeof c.form === "object") setForm(c.form);
        if (c.addReportForm && typeof c.addReportForm === "object") setAddReportForm((prev) => ({ ...prev, ...c.addReportForm }));
        if (c.addReportInspId) setCachedReportInspId(c.addReportInspId);
        if (c.borModal !== undefined) setBorModal(c.borModal);
      }
    } catch {
      // ignore corrupted cache
    } finally {
      setCacheHydrated(true);
    }
  }, [crmCacheKey]);

  // Runs after the cached tab is restored, so a link to a record wins over it.
  useHashView((view, id) => {
    if (view === "follow-ups") return setTab("activities");
    if (view === "inspections") return setTab("inspections");
    if (!id) return;
    if (view === "inspection") { setTab("inspections"); setViewInspectionId(id); }
    if (view === "estimation") { setTab("estimations"); setViewEstimationId(id); }
    if (view === "quotation") { setTab("quotations"); setViewQuotationId(id); }
    if (view === "client-po") { setTab("purchase_orders"); setViewQuotationId(null); }
    if (view === "enquiry") { setTab("enquiries"); openPortfolio(id); }
  });

  useEffect(() => {
    if (!cacheHydrated || !crmCacheKey) return;
    try {
      localStorage.setItem(
        crmCacheKey,
        JSON.stringify({
          tab,
          leadView,
          search,
          modal,
          editingId,
          form: withoutSecrets(form),
          addReportForm,
          addReportInspId: addReportInsp?.id || null,
          borModal,
        }),
      );
    } catch {
      // ignore storage quota errors
    }
  }, [cacheHydrated, crmCacheKey, tab, leadView, search, modal, editingId, form, addReportForm, addReportInsp, borModal]);

  useEffect(() => {
    if (cachedReportInspId && !addReportInsp && data?.inspections) {
      const found = data.inspections.find((x: any) => x.id === cachedReportInspId);
      if (found) setAddReportInsp(found);
      setCachedReportInspId(null);
    }
  }, [cachedReportInspId, addReportInsp, data]);

  useEffect(() => {
    const tabOrder: TabId[] = ["leads", "enquiries", "inspections", "report_creation", "bor", "estimations", "quotations", "activities"];
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (isTyping || modal || borModal || vendorModal || supplierQuoteModal || preEstId || addReportInsp || viewInspectionId || viewLeadId || viewEstimationId || viewQuotationId || previewDoc) {
        return;
      }
      if ((e.altKey || !e.ctrlKey && !e.metaKey) && e.key >= "1" && e.key <= "9") {
        const idx = Number(e.key) - 1;
        if (tabOrder[idx]) {
          e.preventDefault();
          setTab(tabOrder[idx]);
        }
        return;
      }
      if (e.altKey && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
        e.preventDefault();
        const cur = tabOrder.indexOf(tab);
        const nextIdx = e.key === "ArrowRight" ? (cur + 1) % tabOrder.length : (cur - 1 + tabOrder.length) % tabOrder.length;
        setTab(tabOrder[nextIdx]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tab, modal, borModal, addReportInsp, viewInspectionId, viewLeadId, viewEstimationId, viewQuotationId, previewDoc]);

  function clearAllCache() {
    if (crmCacheKey) {
      try {
        localStorage.removeItem(crmCacheKey);
      } catch {}
    }
    setSearch("");
    setModal(null);
    setEditingId(null);
    setForm({});
    setAddReportInsp(null);
    setCachedReportInspId(null);
    setAddReportForm({
      actualDate: "",
      status: "AUTO",
      findings: "",
      measurements: "",
      siteConditions: "",
      requirements: "",
      voiceNotesTranscript: "",
      voiceNoteUrl: "",
      voiceNoteLang: "en",
      voiceTranscriptNative: "",
      voiceTranscriptEn: "",
      sitePhotos: "",
      reportPdfName: "",
      layoutDrawings: "",
    });
    setBorModal(null);
    setFeedback({ type: "success", text: "Cleared all cached panel & form state." });
  }

  const canCreate = can("crm", "create");
  const canEdit = can("crm", "edit");
  const canApprove = can("crm", "approve");
  const canVerifyPo = canApprove && canApproveQuotation(role);
  const canApproveManager = canApproveStage("MANAGER");
  const canApproveFinal = canApproveStage("GENERAL_MANAGER");
  // The final approval waits for the Manager's, unless this person may give both or the price is below the floor.
  const canVerifyEstimation = (e: any) =>
    canApproveFinal &&
    e.status !== "APPROVED" &&
    (canApproveManager || e.status === "MANAGER_APPROVED" || (Number(e.proposedQuoteValue) > 0 && Number(e.proposedQuoteValue) < Number(e.commercialFloor)));
  const canStartWorkOrder = can("projects", "create");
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
    return withoutScope(text)
      .replace(/\n?<!--EST_SHEETS:[\s\S]*?-->/g, "")
      .replace(/\n?<!--EST_SELECTIONS:[\s\S]*?-->/g, "")
      .trim();
  }

  function parseEstSelections(row: Record<string, any>) {
    const m = String(row?.notes || "").match(/<!--EST_SELECTIONS:([\s\S]*?)-->/);
    if (!m) return {};
    try {
      const parsed = JSON.parse(m[1]);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function computeSheetTotals(sheet: any) {
    const lines = Array.isArray(sheet?.lines) ? sheet.lines : [];
    const costTotal = lines.reduce((acc: number, l: any) => {
      const qty = Number(l.qty) || 0;
      const dur = l.duration && !Number.isNaN(Number(l.duration)) && Number(l.duration) > 0 ? Number(l.duration) : 1;
      return acc + Math.round(qty * dur * (Number(l.unitCost) || 0) * 100) / 100;
    }, 0);
    const profitAmt = sheet?.profitMode === "VAL"
      ? Math.round((Number(sheet?.profitPct ?? 0) || 0) * 100) / 100
      : Math.round(((costTotal * (Number(sheet?.profitPct ?? 35) || 0)) / 100) * 100) / 100;
    const taxAmt = sheet?.taxMode === "VAL"
      ? Math.round((Number(sheet?.taxPct ?? 0) || 0) * 100) / 100
      : Math.round(((profitAmt * (Number(sheet?.taxPct ?? 9) || 0)) / 100) * 100) / 100;
    const commissionAmt = sheet?.commissionMode === "VAL"
      ? Math.round((Number(sheet?.commissionPct ?? 0) || 0) * 100) / 100
      : Math.round(((costTotal * (Number(sheet?.commissionPct ?? 0) || 0)) / 100) * 100) / 100;
    const grandTotal = Math.round((costTotal + profitAmt + taxAmt + commissionAmt) * 100) / 100;
    const manualQuote = sheet?.quoteValue !== "" && sheet?.quoteValue !== undefined && sheet?.quoteValue !== null ? Number(sheet.quoteValue) : NaN;
    const quoteValue = !Number.isNaN(manualQuote) && manualQuote > 0 ? manualQuote : grandTotal;
    return { costTotal, profitAmt, taxAmt, commissionAmt, grandTotal, quoteValue };
  }

  /** What a supplier's quote holds besides its prices. */
  function vqDetails(vq: any) {
    let notes: any = {};
    try { notes = JSON.parse(vq?.notes || "{}") || {}; } catch {}
    return { pocName: notes.pocName || "", pocPhone: vq?.vendorPhone || "", pocEmail: vq?.vendorEmail || "", passedItems: notes.passedItems || {}, remarks: notes.remarks || "", validUntil: notes.validUntil || "" };
  }

  function parseVendorQuoteText(rawText: string, borLines: any[]): Record<number, string> {
    const matched: Record<number, string> = {};
    const textLines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

    borLines.forEach((ln: any, idx: number) => {
      const itemName = normalize(String(ln.itemName || ln.description || ""));
      if (!itemName) return;
      const tokens = itemName.split(" ").filter((t) => t.length >= 2);
      for (const line of textLines) {
        const normLine = normalize(line);
        const isMatch =
          normLine.includes(itemName) ||
          (tokens.length > 0 && tokens.every((t) => normLine.includes(t))) ||
          (tokens.length > 1 && tokens.filter((t) => normLine.includes(t)).length >= Math.ceil(tokens.length / 2));
        if (!isMatch) continue;
        // Extract the last numeric value on the line (handles CSV, tab, dash, currency prefixes)
        const nums = line.match(/\d+(?:[.,]\d+)?/g);
        if (nums && nums.length > 0) {
          const lastNum = Number(nums[nums.length - 1].replace(/,/g, ""));
          if (!Number.isNaN(lastNum) && lastNum > 0) {
            matched[idx] = String(lastNum);
            break;
          }
        }
      }
    });
    return matched;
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
              profitMode: m.profitMode || "PCT",
              taxPct: m.taxPct ?? Number(row.provisionRatePct ?? 9),
              taxMode: m.taxMode || "PCT",
              commissionPct: m.commissionPct ?? Number(row.commissionPct ?? 0),
              commissionMode: m.commissionMode || "PCT",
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

  function getQuoteTemplate(formatType: string) {
    const normalized = formatType === "CONCISE" ? "OVERVIEW" : formatType === "DETAILED" ? "DETAILED_QUOTE" : formatType;
    return (data?.quoteTemplates || []).find((t: any) => t.formatType === normalized) || null;
  }

  function applyQuoteTemplateToForm(formatType: string, base: Record<string, any>) {
    const tpl = getQuoteTemplate(formatType);
    if (!tpl) return { ...base, formatType };
    return {
      ...base,
      formatType,
      scopeIncludes: tpl.scopeIncludes || base.scopeIncludes || "",
      scopeExcludes: tpl.scopeExcludes || base.scopeExcludes || "",
      paymentTerms: tpl.paymentTerms || base.paymentTerms || "",
      deliveryAssumptions: tpl.deliveryAssumptions || base.deliveryAssumptions || "",
      termsConditions: tpl.termsConditions || base.termsConditions || "",
    };
  }

  /** The scope a job has now, before its BOR: from the site inspection, else from the enquiry. */
  function enquiryScope(enq: any): string {
    const inspection = (data?.inspections || []).filter((i: any) => i.enquiryId === enq?.id && i.status !== "CANCELLED").sort((a: any, b: any) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    return latestScope(inspectionScope(inspection), enq?.scopeOfWorks);
  }

  /** What a new quotation starts with: the job's scope and title from its estimation. */
  function quotationStart(est: any): Record<string, any> {
    const row = (data?.estimations || []).find((x: any) => x.id === est?.id) || est;
    if (!row) return {};
    const enq = (data?.enquiries || []).find((e: any) => e.id === row.enquiryId);
    const scope = latestScope(row.scopeOfWorks, enquiryScope(enq));
    const title = estimationTitle(row.scopeSummary) || enq?.projectTitle || shortTitle(scope);
    const tpl = getQuoteTemplate("OVERVIEW");
    return { subject: title, projectName: title, scopeIncludes: quotationScope(scope, tpl?.scopeIncludes, Boolean(tpl?.ownScopeText)) };
  }

  /** The report starts with the scope of the enquiry until the inspector writes the final one. */
  const reportScope = (insp: any): string => latestScope(inspectionScope(insp), enquiryOf(insp)?.scopeOfWorks);

  async function uploadFilesToServer(files: FileList | null) {
    if (!files || files.length === 0) return { names: "", docs: [] as any[] };
    const localNames = registerFiles(files);
    const docs: any[] = [];
    for (const f of Array.from(files)) {
      try {
        const fd = new FormData();
        fd.append("file", f);
        const res = await fetch("/api/v1/files", { method: "POST", body: fd });
        if (res.ok) {
          const j = await res.json();
          docs.push({ name: f.name, url: j.url, mimeType: j.contentType, size: j.size, kind: "UPLOAD" });
        }
      } catch {
        // fallback to local preview url already registered
      }
    }
    return { names: localNames, docs };
  }

  async function uploadPoFile(files: FileList | null, onStored: (url: string) => void) {
    if (!files?.length) return;
    const { docs } = await uploadFilesToServer(files);
    if (docs[0]) onStored(docs[0].url);
    else setFeedback({ type: "error", text: "The PO file could not be uploaded. Try again, or save without it." });
  }

  async function translateVoiceText(text: string, sourceLang: string) {
    if (!text.trim()) return;
    setTranslatingVoice(true);
    try {
      const res = await apiFetch("/api/v1/translate", {
        method: "POST",
        body: JSON.stringify({ text, sourceLang }),
      });
      const en = res.translatedText || text;
      setAddReportForm((prev) => ({
        ...prev,
        voiceTranscriptEn: en,
        voiceNotesTranscript: en,
      }));
    } catch {
      setAddReportForm((prev) => ({ ...prev, voiceTranscriptEn: text, voiceNotesTranscript: text }));
    } finally {
      setTranslatingVoice(false);
    }
  }

  async function toggleVoiceRecording() {
    if (isRecordingVoice) {
      mediaRecorderRef.current?.stop();
      try { speechRecRef.current?.stop(); } catch {}
      setIsRecordingVoice(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      voiceChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(voiceChunksRef.current, { type: rec.mimeType || "audio/webm" });
        const file = new File([blob], `voice-note-${Date.now()}.webm`, { type: blob.type });
        const fd = new FormData();
        fd.append("file", file);
        try {
          const res = await fetch("/api/v1/files", { method: "POST", body: fd });
          if (res.ok) {
            const j = await res.json();
            setAddReportForm((prev) => ({ ...prev, voiceNoteUrl: j.url }));
          }
        } catch {
          const url = URL.createObjectURL(blob);
          setAddReportForm((prev) => ({ ...prev, voiceNoteUrl: url }));
        }
      };
      rec.start();
      mediaRecorderRef.current = rec;
      setIsRecordingVoice(true);

      const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRec) {
        const sr = new SpeechRec();
        const langMeta = VOICE_LANGUAGES.find((l) => l.code === addReportForm.voiceNoteLang) || VOICE_LANGUAGES[0];
        sr.lang = langMeta.speechLocale;
        sr.continuous = true;
        sr.interimResults = false;
        sr.onresult = (event: any) => {
          const transcript = Array.from(event.results)
            .map((r: any) => r[0]?.transcript || "")
            .join(" ")
            .trim();
          if (transcript) {
            setAddReportForm((prev) => ({ ...prev, voiceTranscriptNative: transcript }));
            void translateVoiceText(transcript, addReportForm.voiceNoteLang);
          }
        };
        sr.start();
        speechRecRef.current = sr;
      }
    } catch {
      setFeedback({ type: "error", text: "Microphone access denied or unavailable. You can upload an audio file or type notes directly." });
    }
  }

  function exportEstimationAsImage(est: any) {
    const canvas = document.createElement("canvas");
    const lines: any[] = Array.isArray(est.lines) ? est.lines : [];
    const vqs: any[] = Array.isArray(est.vendorQuotes) ? est.vendorQuotes : [];
    canvas.width = 1000;
    canvas.height = 360 + lines.length * 28 + vqs.length * 28;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, canvas.width, 86);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 24px sans-serif";
    ctx.fillText(`ESTIMATION — ${est.estNo} (v${est.version || 1})`, 32, 42);
    ctx.font = "14px sans-serif";
    ctx.fillStyle = "#94a3b8";
    ctx.fillText(`${est.companyName} | Enquiry: ${est.enquiry?.inquiryNo || "—"} | Status: ${est.status}`, 32, 68);

    let y = 124;
    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 14px sans-serif";
    ctx.fillText("Line Items", 32, y);
    y += 24;
    ctx.font = "13px monospace";
    lines.forEach((l, idx) => {
      ctx.fillStyle = idx % 2 === 0 ? "#f8fafc" : "#ffffff";
      ctx.fillRect(28, y - 16, 944, 24);
      ctx.fillStyle = "#334155";
      ctx.fillText(`${idx + 1}. [${l.head}] ${String(l.description).slice(0, 44)}`, 36, y);
      ctx.fillText(`${l.qty} ${l.unit} x ${Number(l.unitCost || 0).toFixed(2)} = ${Number(l.totalCost || 0).toFixed(2)}`, 620, y);
      y += 28;
    });

    if (vqs.length > 0) {
      y += 16;
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 14px sans-serif";
      ctx.fillText("Vendor Quote Ranking (Low → High)", 32, y);
      y += 24;
      ctx.font = "13px monospace";
      vqs.forEach((v: any) => {
        ctx.fillStyle = v.rank === 1 ? "#047857" : "#334155";
        ctx.fillText(`Rank #${v.rank || "-"}: ${v.vendorName} — ${est.currency || "AED"} ${Number(v.quoteValue || 0).toFixed(2)}`, 36, y);
        y += 26;
      });
    }

    y += 22;
    ctx.fillStyle = "#0d9488";
    ctx.fillRect(28, y - 22, 944, 42);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 16px sans-serif";
    ctx.fillText(`Grand Total: ${est.currency || "AED"} ${Number(est.proposedQuoteValue || est.grandTotal || 0).toFixed(2)}`, 40, y + 4);

    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${est.estNo}-estimation.png`;
      a.click();
    }, "image/png");
  }

  function exportEstimationAsPdf(est: any) {
    const lines: any[] = Array.isArray(est.lines) ? est.lines : [];
    const vqs: any[] = Array.isArray(est.vendorQuotes) ? est.vendorQuotes : [];
    const win = window.open("", "_blank", "width=900,height=700");
    if (!win) return;
    win.document.write(`<html><head><title>${est.estNo}</title><style>body{font-family:sans-serif;padding:28px;color:#0f172a}table{width:100%;border-collapse:collapse;margin-top:14px;font-size:12px}th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left}th{background:#f1f5f9}</style></head><body><h2>Estimation ${est.estNo} (v${est.version || 1})</h2><p><strong>Company:</strong> ${est.companyName} | <strong>Enquiry:</strong> ${est.enquiry?.inquiryNo || "—"} | <strong>Status:</strong> ${est.status}</p><table><thead><tr><th>#</th><th>Head</th><th>Description</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Total</th></tr></thead><tbody>${lines.map((l: any, i: number) => `<tr><td>${i + 1}</td><td>${l.head}</td><td>${l.description}</td><td>${l.qty}</td><td>${l.unit}</td><td>${l.unitCost}</td><td>${l.totalCost}</td></tr>`).join("")}</tbody></table>${vqs.length ? `<h3>Vendor Quotes (Ranked Low → High)</h3><table><thead><tr><th>Rank</th><th>Vendor</th><th>Quote Value</th></tr></thead><tbody>${vqs.map((v: any) => `<tr><td>#${v.rank || "-"}</td><td>${v.vendorName}</td><td>${est.currency || "AED"} ${v.quoteValue}</td></tr>`).join("")}</tbody></table>` : ""}<h3>Total Quote Value: ${est.currency || "AED"} ${est.proposedQuoteValue || est.grandTotal}</h3></body></html>`);
    win.document.close();
    win.print();
  }

  function registerFiles(files: FileList | null): string {
    if (!files || files.length === 0) return "";
    const entries: Record<string, { url: string; mime: string }> = {};
    const names: string[] = [];
    for (const f of Array.from(files)) {
      names.push(f.name);
      entries[f.name] = { url: URL.createObjectURL(f), mime: f.type || "" };
    }
    setFileObjectUrls((prev) => ({ ...prev, ...entries }));
    return names.join(", ");
  }

  async function openDocPreview(rawName: string, source: string, details?: string, explicitUrl?: string) {
    const cleanName = rawName.trim();
    if (!cleanName) return;
    const cached = fileObjectUrls[cleanName];
    const directUrl = /^(https?:\/\/|data:|blob:|\/)/i.test(cleanName) ? cleanName : undefined;
    const resolvedUrl = explicitUrl || cached?.url || directUrl;
    if (resolvedUrl && resolvedUrl.startsWith("/api/v1/files")) {
      setPreviewDoc({ name: cleanName, source, url: undefined, mime: cached?.mime, details });
      try {
        const res = await fetch(resolvedUrl);
        if (res.ok) {
          const blob = await res.blob();
          const blobUrl = URL.createObjectURL(blob);
          setPreviewDoc({ name: cleanName, source, url: blobUrl, mime: blob.type || cached?.mime, details });
          return;
        }
      } catch {
        // fallback to direct URL below
      }
    }
    setPreviewDoc({
      name: cleanName,
      source,
      url: resolvedUrl,
      mime: cached?.mime,
      details,
    });
  }

  function removeAttachedFile(csv: string | undefined, target: string): string {
    if (!csv) return "";
    return csv
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s && s !== target.trim())
      .join(", ");
  }

  function formatQuoteLabel(formatType?: string | null) {
    if (formatType === "FULL_QUOTE") return "2. Full Quote";
    if (formatType === "DETAILED_QUOTE" || formatType === "DETAILED") return "3. Detailed Quote";
    return "1. Overview";
  }

  function openCreate() {
    setEditingId(null);
    const today = new Date().toISOString().slice(0, 10);
    setForm(applyQuoteTemplateToForm("OVERVIEW", {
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
      formatType: "OVERVIEW",
      validityDays: 30,
      registrationDate: today,
      lines: [],
    }));
    setModal(tab === "leads" ? "lead" : tab === "inspections" ? "inspection" : tab === "estimations" ? "estimation" : tab === "quotations" ? "quotation" : tab === "activities" ? "activity" : "enquiry");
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
      ...(kind === "enquiry" ? { projectTitle: row.projectTitle || shortTitle(row.scopeOfWorks) } : {}),
      ...(kind === "estimation"
        ? {
            scopeOfWorks: row.scopeOfWorks || readScope(row.notes) || undefined,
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
    if (kind === "estimation") {
      setEstSelectedQuotes(parseEstSelections(row));
    }
    setModal(kind);
  }

  async function submitForm(entity: string, payload: Record<string, any>) {
    if (busy) return;
    setBusy(true);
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
    } finally {
      setBusy(false);
    }
  }

  /** The details on the screen go along, so a PO that is changed meanwhile is not verified unseen. */
  function poDecision(qt: any, decision: "APPROVE" | "SEND_BACK") {
    return { entity: "po_verify", id: qt.id, decision, clientPoNumber: qt.clientPoNumber || "", clientPoDate: qt.clientPoDate ? String(qt.clientPoDate).slice(0, 10) : "", clientPoUrl: qt.clientPoUrl || "" };
  }

  /** Approvals, which need a written reason from some roles. */
  function isApproval(payload: Record<string, any>) {
    if (payload.entity === "estimation_approve" || payload.entity === "inspection_confirm_scope") return true;
    if (payload.entity === "po_verify") return payload.decision === "APPROVE";
    if (payload.entity === "inspection_update") return ["VERIFIED", "REPORT_VERIFIED"].includes(payload.status);
    if (payload.entity === "quotation_status") return Boolean(payload.approvalStatus);
    return payload.entity === "estimation" && payload.action === "FINALIZE" && data.estimations.find((e: any) => e.id === payload.id)?.status !== "APPROVED";
  }

  async function patch(payload: Record<string, any>, successMsg?: string) {
    if (busy) return null;
    if (needsReason && isApproval(payload) && !payload.comments) {
      const reason = await new Promise<string | null>((resolve) => setReasonRequest({ text: "", resolve }));
      setReasonRequest(null);
      if (!reason) return null;
      payload = { ...payload, comments: reason };
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch("/api/v1/crm", { method: "PATCH", body: JSON.stringify(payload) });
      await load();
      if (successMsg) setFeedback({ type: "success", text: successMsg });
      return res;
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Action failed" });
      return null;
    } finally {
      setBusy(false);
    }
  }

  function findMatchingClients(input: { companyName?: string; email?: string; phone?: string }) {
    const normName = (input.companyName || "").trim().toLowerCase();
    const normEmail = (input.email || "").trim().toLowerCase();
    const normPhone = (input.phone || "").replace(/\D+/g, "");
    if (normName.length < 3 && !normEmail && normPhone.length < 7) return [];
    const results: Array<{ client: any; reasons: string[] }> = [];
    for (const c of data.clients || []) {
      const reasons: string[] = [];
      const cName = (c.name || "").trim().toLowerCase();
      const cEmail = (c.email || "").trim().toLowerCase();
      const cPhone = (c.phone || "").replace(/\D+/g, "");
      if (normName.length >= 3 && cName && (cName === normName || cName.includes(normName) || normName.includes(cName))) {
        reasons.push("Company");
      }
      if (normEmail && cEmail && cEmail === normEmail) {
        reasons.push("Email");
      }
      if (normPhone.length >= 7 && cPhone.length >= 7 && (cPhone.endsWith(normPhone.slice(-7)) || normPhone.endsWith(cPhone.slice(-7)))) {
        reasons.push("Phone");
      }
      if (reasons.length > 0) results.push({ client: c, reasons });
    }
    return results.slice(0, 3);
  }

  async function toggleFollowUp(act: any) {
    if (act.status !== "OPEN") return patch({ entity: "activity_toggle", id: act.id }, "Follow-up reopened");
    const remarks = await askForNote(`Close follow-up: ${act.title}`, "The note is kept in the follow-up history.", "Close follow-up");
    if (!remarks) return null;
    return patch({ entity: "activity_toggle", id: act.id, remarks }, "Follow-up closed");
  }

  async function moveLeadToEnquiry(lead: any, direct: boolean, includeAttachments: boolean, addedFiles: LeadFile[]) {
    if (busy) return false;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "lead_confirm_to_enquiry", leadId: lead.id, direct, includeAttachments, addedFiles }) });
      await load();
      setLeadTransferModal(null);
      setViewLeadId(null);
      setFeedback({ type: "success", text: `${lead.leadNo} is now enquiry ${res.enquiry?.inquiryNo}${res.missingFields ? ` (still missing: ${res.missingFields})` : ""}` });
      if (res.enquiry?.id && canSeeCrmPanel("enquiries")) {
        setTab("enquiries");
        openPortfolio(res.enquiry.id);
      }
      return true;
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "Failed" });
      return false;
    } finally {
      setBusy(false);
    }
  }

  type FollowUpOn = { stage: "LEAD" | "ENQUIRY" | "QUOTATION"; id: string; label: string; assignedUserId?: string | null; openFollowUp?: { id: string; title?: string } };

  /** The follow-up pop-up, on the page the person is on: a new follow-up, or the next log entry on the one that is open. */
  function followUp(on: FollowUpOn) {
    if (on.openFollowUp) {
      const open = on.openFollowUp;
      return logFollowUp((data.activities || []).find((a: any) => a.id === open.id) || open);
    }
    const person = peopleFor("followup").find((u: any) => u.id === on.assignedUserId);
    setEditingId(null);
    setForm({ stage: on.stage, recordId: on.id, recordLabel: on.label, assignedUserId: person?.id || "", dueDate: new Date().toISOString().slice(0, 10) });
    setModal("activity");
  }

  function logFollowUp(activity: any) {
    setDailyLogForm({ logDate: new Date().toISOString().slice(0, 10), remarks: "", nextFollowUpDate: "" });
    setDailyLogActivity(activity);
  }

  /** An enquiry's own window lists the follow-ups on its quotations as well, so the stage counts. */
  const openFollowUpOf = (record: any, stage: FollowUpOn["stage"] = "ENQUIRY") =>
    (record.activities || []).find((a: any) => a.status === "OPEN" && (!a.stage || a.stage === stage));

  /** One icon per row: a phone to start a follow-up, or "Log +" while one is open. */
  function followUpIcon(on: FollowUpOn) {
    if (!canCreate || role === "SITE_INSPECTOR") return null;
    return on.openFollowUp ? (
      <Button size="sm" variant="secondary" disabled={busy} title={`Add a log to the follow-up on ${on.label}`} aria-label={`Add a log to the follow-up on ${on.label}`} onClick={() => followUp(on)}>
        <Phone className="h-3 w-3 text-amber-600" /> Log +
      </Button>
    ) : (
      <Button size="sm" variant="secondary" disabled={busy} title={`New follow-up on ${on.label}`} aria-label={`New follow-up on ${on.label}`} onClick={() => followUp(on)}>
        <Phone className="h-3 w-3" />{on.stage === "QUOTATION" && " Follow-up"}
      </Button>
    );
  }

  const enquiryFollowUp = (e: any) => followUpIcon({ stage: "ENQUIRY", id: e.id, label: `${e.inquiryNo} (${e.companyName})`, openFollowUp: openFollowUpOf(e) });

  /** The job follows the PO on another quotation, so this one no longer waits for a PO. */
  const notSelected = (qt: any) =>
    qt.poStatus === "NOT_SELECTED" ||
    (!hasClientPo(qt) && !isPoReceived(qt) && (data.quotations || []).some((x: any) => x.id !== qt.id && jobKey(x) === jobKey(qt) && (hasClientPo(x) || isPoReceived(x)) && !isSupplierCopy(x, [qt])));

  /** A supplier's part of the overall quotation: printed for the supplier, never sent to the client. */
  const supplierCopy = (qt: any) => isSupplierCopy(qt, data.quotations || []);

  /** Quotations that wait for the client's PO or have it. An older PO on a supplier's copy shows until the overall one has it. */
  const inPoStage = (qt: any) =>
    (qt.clientStage === "SENT" || ["AWAITING_PO", "TO_VERIFY", "RECEIVED", "REVISED"].includes(qt.poStatus)) &&
    (!supplierCopy(qt) || ((hasClientPo(qt) || isPoReceived(qt)) && !(data.quotations || []).some((x: any) => (hasClientPo(x) || isPoReceived(x)) && isSupplierCopy(qt, [x]))));

  /** The client's PO can only follow an approved quotation. */
  const needsApprovalFirst = (qt: any) => qt.approvalStatus !== "APPROVED" && !hasClientPo(qt) && !isPoReceived(qt) && !notSelected(qt) && !supplierCopy(qt);

  /** What comes after the client's PO: the work order, or what it still waits for. */
  function workOrderStep(qt: any) {
    const note = (text: string) => <span className="whitespace-nowrap text-[11px] font-medium text-slate-500">{text}</span>;
    if (qt.poStatus === "TO_VERIFY") return canVerifyPo ? null : note("Waiting for the Manager to verify the PO");
    if (needsApprovalFirst(qt)) {
      return canVerifyPo ? (
        <Button size="sm" disabled={busy} onClick={() => patch({ entity: "quotation_status", id: qt.id, approvalStatus: "APPROVED" }, `${qt.quoteNo} approved. Now submit the client's PO.`)}><Check className="h-3 w-3" /> Approve quotation</Button>
      ) : note("Waiting for the Manager to approve the quotation");
    }
    if (!isPoReceived(qt)) return null;
    if (qt.projects?.length) return note(`Project ${qt.projects[0].projectCode}`);
    if (qt.workOrders?.length) return note(`Work order ${qt.workOrders[0].iwoNo}`);
    if (!qt.clientPoNumber) return note("Submit the client's PO first");
    if (!canStartWorkOrder) return note("PO received, waiting for the work order");
    const rival = (data.quotations || []).some((x: any) => x.id !== qt.id && jobKey(x) === jobKey(qt) && isPoReceived(x) && !isSupplierCopy(x, [qt]));
    // The work order is started in Projects, Client POs.
    return rival ? <Button size="sm" onClick={() => openWorkOrder(qt.id)}><ArrowRightCircle className="h-3 w-3" /> Choose the real PO</Button> : null;
  }

  /** From the day a quotation is sent until the client's PO is in. Quotations made from one estimation share a follow-up. */
  function quotationFollowUp(qt: any) {
    if (qt.clientStage !== "SENT" || hasClientPo(qt) || notSelected(qt) || supplierCopy(qt)) return null;
    const shared = qt.estimationId ? (data.quotations || []).filter((x: any) => x.estimationId === qt.estimationId) : [qt];
    return followUpIcon({ stage: "QUOTATION", id: qt.id, label: `${qt.quoteNo} (${qt.companyName})`, openFollowUp: shared.map((x: any) => openFollowUpOf(x, "QUOTATION")).find(Boolean) });
  }

  async function saveFollowUpLog(closes: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      await (closes
        ? apiFetch("/api/v1/crm", { method: "PATCH", body: JSON.stringify({ entity: "activity_toggle", id: dailyLogActivity.id, remarks: dailyLogForm.remarks }) })
        : apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "followup_daily_log", activityId: dailyLogActivity.id, ...dailyLogForm }) }));
      await load();
      setDailyLogActivity(null);
      setFeedback({ type: "success", text: closes ? "Follow-up closed" : "Logged daily follow-up update" });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "The log could not be saved" });
    } finally {
      setBusy(false);
    }
  }

  /** The next step of a new lead: choose follow-up or direct enquiry, work on the open follow-up, or make it an enquiry. */
  function leadActions(lead: any) {
    if (lead.status !== "NEW" || !canCreate) return null;
    const step = leadStep(lead.activities);
    const on: FollowUpOn = {
      stage: "LEAD", id: lead.id, label: `${lead.leadNo} (${lead.companyName || lead.senderName || "Unknown"})`, assignedUserId: lead.assignedUserId,
      openFollowUp: openFollowUpOf(lead, "LEAD"),
    };
    const toEnquiry = (direct: boolean) => setLeadTransferModal({ lead, direct });
    return (
      <>
        {step !== "ENQUIRY" && (
          <Button size="sm" disabled={busy} title={step === "FOLLOW_UP" ? "Add a log or close the follow-up" : "Start a follow-up"} onClick={() => followUp(on)}><Phone className="h-3 w-3" /> Follow-up</Button>
        )}
        {step === "CHOOSE" && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => toEnquiry(true)}><ArrowRightCircle className="h-3 w-3" /> Direct Enquiry</Button>
        )}
        {step === "ENQUIRY" && (
          <Button size="sm" disabled={busy} title="The follow-up is closed" onClick={() => toEnquiry(false)}><ArrowRightCircle className="h-3 w-3" /> Move to Enquiry</Button>
        )}
        {step === "ENQUIRY" && followUpIcon(on)}
      </>
    );
  }

  /** The inspector accepts the date or asks for another one, and the office answers in the same way. */
  const inspectionDate = (i: any) => (
    <VisitDate
      id={i.id}
      visit={i}
      person={i.inspectorName}
      side={role === "SITE_INSPECTOR" || i.inspectorUserId === userId ? "VISITOR" : canApprove ? "OFFICE" : null}
      onAnswer={(answer) => patch({ entity: "inspection_date", id: i.id, ...answer }, answer.accept ? "The date is agreed" : "The other date was sent")}
    />
  );

  const enquiryOf = (insp: any) => (data.enquiries || []).find((e: any) => e.id === insp.enquiryId) || insp.enquiry;

  function openBor(b: any) {
    setBorModal({ ...b, projectTitle: b.projectTitle || shortTitle(b.scopeOfWorks), lines: (b.lines || []).length ? b.lines.map((l: any) => borFormLine(b.status, l)) : [emptyBorLine()] });
  }

  /** The row shows "Add details" in place of Assign Insp. */
  const asksForDetails = (e: any) =>
    canCreate && role !== "SITE_INSPECTOR" && e.inspectionRequired !== false && !hasOpenClarification(e) && !openFollowUpOf(e) && missingForInspection(e).length > 0 &&
    !(data.inspections || []).some((i: any) => i.enquiryId === e.id && i.status !== "CANCELLED");

  /** Assign Insp shows once the details are complete and no clarification or follow-up is open. Before that, it names what is missing. */
  function assignInspectionButton(e: any, className = "") {
    if (!canCreate || role === "SITE_INSPECTOR" || hasOpenClarification(e) || openFollowUpOf(e)) return null;
    const missing = missingForInspection(e);
    if (missing.length > 0) {
      return canEdit ? (
        <Button size="sm" variant="secondary" className={className} title={`Needed before the site inspection: ${missing.join(", ")}`} onClick={() => openEdit("enquiry", e)}>
          <Pencil className="h-3 w-3" /> {className ? "Add details" : `Add ${missing.join(", ")}`}
        </Button>
      ) : null;
    }
    return (
      <Button
        size="sm"
        className={className}
        title="Assign Site Inspection"
        onClick={() => {
          setEditingId(null);
          setForm({
            enquiryId: e.id,
            scheduledDate: e.inspectionDate ? String(e.inspectionDate).slice(0, 10) : new Date().toISOString().slice(0, 10),
            scheduledTime: "09:00",
            snapshotCompany: e.companyName || "",
            snapshotSitePerson: e.sitePersonName || e.pocName || "",
            snapshotSiteContact: e.siteContactNo || e.pocMobile || "",
            snapshotLocation: e.address || e.location || "",
            snapshotScope: e.scopeOfWorks || "",
          });
          setModal("inspection");
        }}
      >
        <MapPin className="h-3 w-3" /> Assign Insp
      </Button>
    );
  }

  /** People who may do this work, from their role and panels in User Management. */
  const peopleFor = (job: NameListJob): any[] => (data.users || []).filter((u: any) => u.jobs?.includes(job));

  /** Keeps a name that is already on the record in its list, even when that person no longer does this work. */
  const withCurrent = (people: any[], name?: string | null): any[] =>
    name && !people.some((p) => p.fullName === name) ? [...people, { id: `current-${name}`, fullName: name }] : people;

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

  function openWorkOrder(quotationId: string) {
    router.push(`/app/${companySlug}/projects?po=${encodeURIComponent(quotationId)}`);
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

  if (!data) return <PageRecordsSkeleton pipelineSteps={7} kpiCount={4} tabsCount={8} rows={8} columns={7} />;

  const q = search.toLowerCase();
  /** True when the search text is part of the job number of this record. */
  const inJobCode = (id: string) => (jobCodes[id] || "").toLowerCase().includes(q.replace(/^#/, ""));
  const enquiries = data.enquiries.filter((e: any) => !q || e.companyName.toLowerCase().includes(q) || e.inquiryNo.toLowerCase().includes(q) || inJobCode(e.id));
  const clients = data.clients.filter((c: any) => !q || c.name.toLowerCase().includes(q) || (c.phone || "").toLowerCase().includes(q));
  const quotations = data.quotations.filter((x: any) => !q || x.quoteNo.toLowerCase().includes(q) || x.companyName.toLowerCase().includes(q) || inJobCode(x.id));

  return (
    <div className="space-y-5">
      <PageHeader
        title="CRM & Sales"
        subtitle="Leads, enquiries, site inspections, report creation, BOR, estimations, quotations & follow-ups"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={clearAllCache} title="Reset cached panel & unsaved form state">
              <RefreshCcw className="h-3.5 w-3.5" /> Clear All
            </Button>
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
            {canCreate && role !== "SITE_INSPECTOR" && !["estimations", "report_creation", "bor", "purchase_orders"].includes(tab) && (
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

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          active={tab}
          onChange={(id) => setTab(id as TabId)}
          tabs={[
            { id: "leads", label: "1. Leads", count: (data.leads || []).filter((l: any) => l.status === "NEW").length },
            { id: "enquiries", label: "2. Enquiries", count: data.enquiries.length },
            { id: "inspections", label: "3. Inspections", count: data.inspections.length },
            { id: "report_creation", label: "4. Reports", count: data.inspections.filter((i: any) => ["COMPLETED", "REPORT_CREATED", "REPORT_VERIFIED", "VERIFIED"].includes(i.status) || i.findings || i.measurements || i.voiceNoteUrl).length },
            { id: "bor", label: "5. BOR", count: (data.bors || []).length },
            { id: "estimations", label: "6. Estimations", count: (data.estimations || []).length },
            { id: "quotations", label: "7. Quotations", count: data.quotations.length },
            { id: "purchase_orders", label: "8. PO", count: data.quotations.filter((qt: any) => qt.poStatus !== "NOT_SELECTED" && inPoStage(qt)).length },
            { id: "activities", label: "9. Follow-ups", count: data.activities.filter((a: any) => a.status === "OPEN").length },
          ].filter((t) => canSeeCrmPanel(t.id as any))}
        />
        <Input className="w-full sm:w-52 shrink-0" placeholder="Search company, ref no..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {/* LEADS (MAIL + MANUAL INTAKE ENGINE) */}
      {tab === "leads" && (() => {
        const allLeads = (data.leads || []).filter((l: any) =>
          !q ||
          (l.companyName || "").toLowerCase().includes(q) ||
          (l.subject || "").toLowerCase().includes(q) ||
          (l.senderEmail || "").toLowerCase().includes(q) ||
          (l.leadNo || "").toLowerCase().includes(q) ||
          inJobCode(l.id),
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
                {can("settings", "edit") && <Button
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
                </Button>}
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
                      <th className="py-2 pr-3">Owner</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleLeads.map((l: any) => (
                      <tr key={l.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">
            <button type="button" className="hover:underline" onClick={() => setViewLeadId(l.id)}>{l.leadNo}</button>
                          <JobCode id={l.id} />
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
                        <td className="py-2.5 pr-3">
                          <span className="text-slate-600">{l.assignedTo || "—"}</span>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <Badge status={l.status} />
                          {l.enquiry?.inquiryNo && <div className="text-[10px] font-mono text-brand-700 mt-0.5">→ {l.enquiry.inquiryNo}</div>}
                          {(l.holdReason || l.closeReason) && <div className="text-[10px] text-slate-500 max-w-[140px] truncate">{l.holdReason || l.closeReason}</div>}
                        </td>
                        <td className="py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <Button size="sm" variant="secondary" aria-label="Lead portfolio" onClick={() => setViewLeadId(l.id)}><Eye className="h-3.5 w-3.5" /></Button>
                            {leadActions(l)}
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
          ];
          return (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-sm font-bold text-brand-700">{lead.leadNo}</span>
                  <Badge label={lead.source} className={lead.source === "EMAIL" ? "bg-sky-50 text-sky-700 border-sky-200" : ""} />
                  <Badge status={lead.status} />
                  <span className="text-slate-500">Received: {formatDate(lead.receivedAt)}</span>
                  <span className="text-slate-500">Owner: {lead.assignedTo || "Not assigned"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {leadActions(lead)}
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

              {(lead.attachmentDocs || lead.attachmentNames) && (() => {
                let parsedDocs: Array<{ name: string; url?: string; mimeType?: string; kind?: string }> = [];
                try {
                  if (lead.attachmentDocs) parsedDocs = JSON.parse(lead.attachmentDocs);
                } catch {}
                if (parsedDocs.length === 0 && lead.attachmentNames) {
                  parsedDocs = lead.attachmentNames.split(",").map((n: string) => ({ name: n.trim() }));
                }
                return (
                  <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px] font-semibold uppercase text-slate-500">Attached Documents &amp; Mail as Doc (Click to Preview)</div>
                      {parsedDocs.length > 1 && (
                        <a
                          href={`/api/v1/leads/${encodeURIComponent(lead.id)}/attachments-zip`}
                          className="inline-flex items-center gap-1 rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 text-[11px] font-semibold text-brand-700 hover:bg-brand-100"
                        >
                          <Download className="h-3 w-3" /> Download All as ZIP ({parsedDocs.length})
                        </a>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {parsedDocs.map((doc, idx) => (
          <button
                          key={`${doc.name}-${idx}`}
                          type="button"
                          onClick={() => openDocPreview(doc.name, `Lead ${lead.leadNo}`, lead.subject || lead.companyName || undefined, doc.url)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50/60 px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100 transition"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>{doc.name}</span>
                          {doc.kind === "EMAIL_DOC" && <span className="rounded bg-white px-1 text-[9px] font-bold text-slate-600">MAIL DOC</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}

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
        const isScopeConfirmed = !eq.inspectionRequired || (eq.inspections || []).some((i: any) => ["VERIFIED", "REPORT_VERIFIED"].includes(i.status));
        const hasReport = (eq.inspections || []).some((i: any) => i.status === "REPORT_VERIFIED");
        const hasBoq = (eq.boqs || []).length > 0;
        const latestEst = (eq.estimations || [])[0];
        const approvedEst = (eq.estimations || []).find((e: any) => e.status === "APPROVED");
        const hasApprovedEst = Boolean(approvedEst);
        const latestQuote = (eq.quotations || [])[0];
        const hasApprovedQuote = (eq.quotations || []).some((q: any) => q.approvalStatus === "APPROVED");
        const hasSentQuote = (eq.quotations || []).some((q: any) => q.clientStage === "SENT" || q.clientStage === "CONFIRMED");

        const stages = [
          { label: "Enquiry", sub: formatDate(eq.enquiryDate), done: true },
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
                    <JobCode id={eq.id} className="max-w-none text-xs" />
                    <Badge status={eq.status} />
                    <Badge label={`${Math.max(1, Math.floor((Date.now() - new Date(eq.updatedAt || eq.createdAt).getTime()) / 86400_000))}d in stage`} className="bg-slate-100 text-slate-700 border-slate-200" />
                    <Badge label={`${Math.max(1, Math.floor((Date.now() - new Date(eq.enquiryDate || eq.createdAt).getTime()) / 86400_000))}d old`} className="bg-slate-100 text-slate-700 border-slate-200" />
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
                  {canEdit && role !== "SITE_INSPECTOR" && (
                    <Button size="sm" variant="secondary" onClick={() => openEdit("enquiry", eq)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                  )}
                  {enquiryFollowUp(eq)}
                  {eq.inspectionRequired && !(eq.inspections || []).some((i: any) => i.status !== "CANCELLED") && assignInspectionButton(eq)}
                  {canCreate && isScopeConfirmed && !latestEst && (
                    hasInsp && !hasReport ? (
                      canSeeCrmPanel("report_creation") && <Button size="sm" onClick={() => { setPortfolioId(null); setTab("report_creation"); }}>Go to site report</Button>
                    ) : (
                      canSeeCrmPanel("bor") && <Button size="sm" onClick={() => { setPortfolioId(null); setTab("bor"); }}>Go to BOR</Button>
                    )
                  )}
                  {canCreate && hasApprovedEst && !latestQuote && (
                    <Button size="sm" onClick={() => { setEditingId(null); setForm({ ...applyQuoteTemplateToForm("OVERVIEW", { companyName: eq.companyName, enquiryId: eq.id, estimationId: approvedEst.id, formatType: "OVERVIEW", validityDays: 30, subtotal: Number(approvedEst.proposedQuoteValue || approvedEst.grandTotal || 0), lines: [] }), ...quotationStart(approvedEst) }); setModal("quotation"); }}>+ Create Quotation</Button>
                  )}
                </div>
              </div>

              {/* Progress Pill Stepper */}
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-6">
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

                    {eq.leadAttachments && (() => {
                      let leadDocs: Array<{ name: string; url?: string; kind?: string }> = [];
                      try { leadDocs = JSON.parse(eq.leadAttachments); } catch {}
                      if (!Array.isArray(leadDocs) || leadDocs.length === 0) return null;
                      return (
                        <Card className="p-4 space-y-2 border-brand-200/80 bg-brand-50/30">
                          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-brand-800">
                            <FileText className="h-3.5 w-3.5" /> Lead Attachments ({leadDocs.length})
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {leadDocs.map((doc, idx) => (
                              <button
                                key={`${doc.name}-${idx}`}
                                type="button"
                                onClick={() => openDocPreview(doc.name, `Enquiry ${eq.inquiryNo} · Lead Attachment`, eq.scopeOfWorks || undefined, doc.url)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-white px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 transition"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                <span>{doc.name}</span>
                              </button>
                            ))}
                          </div>
                        </Card>
                      );
                    })()}

                    <Card className="p-4 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <FileText className="h-3.5 w-3.5" /> Drawings & Documents
                      </div>
                      {eq.attachmentNames || eq.drawings?.length || (eq.inspections || []).some((i: any) => i.attachmentNames || i.reportPdfName) ? (
                        <div className="flex flex-wrap gap-2">
                          {(eq.attachmentNames ? eq.attachmentNames.split(",") : []).filter((name: string) => !(eq.drawings || []).some((d: any) => d.label.replace(/,/g, " ") === name.trim())).map((name: string) => (
              <button
                              key={name}
                              type="button"
                              onClick={() => openDocPreview(name, `Enquiry ${eq.inquiryNo}`, eq.scopeOfWorks || undefined)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 hover:border-brand-300 hover:bg-brand-50 transition"
                            >
                              <Eye className="h-3.5 w-3.5 text-brand-600" /> {name.trim()}
                            </button>
                          ))}
                          {(eq.inspections || []).flatMap((i: any) => [
                            ...(i.reportPdfName ? [{ fileName: i.reportPdfName, label: `Report: ${i.reportPdfName}`, isReport: true, details: i.findings || eq.scopeOfWorks }] : []),
                            ...(i.attachmentNames ? i.attachmentNames.split(",").map((n: string) => ({ fileName: n.trim(), label: `Site Photo/Doc: ${n.trim()}`, isReport: false, details: i.findings || eq.scopeOfWorks })) : []),
                          ]).map((item: any, idx: number) => (
              <button
                              key={idx}
                              type="button"
                              onClick={() => openDocPreview(item.fileName, `Enquiry ${eq.inquiryNo} · Inspection`, item.details)}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition ${item.isReport ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100" : "border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100"}`}
                            >
                              <Eye className="h-3.5 w-3.5" /> {item.label}
                            </button>
                          ))}
                          {(eq.drawings || []).map((d: any) => (
              <button
                              key={d.id}
                              type="button"
                              onClick={() => openDocPreview(d.url || `${d.label} (${d.version})`, `Enquiry ${eq.inquiryNo} · Drawing`, `${d.label} (${d.version})`, d.url)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 hover:border-brand-300 hover:bg-brand-50 transition"
                            >
                              <Eye className="h-3.5 w-3.5 text-brand-600" /> {d.label} ({d.version})
                            </button>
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
                            {canApprove && !["VERIFIED", "REPORT_VERIFIED"].includes(i.status) && <Button size="sm" variant="secondary" onClick={() => { setScopeInsp({ ...i, enquiry: eq }); setScopeForm({ reportPdfName: i.reportPdfName || `${eq.inquiryNo}-report.pdf`, decision: "VERIFIED", clientConfirmedScope: latestScope(i.findings, eq.scopeOfWorks), clientConfirmMethod: "Email", clientConfirmNotes: "" }); }}>Confirm Scope</Button>}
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
                              <div><span className="font-mono font-bold text-brand-700">{b.boqNo}</span> ({b.docType}){showPrices && <> · Total {formatMoney(b.grandTotal, "")}</>}</div>
                              <Badge status={b.status} />
                            </div>
                          ))}
                          {(eq.estimations || []).map((est: any) => (
                            <div key={est.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5 text-xs">
                              <div>
                                <span className="font-mono font-bold text-brand-700">{est.estNo}</span> v{est.version}{showPrices && <> · Cost {formatMoney(est.grandTotal, "")} · Floor {formatMoney(est.commercialFloor || est.grandTotal, "")} · Quote <strong>{formatMoney(est.proposedQuoteValue || est.grandTotal, "")}</strong></>}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Badge status={est.status} />
                                {canApproveManager && (est.status === "SUBMITTED" || est.status === "REVISED" || est.status === "DRAFT") && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "estimation_approve", id: est.id, stage: "MANAGER" }, "First approval given")}>Approve</Button>}
                                {canApproveFinal && est.status === "MANAGER_APPROVED" && <Button size="sm" onClick={() => patch({ entity: "estimation_approve", id: est.id, stage: "GENERAL_MANAGER" }, "Final approval given")}>Final approve</Button>}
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
                            <span className="font-mono font-bold text-brand-700">{qt.quoteNo}</span> ({qt.formatType}){showPrices && <> · Grand Total <strong>{formatMoney(qt.grandTotal, "")}</strong></>}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge status={qt.approvalStatus} />
                            <Badge status={qt.clientStage} />
                            {canApprove && qt.approvalStatus !== "APPROVED" && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "quotation_status", id: qt.id, approvalStatus: "APPROVED" }, "Quotation approved")}>Approve</Button>}
                            {supplierCopy(qt) && <Badge label="Supplier copy, print only" />}
                            {canEdit && qt.approvalStatus === "APPROVED" && qt.clientStage === "OPEN" && !supplierCopy(qt) && <Button size="sm" variant="secondary" onClick={() => setEmailModalQuote(qt)}><Send className="h-3 w-3" /> Send</Button>}
                          </div>
                        </div>
                      ))}
                    </Card>
                  </div>
                )}

                {portfolioTab === "clarifications" && (
                  <Card className="p-4 space-y-3">
                      <form
                        className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end"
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
                        <FormDraft className="w-full" id={`clarify-${eq.id}`} value={{ question: clarifyQuestion, channel: clarifyChannel }} onChange={(v) => { setClarifyQuestion(v.question); setClarifyChannel(v.channel); }} />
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
                      {filteredTl.map((ev: any, idx: number) => {
                        const prev = idx > 0 ? filteredTl[idx - 1] : null;
                        let durLabel = "";
                        if (prev?.at && ev.at) {
                          const mins = Math.max(0, Math.round(Math.abs(new Date(ev.at).getTime() - new Date(prev.at).getTime()) / 60000));
                          if (mins >= 1440) durLabel = `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h`;
                          else if (mins >= 60) durLabel = `${Math.floor(mins / 60)}h ${mins % 60}m`;
                          else durLabel = `${mins}m`;
                        }
                        return (
                          <div key={ev.id} className="relative">
                            <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-brand-600 ring-4 ring-white" />
                            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900">
                              <span>{ev.title}</span>
                              {durLabel && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">Δ {durLabel}</span>}
                            </div>
                            <div className="text-[11px] text-slate-600">{ev.detail}</div>
                            <div className="text-[10px] text-slate-400 mt-0.5">{formatDate(ev.at)} · by {ev.actor}</div>
                          </div>
                        );
                      })}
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
                      <JobCode id={e.id} />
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
                      <Badge status={e.status} />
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
                          {enquiryFollowUp(e)}
                          {(() => {
                            const hasActiveInsp = (data.inspections || []).some((i: any) => i.enquiryId === e.id && i.status !== "CANCELLED");
                            if (e.inspectionRequired !== false && !hasActiveInsp) return assignInspectionButton(e, "w-[102px] justify-center");
                            if (!canCreate) return null;
                            return (
                              <Button size="sm" variant="secondary" disabled className="w-[102px] justify-center opacity-45 cursor-not-allowed" title={hasActiveInsp ? "Inspection Already Assigned" : "Inspection Deferred / Not Required"}>
                                <MapPin className="h-3 w-3" /> {hasActiveInsp ? "Assigned" : "No Insp"}
                              </Button>
                            );
                          })()}
                          {canEdit && role !== "SITE_INSPECTOR" && (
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
                          {/* "Add details" already opens the same form. */}
                          {canEdit && role !== "SITE_INSPECTOR" && !asksForDetails(e) && (
                            <Button size="sm" variant="ghost" className="w-7 justify-center px-0" aria-label="Edit enquiry" onClick={() => openEdit("enquiry", e)}>
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canDelete && (
                            <Button size="sm" variant="ghost" className="w-7 justify-center px-0 text-rose-600 hover:bg-rose-50" aria-label="Delete enquiry" onClick={() => setConfirm({ entity: "enquiry", id: e.id, label: `${e.inquiryNo} (${e.companyName})` })}>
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
                    <JobCode id={insp.id} className="max-w-none text-xs" />
                  <Badge status={insp.status} />
                </div>
                <h2 className="text-lg font-bold text-slate-900">{insp.enquiry?.companyName} — Site Inspection</h2>
                {insp.verifiedAt && (
                  <p className="text-xs text-emerald-700 font-medium">
                    Verified on {formatDate(insp.verifiedAt)}{insp.verifiedBy ? ` by ${insp.verifiedBy}` : ""}
                  </p>
                )}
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
                        findings: reportScope(insp),
                        measurements: insp.measurements || "",
                        siteConditions: insp.siteConditions || "",
                        requirements: insp.requirements || "",
                        voiceNotesTranscript: insp.voiceNotesTranscript || "",
                        voiceNoteUrl: insp.voiceNoteUrl || "",
                        voiceNoteLang: insp.voiceNoteLang || "en",
                        voiceTranscriptNative: insp.voiceTranscriptNative || "",
                        voiceTranscriptEn: insp.voiceTranscriptEn || insp.voiceNotesTranscript || "",
                        sitePhotos: insp.attachmentNames || "",
                        reportPdfName: insp.reportPdfName || "",
                        layoutDrawings: "",
                      });
                    }}
                  >
                    <Upload className="h-3.5 w-3.5" /> {(insp.reportPdfName || insp.findings || ["REPORT_CREATED", "COMPLETED", "VERIFIED"].includes(insp.status)) ? "Edit Report" : "Add / Upload Report"}
                  </Button>
                )}
                {canApprove && insp.status === "COMPLETED" && (
                  <Button
                    size="sm"
                    onClick={() => patch({ entity: "inspection_update", id: insp.id, status: "VERIFIED" }, "Site inspection verified — ready to move to Report Creation")}
                  >
                    <Check className="h-3.5 w-3.5" /> Verify
                  </Button>
                )}
                <DocumentButtons type="site-report" id={insp.id} number={insp.enquiry?.inquiryNo || ""} label="Print report" />
                {insp.status === "VERIFIED" && tab !== "report_creation" && (
                  <Button size="sm" variant="secondary" onClick={() => { setViewInspectionId(null); setTab("report_creation"); }}>
                    <ArrowRightCircle className="h-3.5 w-3.5 text-emerald-600" /> Move to Report Creation
                  </Button>
                )}
                {(data.estimations || []).some((x: any) => x.enquiryId === insp.enquiryId) && (
                  <Button size="sm" onClick={() => continueToEstimation(insp.enquiryId)}>
                    Open Estimation
                  </Button>
                )}
              </div>
            </Card>
            {insp.status === "SCHEDULED" && <Card className="p-4">{inspectionDate(insp)}</Card>}
            <EnquiryDetails enquiry={enquiryOf(insp)} openDoc={openDocPreview} />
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
                      {insp.reportPdfName && (
          <button
                          type="button"
                          onClick={() => openDocPreview(insp.reportPdfName, `Site Inspection · ${insp.enquiry?.inquiryNo || ""}`, insp.findings || insp.enquiry?.scopeOfWorks)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800 hover:bg-emerald-100 transition"
                        >
                          <Eye className="h-3.5 w-3.5" /> {insp.reportPdfName}
                        </button>
                      )}
                      {(insp.attachmentNames ? insp.attachmentNames.split(",") : []).map((n: string) => (
          <button
                          key={n}
                          type="button"
                          onClick={() => openDocPreview(n, `Site Inspection · ${insp.enquiry?.inquiryNo || ""}`, insp.findings || insp.enquiry?.scopeOfWorks)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:border-brand-300 hover:bg-brand-50 transition"
                        >
                          <Eye className="h-3.5 w-3.5 text-brand-600" /> {n.trim()}
                        </button>
                      ))}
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

      {tab === "inspections" && (() => {
        const todayStr = new Date().toISOString().slice(0, 10);
        const filteredInsps = (data.inspections || []).filter((i: any) => {
          if (inspFilter === "today" && String(i.scheduledAt || "").slice(0, 10) !== todayStr) return false;
          if (inspFilter === "pending" && ["VERIFIED", "REPORT_VERIFIED", "CANCELLED"].includes(i.status)) return false;
          if (q && !(i.enquiry?.companyName || "").toLowerCase().includes(q) && !(i.enquiry?.inquiryNo || "").toLowerCase().includes(q) && !(i.inspectorName || "").toLowerCase().includes(q) && !inJobCode(i.id)) return false;
          return true;
        });
        return (
        <Card className="p-4 overflow-x-auto space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { id: "all", label: "All Inspections" },
              { id: "today", label: "Today's Site Inspections" },
              { id: "pending", label: "Pending Verification" },
            ] as const).map((f) => (
              <Button key={f.id} size="sm" variant={inspFilter === f.id ? "primary" : "secondary"} onClick={() => setInspFilter(f.id)}>
                {f.label}
              </Button>
            ))}
          </div>
          {filteredInsps.length === 0 ? <EmptyState title="No site inspections match filter" /> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3">Enquiry</th><th className="py-2 pr-3">Company</th><th className="py-2 pr-3">Inspector</th><th className="py-2 pr-3">Scheduled</th><th className="py-2 pr-3">Findings</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInsps.map((i: any) => (
                  <tr key={i.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-semibold text-brand-700">{i.enquiry?.inquiryNo}<JobCode id={i.id} /></td>
                    <td className="py-2.5 pr-3 font-semibold">{i.enquiry?.companyName}</td>
                    <td className="py-2.5 pr-3">{i.inspectorName}</td>
                    <td className="py-2.5 pr-3 min-w-44">{i.status === "SCHEDULED" ? inspectionDate(i) : formatDate(i.scheduledAt)}</td>
                    <td className="py-2.5 pr-3 max-w-xs truncate text-slate-600">{i.findings || i.notes || "—"}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <Badge status={i.status} />
                    </td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="secondary" aria-label="View inspection" onClick={() => setViewInspectionId(i.id)}><Eye className="h-3.5 w-3.5" /></Button>
                        {canEdit && !(role === "SITE_INSPECTOR" && dateWaitsFor(i)) && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setAddReportInsp(i);
                              setAddReportForm({
                                actualDate: i.actualDate ? new Date(i.actualDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
                                status: "AUTO",
                                findings: reportScope(i),
                                measurements: i.measurements || "",
                                siteConditions: i.siteConditions || "",
                                requirements: i.requirements || "",
                                voiceNotesTranscript: i.voiceNotesTranscript || "",
                                voiceNoteUrl: i.voiceNoteUrl || "",
                                voiceNoteLang: i.voiceNoteLang || "en",
                                voiceTranscriptNative: i.voiceTranscriptNative || "",
                                voiceTranscriptEn: i.voiceTranscriptEn || i.voiceNotesTranscript || "",
                                sitePhotos: i.attachmentNames || "",
                                reportPdfName: i.reportPdfName || "",
                                layoutDrawings: "",
                              });
                            }}
                          >
                            <Upload className="h-3 w-3" /> {(i.reportPdfName || i.findings || ["REPORT_CREATED", "COMPLETED", "VERIFIED"].includes(i.status)) ? "Edit Report" : "Add Report"}
                          </Button>
                        )}
                        {canApprove && i.status === "COMPLETED" && (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={async () => {
                              const res = await patch({ entity: "inspection_update", id: i.id, status: "VERIFIED" }, "Site inspection verified — moved to Report Creation");
                              if (res) setTab("report_creation");
                            }}
                          >
                            <Check className="h-3 w-3" /> Verify
                          </Button>
                        )}
                        {canEdit && i.status === "VERIFIED" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => patch({ entity: "inspection_update", id: i.id, status: "COMPLETED" }, "Inspection reopened for revision")}
                          >
                            <RefreshCcw className="h-3 w-3" /> Revise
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
        );
      })()}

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
                    <JobCode id={est.id} className="max-w-none text-xs" />
                  <Badge label={`v${est.version || 1}`} />
                  <Badge status={est.status} />
                </div>
                <h2 className="text-lg font-bold text-slate-900">{est.companyName} ({est.enquiry?.inquiryNo})</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => exportEstimationAsImage(est)}><ImageIcon className="h-3.5 w-3.5" /> Image</Button>
                <Button size="sm" variant="secondary" onClick={() => exportEstimationAsPdf(est)}><Printer className="h-3.5 w-3.5" /> PDF</Button>
                <Button size="sm" variant="secondary" onClick={() => downloadCsv(`${est.estNo}.csv`, ["Head", "Description", "Unit", "Duration", "Qty", "Rate", "Total"], (est.lines || []).map((l: any) => [l.head, l.description, l.unit, l.duration || "", l.qty, l.unitCost, l.totalCost]))}><Download className="h-3.5 w-3.5" /> Excel</Button>
                {canVerifyEstimation(est) && (
                  <Button size="sm" onClick={() => patch({ entity: "estimation", id: est.id, action: "FINALIZE" }, `${est.estNo} verified`)}><Check className="h-3.5 w-3.5" /> Verify</Button>
                )}
                {canCreate && <Button size="sm" variant="secondary" onClick={() => patch({ entity: "estimation", id: est.id, action: "REVISE" }, `${est.estNo} moved to Revised`)}><RefreshCcw className="h-3.5 w-3.5" /> Revise</Button>}
                {canCreate && est.status === "APPROVED" && <Button size="sm" onClick={() => { setEditingId(null); setForm({ ...applyQuoteTemplateToForm("OVERVIEW", { companyName: est.companyName, enquiryId: est.enquiryId, estimationId: est.id, formatType: "OVERVIEW", validityDays: 30, subtotal: Number(est.proposedQuoteValue || est.grandTotal), lines: [] }), ...quotationStart(est) }); setModal("quotation"); }}><ArrowRightCircle className="h-3.5 w-3.5" /> Move to Quotation</Button>}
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

              {Array.isArray(est.vendorQuotes) && est.vendorQuotes.length > 0 && (
                <Card className="p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold uppercase text-slate-500">Vendor Quote Ranking (Automated Low → High)</span>
                    {est.bor?.borNo && <Badge label={`Linked BOR: ${est.bor.borNo}`} />}
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                        <th className="py-1.5 pr-3">Rank</th>
                        <th className="py-1.5 pr-3">Vendor</th>
                        <th className="py-1.5 pr-3">Quote Value</th>
                        <th className="py-1.5">Quotation Doc</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {est.vendorQuotes.map((vq: any) => (
                        <tr key={vq.id} className={vq.rank === 1 ? "bg-emerald-50/60" : ""}>
                          <td className="py-2 pr-3 font-mono font-bold">
                            #{vq.rank || "-"} {vq.rank === 1 && <Badge label="LOWEST" className="ml-1 bg-emerald-100 text-emerald-800 border-emerald-200" />}
                          </td>
                          <td className="py-2 pr-3 font-semibold">{vq.vendorName}</td>
                          <td className="py-2 pr-3 font-mono font-bold">{formatMoney(vq.quoteValue, est.currency || "AED")}</td>
                          <td className="py-2">
                            {vq.quotationDocName ? (
                <button type="button" onClick={() => openDocPreview(vq.quotationDocName, `Vendor Quote — ${vq.vendorName}`, undefined, vq.quotationDocUrl)} className="inline-flex items-center gap-1 text-brand-700 hover:underline">
                                <Eye className="h-3 w-3" /> {vq.quotationDocName}
                              </button>
                            ) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              )}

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
                  <span className="text-xs font-semibold uppercase text-slate-500">Scope Sheets · EST-1: {estimationTitle(est.scopeSummary) || est.scopeSummary || est.enquiry?.scopeOfWorks || "Project Scope"}</span>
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
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Est No</th><th className="py-2 pr-3 whitespace-nowrap">Company</th><th className="py-2 pr-3">Scope / BOR</th><th className="py-2 pr-3 whitespace-nowrap">Pre-Est Supplier</th><th className="py-2 pr-3 whitespace-nowrap">Cost (C)</th><th className="py-2 pr-3 whitespace-nowrap">Floor (F)</th><th className="py-2 pr-3 whitespace-nowrap">Quote (Q)</th><th className="py-2 pr-3 whitespace-nowrap">Status</th><th className="py-2 text-right whitespace-nowrap">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.estimations.map((e: any) => {
                  const linkedBor = (data.bors || []).find((b: any) => b.id === e.borId);
                  const preEstDone = Array.isArray(e.vendorQuotes) && e.vendorQuotes.length > 0;
                  return (
                  <tr key={e.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">
        <button type="button" className="hover:underline" onClick={() => setViewEstimationId(e.id)}>{e.estNo}</button> <span className="text-[10px] font-normal text-slate-400">v{e.version || 1}</span>
                      <JobCode id={e.id} />
                    </td>
                    <td className="py-2.5 pr-3 font-semibold whitespace-nowrap">
                      {e.companyName}
                      <div className="text-[10px] text-slate-500">{e.enquiry?.inquiryNo || ""}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-800 max-w-[165px] truncate" title={linkedBor?.projectTitle || e.scopeSummary || ""}>{linkedBor?.projectTitle || e.scopeSummary || "Project Scope"}</div>
                      <div className="text-[10px] text-slate-500 whitespace-nowrap">{linkedBor?.borNo ? `${linkedBor.borNo} · ` : ""}{(e.lines || []).length} items</div>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {Array.isArray(e.vendorQuotes) && e.vendorQuotes[0] ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200 max-w-[155px] truncate" title={`${e.vendorQuotes[0].vendorName}: ${formatMoney(e.vendorQuotes[0].quoteValue, e.currency || "")}`}>
                          {e.vendorQuotes[0].vendorName}
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 border border-amber-200">
                          Pending
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(e.grandTotal, "")}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(e.commercialFloor || e.grandTotal, "")}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-bold text-slate-900">{formatMoney(e.proposedQuoteValue || e.grandTotal, "")}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap"><Badge status={e.status} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="relative flex items-center justify-end gap-1">
                        <Button
                          size="sm"
                          variant={preEstDone ? "secondary" : undefined}
                          title="Open Pre-Est (Supplier Quotes & Item-Wise Cost Sync)"
                          onClick={() => setPreEstId(e.id)}
                        >
                          Pre-Est
                        </Button>
                        <Button size="sm" variant="secondary" aria-label="View estimation" onClick={() => setViewEstimationId(e.id)}><Eye className="h-3.5 w-3.5" /></Button>
                        {preEstDone && canEdit && e.status !== "APPROVED" && (
                          <Button size="sm" variant="ghost" aria-label="Edit estimation" onClick={() => openEdit("estimation", e)}><Pencil className="h-3.5 w-3.5" /></Button>
                        )}
                        {preEstDone && canEdit && e.status === "APPROVED" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            title="Revise & Re-open Estimation for Editing"
                            onClick={async () => {
                              const revised = await patch({ entity: "estimation", id: e.id, action: "REVISE" }, `${e.estNo} reopened for revision`);
                              if (revised) {
                                openEdit("estimation", revised);
                              }
                            }}
                          >
                            <RefreshCcw className="h-3 w-3" /> Revise
                          </Button>
                        )}
                        {preEstDone && canApproveManager && !canApproveFinal && ["COMPLETED", "SUBMITTED"].includes(e.status) && (
                          <Button size="sm" disabled={busy} onClick={() => patch({ entity: "estimation_approve", id: e.id, stage: "MANAGER" }, "Approved, waiting for the final approval")}>
                            <Check className="h-3 w-3" /> Approve
                          </Button>
                        )}
                        {preEstDone && canVerifyEstimation(e) && ["COMPLETED", "SUBMITTED", "MANAGER_APPROVED"].includes(e.status) && (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => setVerifyEstPreview(e)}
                          >
                            <Check className="h-3 w-3" /> Verify
                          </Button>
                        )}
                        {preEstDone && canCreate && e.status === "APPROVED" && !(e.quotations && e.quotations.length > 0) && (
                          <Button size="sm" onClick={() => setVerifyEstPreview(e)}><ArrowRightCircle className="h-3 w-3" /> Convert</Button>
                        )}
                        <div className="relative inline-flex" data-est-menu>
                        <Button
                          size="sm"
                          variant="ghost"
                          title="More actions"
                          onClick={() => setEstMenuId(estMenuId === e.id ? null : e.id)}
                        >
                          ⋯
                        </Button>
                        {estMenuId === e.id && (
                          <div className="absolute right-0 top-full z-40 mt-1 w-44 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg text-left text-[11px] space-y-0.5">
                            {preEstDone && canEdit && (
                              <button type="button" onClick={() => { setEstMenuId(null); setRenumberEst({ id: e.id, estNo: e.estNo }); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-700 hover:bg-slate-100">
                                <Hash className="h-3.5 w-3.5" /> Change EST No
                              </button>
                            )}
                            {preEstDone && (
                              <>
                                <button type="button" onClick={() => { setEstMenuId(null); exportEstimationAsImage(e); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-700 hover:bg-slate-100">
                                  <ImageIcon className="h-3.5 w-3.5" /> Export PNG
                                </button>
                                <button type="button" onClick={() => { setEstMenuId(null); exportEstimationAsPdf(e); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-700 hover:bg-slate-100">
                                  <Printer className="h-3.5 w-3.5" /> Export PDF
                                </button>
                                <button type="button" onClick={() => { setEstMenuId(null); downloadCsv(`${e.estNo}.csv`, ["Head", "Description", "Unit", "Duration", "Qty", "Rate", "Total"], (e.lines || []).map((l: any) => [l.head, l.description, l.unit, l.duration || "", l.qty, l.unitCost, l.totalCost])); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-700 hover:bg-slate-100">
                                  <FileSpreadsheet className="h-3.5 w-3.5" /> Export CSV
                                </button>
                              </>
                            )}
                            {preEstDone && canApproveManager && !canApproveFinal && (e.status === "COMPLETED" || e.status === "SUBMITTED") && (
                              <button type="button" onClick={() => { setEstMenuId(null); patch({ entity: "estimation_approve", id: e.id, stage: "MANAGER" }, "Approved, waiting for the final approval"); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-700 hover:bg-slate-100">
                                <Check className="h-3.5 w-3.5" /> Mgr Approve
                              </button>
                            )}
                            {preEstDone && canApproveFinal && e.status === "MANAGER_APPROVED" && (
                              <button type="button" onClick={() => { setEstMenuId(null); patch({ entity: "estimation_approve", id: e.id, stage: "GENERAL_MANAGER" }, "GM approved — ready for quotation"); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-700 hover:bg-slate-100">
                                <Check className="h-3.5 w-3.5" /> GM Approve
                              </button>
                            )}
                            {preEstDone && (e.status === "MANAGER_APPROVED" ? canApproveFinal : canApproveManager) && ["COMPLETED", "SUBMITTED", "MANAGER_APPROVED"].includes(e.status) && (
                              <button type="button" onClick={() => { setEstMenuId(null); setRejectModal({ entity: "estimation_reject", id: e.id, stage: e.status === "MANAGER_APPROVED" ? "GENERAL_MANAGER" : "MANAGER", label: e.estNo, reason: "" }); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-rose-600 hover:bg-rose-50">
                                <XCircle className="h-3.5 w-3.5" /> Return
                              </button>
                            )}
                            {canDelete && (
                              <button type="button" onClick={() => { setEstMenuId(null); setConfirm({ entity: "estimation", id: e.id, label: e.estNo }); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-rose-600 hover:bg-rose-50">
                                <Trash2 className="h-3.5 w-3.5" /> Delete
                              </button>
                            )}
                          </div>
                        )}
                        </div>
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

      {tab === "report_creation" && (() => {
        const submittedReports = (data.inspections || []).filter((i: any) =>
          ["COMPLETED", "REPORT_CREATED", "REPORT_VERIFIED", "VERIFIED"].includes(i.status) || i.findings || i.measurements || i.voiceNoteUrl,
        );
        return (
          <Card className="p-4 space-y-4 overflow-x-auto">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Report Creation — Review Site Inspection &amp; Upload External Report</h3>
              <p className="text-[11px] text-slate-500">Review site measurements, conditions, and voice notes, upload external report PDF/Doc, then proceed to BOR.</p>
            </div>
            {submittedReports.length === 0 ? (
              <EmptyState title="No submitted site inspection reports yet" />
            ) : (
              <div className="space-y-3">
                {submittedReports.map((i: any) => (
                  <div key={i.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-brand-700">{i.enquiry?.inquiryNo}</span>
                          <span className="font-semibold text-slate-900">{i.enquiry?.companyName}</span>
                          <Badge status={i.status} />
                          <span className="text-[11px] text-slate-500">Inspector: {i.inspectorName}</span>
                        </div>
                        <JobCode id={i.id} className="max-w-none" />
                        <div className="text-slate-600">{i.findings || i.enquiry?.scopeOfWorks || "—"}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setViewInspectionId(i.id)}><Eye className="h-3.5 w-3.5" /> View Details</Button>
                        <DocumentButtons type="site-report" id={i.id} number={i.enquiry?.inquiryNo || ""} label="Print report" />
                        {i.externalReportName && (
                          <Button size="sm" variant="secondary" onClick={() => openDocPreview(i.externalReportName, "External Report", undefined, i.externalReportUrl)}><FileText className="h-3.5 w-3.5" /> Preview Report</Button>
                        )}
                        {canApprove && i.externalReportName && i.status !== "REPORT_VERIFIED" && (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={async () => {
                              const res = await patch({ entity: "inspection_update", id: i.id, status: "REPORT_VERIFIED" }, "Report verified & BOR synced automatically");
                              if (res) {
                                setTab("bor");
                              }
                            }}
                          >
                            <Check className="h-3.5 w-3.5" /> Verify
                          </Button>
                        )}
                        {canEdit && i.status === "REPORT_VERIFIED" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => patch({ entity: "inspection_update", id: i.id, status: "REPORT_CREATED" }, "Report reopened for revision")}
                          >
                            <RefreshCcw className="h-3.5 w-3.5" /> Revise
                          </Button>
                        )}
                        {!i.externalReportName && (
                          <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800">
                            Upload report to verify
                          </span>
                        )}
                      </div>
                    </div>

                    <EnquiryDetails enquiry={enquiryOf(i)} openDoc={openDocPreview} folded />

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5">
                      <div><span className="text-[10px] font-semibold uppercase text-slate-400">Measurements</span><div className="mt-0.5 text-slate-700">{i.measurements || "—"}</div></div>
                      <div><span className="text-[10px] font-semibold uppercase text-slate-400">Site Conditions</span><div className="mt-0.5 text-slate-700">{i.siteConditions || "—"}</div></div>
                      <div><span className="text-[10px] font-semibold uppercase text-slate-400">Requirements</span><div className="mt-0.5 text-slate-700">{i.requirements || "—"}</div></div>
                    </div>

                    {(i.voiceNoteUrl || i.voiceTranscriptEn || i.voiceTranscriptNative) && (
                      <div className="rounded-lg border border-sky-200 bg-sky-50/50 p-2.5 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold uppercase text-sky-700">Voice Note ({String(i.voiceNoteLang || "en").toUpperCase()} → English)</span>
                          {i.voiceNoteUrl && <audio controls src={i.voiceNoteUrl} className="h-7 max-w-xs" />}
                        </div>
                        {i.voiceTranscriptNative && <div className="text-[11px] text-slate-500"><strong>Native:</strong> {i.voiceTranscriptNative}</div>}
                        {(i.voiceTranscriptEn || i.voiceNotesTranscript) && <div className="text-[11px] text-slate-800"><strong>English:</strong> {i.voiceTranscriptEn || i.voiceNotesTranscript}</div>}
                      </div>
                    )}

                    {canEdit && (
                      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-2.5">
                        <label className="text-[11px] font-semibold text-slate-600">Upload External Report (PDF / DOCX / Image):</label>
                        <input
                          type="file"
                          accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                          className="text-[11px]"
                          onChange={async (e) => {
                            const { names, docs } = await uploadFilesToServer(e.target.files);
                            if (names) {
                              await patch(
                                {
                                  entity: "inspection_update",
                                  id: i.id,
                                  externalReportName: docs[0]?.name || names,
                                  externalReportUrl: docs[0]?.url || "",
                                  status: "REPORT_CREATED",
                                },
                                "External report uploaded",
                              );
                            }
                          }}
                        />
                        {i.externalReportName && (
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700">
              <button type="button" onClick={() => openDocPreview(i.externalReportName, "External Report", undefined, i.externalReportUrl)} className="hover:underline">{i.externalReportName}</button>
              <button type="button" aria-label="Remove external report" onClick={() => patch({ entity: "inspection_update", id: i.id, externalReportName: "", externalReportUrl: "" }, "External report removed")} className="ml-0.5 text-emerald-700 hover:text-rose-600"><X className="h-3 w-3" /></button>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        );
      })()}

      {tab === "bor" && (
        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">BOR — Bill of Requirements</h3>
              <p className="text-[11px] text-slate-500">Fill in the items and save, then verify. A verified BOR opens in Pre-Estimation, where the supplier quotes are compared.</p>
            </div>
            {canCreate && (
              <Button
                size="sm"
                onClick={() =>
                  setBorModal({
                    enquiryId: "",
                    inspectionId: "",
                    companyName: "",
                    projectTitle: "",
                    scopeOfWorks: "",
                    notes: "",
                    lines: [emptyBorLine()],
                  })
                }
              >
                <Plus className="h-3.5 w-3.5" /> New BOR
              </Button>
            )}
          </div>
          {(data.bors || []).length === 0 ? (
            <EmptyState title="No Bill of Requirements (BOR) created yet" />
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <th className="py-2 pr-3">BOR No</th>
                  <th className="py-2 pr-3">Company</th>
                  <th className="py-2 pr-3">Project / Scope</th>
                  <th className="py-2 pr-3">Items</th>
                  <th className="py-2 pr-3">Total Value</th>
                  <th className="py-2 pr-3">Rev</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data.bors || []).map((b: any) => (
                  <tr key={b.id}>
                    <td className="py-2.5 pr-3 font-mono font-bold text-brand-700">{b.borNo}<JobCode id={b.id} /></td>
                    <td className="py-2.5 pr-3 font-semibold">{b.companyName}<div className="text-[10px] text-slate-400">{b.enquiry?.inquiryNo || ""}</div></td>
                    <td className="py-2.5 pr-3 max-w-xs truncate text-slate-600">{b.projectTitle || "—"}</td>
                    <td className="py-2.5 pr-3">{(b.lines || []).length}</td>
                    <td className="py-2.5 pr-3 font-mono font-bold">{formatMoney(b.totalAmount || 0, "AED")}</td>
                    <td className="py-2.5 pr-3">Rev {b.revision || 1}</td>
                    <td className="py-2.5 pr-3"><Badge status={b.status} label={{ FILL: b.status === "REVISED" ? "Revised" : "To fill in", VERIFY: "To verify", REVISE: "Verified" }[borStep(b)]} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {canEdit && borStep(b) === "FILL" && <Button size="sm" onClick={() => openBor(b)}><Pencil className="h-3 w-3" /> Fill details</Button>}
                        {canEdit && borStep(b) === "VERIFY" && <Button size="sm" variant="secondary" onClick={() => openBor(b)}><Pencil className="h-3 w-3" /> Edit</Button>}
                        {canEdit && borStep(b) === "REVISE" && (
                          <Button size="sm" variant="secondary" onClick={() => patch({ entity: "bor", id: b.id, action: "REVISE" }, `${b.borNo} is open again. Change the details and save, then verify.`)}><RefreshCcw className="h-3 w-3" /> Revise</Button>
                        )}
                        {canEdit && borStep(b) === "VERIFY" && (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={async () => {
                              const res = await patch({ entity: "bor", id: b.id, action: "FINALIZE" }, `${b.borNo} verified and moved to Pre-Estimation`);
                              if (res && canSeeCrmPanel("estimations")) {
                                setTab("estimations");
                                if (res.estimation?.id) setPreEstId(res.estimation.id);
                              }
                            }}
                          >
                            <Check className="h-3 w-3" /> Verify
                          </Button>
                        )}
                        {canDelete && (
                          <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setConfirm({ entity: "bor", id: b.id, label: b.borNo })}><Trash2 className="h-3.5 w-3.5" /></Button>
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

      <Modal
        open={!!preEstId}
        onClose={() => { setPreEstId(null); setSmartPaste(null); }}
        title="Pre-Est — Multi-Supplier Quote Matrix"
        maxWidth="max-w-6xl"
      >
        {(() => {
          const est = (data.estimations || []).find((x: any) => x.id === preEstId);
          if (!est) return null;
          const linkedBor = (data.bors || []).find((b: any) => b.id === est.borId);
          const borLines: any[] = linkedBor?.lines?.length ? linkedBor.lines : (est.lines || []);
          const existingVqs: any[] = Array.isArray(est.vendorQuotes) ? est.vendorQuotes : [];

          const parseVqNotes = (notesStr?: string | null): Record<number, string> => {
            if (!notesStr) return {};
            try {
              const parsed = JSON.parse(notesStr);
              if (parsed && typeof parsed.itemPrices === "object") return parsed.itemPrices;
            } catch {
              // ignore non-json notes
            }
            return {};
          };

          const rows: any[] = preEstQuotes[est.id] || existingVqs.map((vq: any) => ({
            vendorId: vq?.vendorId || "",
            vendorName: vq?.vendorName || "",
            quoteValue: vq?.quoteValue !== undefined ? String(vq.quoteValue) : "",
            quotationDocName: vq?.quotationDocName || "",
            quotationDocUrl: vq?.quotationDocUrl || "",
            itemPrices: parseVqNotes(vq?.notes),
            ...vqDetails(vq),
          }));

          const setRows = (nextRows: any[]) => setPreEstQuotes((prev) => ({ ...prev, [est.id]: nextRows }));
          const updateRow = (idx: number, patchObj: Record<string, any>) => {
            const next = [...rows];
            next[idx] = { ...next[idx], ...patchObj };
            setRows(next);
          };
          const updateItemPrice = (vendorIdx: number, itemIdx: number, val: string) => {
            const curPrices = { ...(rows[vendorIdx]?.itemPrices || {}) };
            if (val === "" || Number(val) <= 0) delete curPrices[itemIdx];
            else curPrices[itemIdx] = val;
            const itemSum = Object.values(curPrices).reduce((s: number, v: any) => s + (Number(v) || 0), 0);
            updateRow(vendorIdx, {
              itemPrices: curPrices,
              ...(itemSum > 0 ? { quoteValue: String(Math.round(itemSum * 100) / 100) } : {}),
            });
          };

          // Compute per-item best (lowest) vendor & optimal split total
          const itemWinners = borLines.map((ln: any, itemIdx: number) => {
            let bestVendorIdx = -1;
            let bestPrice = Infinity;
            rows.forEach((vq, vIdx) => {
              if (!String(vq.vendorName || "").trim()) return;
              const p = Number(vq.itemPrices?.[itemIdx] ?? 0);
              if (p > 0 && p < bestPrice) {
                bestPrice = p;
                bestVendorIdx = vIdx;
              }
            });
            return {
              itemIdx,
              itemName: ln.itemName || ln.description || `Item ${itemIdx + 1}`,
              bestVendorIdx,
              bestVendorName: bestVendorIdx >= 0 ? rows[bestVendorIdx].vendorName : "",
              bestPrice: bestVendorIdx >= 0 ? bestPrice : 0,
            };
          });

          const optimalItemTotal = Math.round(itemWinners.reduce((s, w) => s + w.bestPrice, 0) * 100) / 100;
          const coveredItemCount = itemWinners.filter((w) => w.bestVendorIdx >= 0).length;
          const activeVendors = rows.filter((r) => String(r.vendorName || "").trim().length > 0 && (Number(r.quoteValue) > 0 || Object.keys(r.itemPrices || {}).length > 0 || r.remarksOnly || String(r.remarks || "").trim().length > 0));
          const canVerify = activeVendors.length >= 1 && (coveredItemCount > 0 || activeVendors.some((r) => Number(r.quoteValue) > 0 || r.remarksOnly || String(r.remarks || "").trim().length > 0));
          const isRanked = existingVqs.length > 0;

          return (
            <div data-draft-scope className="space-y-4 text-xs">
              {/* Project Header + Actions */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-brand-700">{est.estNo}</span>
                    <JobCode id={est.id} className="max-w-none" />
                    {linkedBor?.borNo && <Badge label={`BOR: ${linkedBor.borNo}`} />}
                    {est.enquiry?.inquiryNo && <Badge label={est.enquiry.inquiryNo} />}
                    <Badge
                      label={isRanked ? `SAVED (${existingVqs.length} SUPPLIERS)` : `${activeVendors.length} SUPPLIERS READY`}
                      className={isRanked ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-amber-50 text-amber-800 border-amber-200"}
                    />
                  </div>
                  <div className="text-sm font-bold text-slate-900">{est.companyName}</div>
                  <div className="text-slate-600">{linkedBor?.projectTitle || est.scopeSummary || "Project Requirements"}</div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      downloadCsv(
                        `${linkedBor?.borNo || est.estNo}-RFQ.csv`,
                        ["#", "Category", "Item Name", "Unit", "Qty", "Duration", "Supplier Price"],
                        borLines.map((ln: any, i: number) => [
                          i + 1,
                          ln.description || ln.head || "PURCHASE",
                          ln.itemName || ln.description || "",
                          ln.unit || "NOS",
                          Number(ln.qty || 1),
                          ln.notes || ln.duration || "",
                          "",
                        ]),
                      )
                    }
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" /> Download RFQ Sheet
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      await load();
                      setPreEstQuotes((prev) => {
                        const next = { ...prev };
                        delete next[est.id];
                        return next;
                      });
                      const links = await apiFetch(`/api/v1/rfq-links?estimationId=${encodeURIComponent(est.id)}`);
                      setRfqLinks(Array.isArray(links) ? links : []);
                      setFeedback({ type: "success", text: "Refreshed supplier quotes & RFQ links." });
                    }}
                  >
                    <RefreshCcw className="h-3.5 w-3.5" /> Refresh
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setRfqShareOpen((v) => !v)}
                  >
                    <Send className="h-3.5 w-3.5" /> Send RFQ Link
                  </Button>
                  <Button
                    size="sm"
                    onClick={() =>
                      setSupplierQuoteModal({
                        estId: est.id,
                        slotIdx: null,
                        draft: { vendorId: "", vendorName: "", quoteValue: "", quotationDocName: "", quotationDocUrl: "", itemPrices: {} },
                        pasteText: "",
                      })
                    }
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Supplier Quote
                  </Button>
                </div>
              </div>

              {/* Supplier Self-Service RFQ Link & 6-Digit Passcode Drawer */}
              {rfqShareOpen && (
                <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-teal-900">
                      Share Unique Supplier RFQ Link (6-Digit Passcode + Expiry — Supplier Fills &amp; Edits Directly)
                    </span>
      <button type="button" onClick={() => setRfqShareOpen(false)} className="text-slate-400 hover:text-slate-700">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <div className="sm:col-span-5">
                      <Select
                        value={rfqDraft.vendorId}
                        onChange={(e) => {
                          const v = (data.vendors || []).find((x: any) => x.id === e.target.value);
                          setRfqDraft((p) => ({ ...p, vendorId: e.target.value, supplierName: v?.name || "" }));
                        }}
                      >
                        <option value="">Select Supplier...</option>
                        {(data.vendors || []).map((v: any) => (
                          <option key={v.id} value={v.id}>{v.name} ({v.vendorType})</option>
                        ))}
                      </Select>
                    </div>
                    <div className="sm:col-span-3">
                      <Input
                        placeholder="Or type supplier name..."
                        value={rfqDraft.supplierName}
                        onChange={(e) => setRfqDraft((p) => ({ ...p, supplierName: e.target.value }))}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Select
                        value={String(rfqDraft.expiryHours)}
                        onChange={(e) => setRfqDraft((p) => ({ ...p, expiryHours: Number(e.target.value) || 48 }))}
                      >
                        <option value="24">Expires 24h</option>
                        <option value="48">Expires 48h</option>
                        <option value="72">Expires 72h</option>
                        <option value="168">Expires 7 Days</option>
                      </Select>
                    </div>
                    <div className="sm:col-span-2">
                      <Button
                        type="button"
                        size="sm"
                        className="w-full"
                        disabled={busy || !rfqDraft.supplierName.trim()}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            const created = await apiFetch("/api/v1/rfq-links", {
                              method: "POST",
                              body: JSON.stringify({
                                estimationId: est.id,
                                vendorId: rfqDraft.vendorId || undefined,
                                supplierName: rfqDraft.supplierName.trim(),
                                expiryHours: rfqDraft.expiryHours,
                              }),
                            });
                            setRfqLinks((prev) => [created, ...prev]);
                            setRfqDraft({ vendorId: "", supplierName: "", expiryHours: 48 });
                            setFeedback({ type: "success", text: `RFQ link created for ${created.supplierName} (Passcode: ${created.passcode})` });
                          } catch (err) {
                            setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to create link" });
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        Generate Link
                      </Button>
                    </div>
                  </div>

                  {rfqLinks.length > 0 && (
                    <div className="space-y-1.5">
                      {rfqLinks.map((lk: any) => {
                        const nowMs = Date.now();
                        const isExpired = nowMs > new Date(lk.expiresAt).getTime();
                        const isOver4Hrs = !lk.submittedAt && (nowMs - new Date(lk.createdAt).getTime()) >= 4 * 3600 * 1000;
                        const statusLabel = isExpired
                          ? "Expired"
                          : lk.submittedAt
                            ? `Submitted (${formatMoney(lk.quoteValue || 0, est.currency || "AED")})`
                            : isOver4Hrs
                              ? "Not Submitted"
                              : "Active";
                        const statusCls = isExpired
                          ? "bg-rose-50 text-rose-700 border border-rose-200"
                          : lk.submittedAt
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : isOver4Hrs
                              ? "bg-orange-50 text-orange-700 border border-orange-200"
                              : "bg-amber-50 text-amber-800 border border-amber-200";
                        const shareUrl = typeof window !== "undefined" ? `${window.location.origin}/rfq/${lk.token}` : `/rfq/${lk.token}`;
                        return (
                          <div key={lk.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px]">
                            <span className="sm:col-span-3 font-semibold text-slate-900 truncate" title={lk.supplierName}>
                              {lk.supplierName}
                            </span>
                            <div className="sm:col-span-2">
                              <span className="inline-block rounded bg-teal-50 border border-teal-200 px-2 py-0.5 font-mono font-bold text-teal-800 whitespace-nowrap">
                                Passcode: {lk.passcode}
                              </span>
                            </div>
                            <div className="sm:col-span-2">
                              <span className={`inline-block rounded px-2 py-0.5 font-semibold whitespace-nowrap ${statusCls}`}>
                                {statusLabel}
                              </span>
                            </div>
                            <span className="sm:col-span-2 text-slate-500 whitespace-nowrap">
                              Expires {formatDate(lk.expiresAt)}
                            </span>
                            <div className="sm:col-span-3 flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  const msg = `RFQ for ${est.companyName} (${linkedBor?.borNo || est.estNo})\nLink: ${shareUrl}\n6-Digit Passcode: ${lk.passcode}\nExpires: ${new Date(lk.expiresAt).toLocaleString()}`;
                                  navigator.clipboard?.writeText(msg);
                                  setFeedback({ type: "success", text: `Copied link & passcode for ${lk.supplierName}` });
                                }}
                              >
                                Copy Link + Passcode
                              </Button>
                              <a
                                href={shareUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Eye className="h-3 w-3" /> Open
                              </a>
                <button
                                type="button"
                                title="Revoke RFQ Link"
                                onClick={async () => {
                                  await apiFetch(`/api/v1/rfq-links?id=${encodeURIComponent(lk.id)}`, { method: "DELETE" });
                                  setRfqLinks((prev) => prev.filter((x) => x.id !== lk.id));
                                }}
                                className="rounded p-1 text-rose-500 hover:bg-rose-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Compact Added Suppliers Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold uppercase text-slate-500">Suppliers ({rows.length}):</span>
                  {rows.length === 0 ? (
                    <span className="text-[11px] text-slate-400">No suppliers added yet — click &ldquo;+ Add Supplier Quote&rdquo; above.</span>
                  ) : (
                    rows.map((vq, idx) => (
                      <span key={idx} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700">
                        <span className="font-mono text-[10px] font-bold text-slate-400">S{idx + 1}</span>
                        <span className="font-semibold text-slate-900">{vq.vendorName || `Supplier #${idx + 1}`}</span>
                        {Number(vq.quoteValue) > 0 && (
                          <span className="font-mono text-emerald-700">({formatMoney(vq.quoteValue, "")})</span>
                        )}
                        {vq.quotationDocName && (
            <button type="button" title={`Preview ${vq.quotationDocName}`} onClick={() => openDocPreview(vq.quotationDocName, vq.vendorName || `Supplier ${idx + 1}`, undefined, vq.quotationDocUrl)} className="text-brand-700 hover:text-brand-900">
                            <Eye className="h-3 w-3" />
                          </button>
                        )}
          <button
                          type="button"
                          title="Edit Supplier Quote / Smart Fill"
                          onClick={() => setSupplierQuoteModal({ estId: est.id, slotIdx: idx, draft: { ...vq, itemPrices: { ...(vq.itemPrices || {}) } }, pasteText: "" })}
                          className="text-slate-500 hover:text-brand-700"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
          <button
                          type="button"
                          title="Remove supplier"
                          onClick={() => setRows(rows.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-rose-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))
                  )}
                </div>
                {optimalItemTotal > 0 && (
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                    Optimal Split Total ({coveredItemCount}/{borLines.length} items): {formatMoney(optimalItemTotal, est.currency || "AED")}
                  </span>
                )}
              </div>

              {/* Item-Wise Multi-Vendor Comparison Matrix */}
              <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase text-slate-500">
                      <th className="py-2 px-2.5">#</th>
                      <th className="py-2 px-2.5">Item / Category</th>
                      <th className="py-2 px-2.5 whitespace-nowrap">Unit · Qty · Dur</th>
                      {rows.map((vq, vIdx) => (
                        <th key={vIdx} className="py-2 px-2 min-w-[125px]">
                          {vq.vendorName || `Supplier #${vIdx + 1}`}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {borLines.map((ln: any, itemIdx: number) => {
                      const winner = itemWinners[itemIdx];
                      return (
                        <tr key={itemIdx}>
                          <td className="py-2 px-2.5 text-slate-400">{itemIdx + 1}</td>
                          <td className="py-2 px-2.5">
                            <div className="font-semibold text-slate-800">{ln.itemName || ln.description}</div>
                            <div className="text-[10px] text-slate-400">{ln.description || ln.head || "PURCHASE"}</div>
                          </td>
                          <td className="py-2 px-2.5 whitespace-nowrap text-slate-600">
                            {Number(ln.qty || 1)} {ln.unit || "NOS"}{ln.notes || ln.duration ? ` · ${ln.notes || ln.duration}` : ""}
                          </td>
                          {rows.map((vq, vIdx) => {
                            const val = vq.itemPrices?.[itemIdx] ?? "";
                            const isBest = winner.bestVendorIdx === vIdx && Number(val) > 0;
                            return (
                              <td key={vIdx} className={`py-1.5 px-2 ${isBest ? "bg-emerald-50/70" : ""}`}>
                                <Input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  placeholder="—"
                                  className={isBest ? "border-emerald-400 font-semibold text-emerald-800" : ""}
                                  value={val}
                                  onChange={(e) => updateItemPrice(vIdx, itemIdx, e.target.value)}
                                />
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Bottom Pre-Est Remarks + Special Submit with Remarks Only */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700">Pre-Est Remarks (Optional)</span>
                  <span className="text-[11px] text-slate-500">Use &ldquo;Submit with Remarks Only&rdquo; if supplier quotes are attached or noted without item prices.</span>
                </div>
                <Textarea
                  rows={2}
                  placeholder="Enter overall Pre-Est remarks, supplier conditions, or justification..."
                  value={preEstRemarks[est.id] ?? ""}
                  onChange={(e) => setPreEstRemarks((prev) => ({ ...prev, [est.id]: e.target.value }))}
                />
              </div>

              <FormDraft id={`supplier-comparison-${est.id}`} value={{ quotes: preEstQuotes[est.id], remarks: preEstRemarks[est.id] }} onChange={(v) => { setPreEstQuotes((prev) => ({ ...prev, [est.id]: v.quotes && [...v.quotes, ...rows.filter((r) => !v.quotes.some((x: any) => x.vendorName === r.vendorName))] })); setPreEstRemarks((prev) => ({ ...prev, [est.id]: v.remarks })); }} />
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <span className="text-[11px] text-slate-500">
                  {optimalItemTotal > 0
                    ? `Optimal split total ${formatMoney(optimalItemTotal, est.currency || "AED")} across ${coveredItemCount}/${borLines.length} items will sync to Estimation.`
                    : "Enter item prices, or add supplier remarks & click Submit with Remarks Only."}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => { setPreEstId(null); setSmartPaste(null); }}>
                    Close
                  </Button>
                  <Button
                    data-draft-send
                    size="sm"
                    disabled={busy || (!canVerify && activeVendors.length > 0)}
                    onClick={async () => {
                      const remarksText = (preEstRemarks[est.id] || "").trim();
                      const payloadQuotes = activeVendors.length > 0
                        ? activeVendors.map((vq) => ({
                            vendorId: vq.vendorId,
                            vendorName: vq.vendorName,
                            vendorPhone: vq.pocPhone || vq.vendorPhone || "",
                            vendorEmail: vq.pocEmail || vq.vendorEmail || "",
                            quoteValue: Number(vq.quoteValue) || 0,
                            quotationDocName: vq.quotationDocName || "",
                            quotationDocUrl: vq.quotationDocUrl || "",
                            notes: JSON.stringify({
                              itemPrices: vq.itemPrices || {},
                              passedItems: vq.passedItems || {},
                              pocName: vq.pocName || "",
                              remarks: vq.remarks || remarksText,
                              validUntil: vq.validUntil || undefined,
                              quotedCount: Object.keys(vq.itemPrices || {}).length,
                              totalItems: borLines.length,
                            }),
                          }))
                        : [
                            {
                              vendorName: remarksText ? "Remarks Only" : "Direct / No Supplier",
                              quoteValue: 0,
                              notes: JSON.stringify({ remarks: remarksText, noSupplier: true }),
                            },
                          ];

                      const syncedLines = borLines.map((ln: any, itemIdx: number) => {
                        const qty = Number(ln.qty || 1) || 1;
                        const durRaw = String(ln.notes || ln.duration || "").trim().split(/\s+/)[0];
                        const dur = durRaw && !Number.isNaN(Number(durRaw)) && Number(durRaw) > 0 ? Number(durRaw) : 1;
                        const bestLineTotal = itemWinners[itemIdx]?.bestPrice || 0;
                        const unitCost = bestLineTotal > 0
                          ? Math.round((bestLineTotal / (qty * dur)) * 100) / 100
                          : Number(ln.unitCost ?? ln.unitPrice ?? 0);
                        return {
                          head: ln.description || ln.head || "PURCHASE",
                          description: ln.itemName || ln.description || `Item ${itemIdx + 1}`,
                          unit: ln.unit || "NOS",
                          duration: ln.notes || ln.duration || "",
                          qty,
                          unitCost,
                        };
                      });

                      const res = await patch(
                        {
                          entity: "estimation",
                          id: est.id,
                          lines: syncedLines,
                          purchaseTotal: optimalItemTotal > 0 ? optimalItemTotal : est.purchaseTotal,
                          labourTotal: est.labourTotal,
                          overheadTotal: est.overheadTotal,
                          miscTotal: est.miscTotal,
                          notes: remarksText ? `Pre-Est Remarks: ${remarksText}` : est.notes,
                          vendorQuotes: payloadQuotes,
                          optimalTotal: optimalItemTotal > 0 ? optimalItemTotal : undefined,
                          syncRankedLowest: activeVendors.length > 0,
                          skipBorSync: true,
                        },
                        activeVendors.length > 0
                          ? `${est.estNo}: ${payloadQuotes.length} suppliers saved — lowest cost (${formatMoney(optimalItemTotal || activeVendors[0]?.quoteValue || 0, est.currency || "AED")}) synced to Estimation`
                          : `${est.estNo}: Pre-Est verified — Estimation unlocked`,
                      );
                      if (res) {
                        setPreEstId(null);
                        setSmartPaste(null);
                        setTab("estimations");
                      }
                    }}
                  >
                    <Check className="h-3.5 w-3.5" /> Verify &amp; Sync → Estimation
                  </Button>
                </div>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* BOR CREATE / EDIT MODAL */}
      <Modal open={Boolean(borModal)} onClose={() => setBorModal(null)} title={borModal?.id ? `Edit ${borModal.borNo}` : "New Bill of Requirements (BOR)"} maxWidth="max-w-4xl">
        {borModal && (
          <form
            className="space-y-4 text-xs"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              // Offers saved with older BORs stay as they are and go to Pre-Estimation when it is verified.
              const { supplierOffers: _offers, enquiry: _enquiry, ...bor } = borModal;
              try {
                if (borModal.id) {
                  await apiFetch("/api/v1/crm", { method: "PATCH", body: JSON.stringify({ entity: "bor", ...bor }) });
                  setFeedback({ type: "success", text: `${borModal.borNo} saved. Verify it to move it to Pre-Estimation.` });
                } else {
                  await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "bor", ...bor }) });
                  setFeedback({ type: "success", text: "BOR saved. Verify it to move it to Pre-Estimation." });
                }
                setBorModal(null);
                setTab("bor");
                await load();
              } catch (err) {
                setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to save BOR" });
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Enquiry" required>
                <Select
                  required
                  disabled={Boolean(borModal.id)}
                  value={borModal.enquiryId || ""}
                  onChange={(e) => {
                    const enq = (data.enquiries || []).find((x: any) => x.id === e.target.value);
                    setBorModal({
                      ...borModal,
                      enquiryId: e.target.value,
                      companyName: enq?.companyName || borModal.companyName,
                      scopeOfWorks: enquiryScope(enq) || borModal.scopeOfWorks,
                      projectTitle: followTitle(enq?.projectTitle, enq?.scopeOfWorks, enquiryScope(enq)) || borModal.projectTitle,
                    });
                  }}
                >
                  <option value="">Select</option>
                  {(data.enquiries || []).map((enq: any) => (
                    <option key={enq.id} value={enq.id}>{enq.inquiryNo} — {enq.companyName}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Company Name" required>
                <Input required value={borModal.companyName || ""} onChange={(e) => setBorModal({ ...borModal, companyName: e.target.value })} />
              </Field>
              <Field label="Project Title">
                <Input value={borModal.projectTitle || ""} onChange={(e) => setBorModal({ ...borModal, projectTitle: e.target.value })} />
              </Field>
            </div>
            <Field label="Scope of Work">
              <Textarea rows={3} value={borModal.scopeOfWorks || ""} onChange={(e) => setBorModal({ ...borModal, scopeOfWorks: e.target.value, projectTitle: followTitle(borModal.projectTitle, borModal.scopeOfWorks, e.target.value) })} />
            </Field>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex flex-wrap items-center gap-3"><span className="font-semibold uppercase text-slate-500">Requirement Items</span><DecimalsBox decimals={decimalQty(`bor-${borModal.id || "new"}`, borModal.lines)} /></span>
                <span className="hidden text-[11px] text-slate-400 sm:inline">Enter: next field (new row on Duration) · Arrows: move left/right/up/down</span>
              </div>
              <div className="grid grid-cols-12 gap-2 px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <span className="col-span-2">Category</span>
                <span className="col-span-3">Item Name</span>
                <span className="col-span-2">Unit</span>
                <span className="col-span-1">Qty</span>
                <span className="col-span-3">Duration (Hrs / Days / Mons)</span>
                <span className="col-span-1 text-center">Actions</span>
              </div>
              <div className="space-y-2">
                {(borModal.lines || []).map((ln: any, idx: number) => {
                  const focusCell = (r: number, c: number) => {
                    const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-bor-cell="${r}-${c}"]`);
                    el?.focus();
                    if (el && "select" in el) (el as HTMLInputElement).select?.();
                  };
                  const insertRowBelow = () => {
                    const next = [...(borModal.lines || [])];
                    next.splice(idx + 1, 0, emptyBorLine());
                    setBorModal({ ...borModal, lines: next });
                    setTimeout(() => focusCell(idx + 1, 0), 20);
                  };
                  const onCellKeyDown = (col: number) => (e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
                    const totalRows = (borModal.lines || []).length;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (col < 4) {
                        focusCell(idx, col + 1);
                      } else if (idx === totalRows - 1) {
                        insertRowBelow();
                      } else {
                        focusCell(idx + 1, 0);
                      }
                      return;
                    }
                    if (e.key === "ArrowRight") {
                      const inp = e.currentTarget as HTMLInputElement;
                      const atEnd = inp.tagName === "SELECT" || inp.type === "number" || (inp.selectionStart !== null && inp.selectionStart === inp.value.length && inp.selectionEnd === inp.value.length);
                      if (atEnd && col < 4) {
                        e.preventDefault();
                        focusCell(idx, col + 1);
                      }
                      return;
                    }
                    if (e.key === "ArrowLeft") {
                      const inp = e.currentTarget as HTMLInputElement;
                      const atStart = inp.tagName === "SELECT" || inp.type === "number" || (inp.selectionStart !== null && inp.selectionStart === 0 && inp.selectionEnd === 0);
                      if (atStart && col > 0) {
                        e.preventDefault();
                        focusCell(idx, col - 1);
                      }
                      return;
                    }
                    if (e.key === "ArrowDown" && e.currentTarget.tagName !== "SELECT") {
                      e.preventDefault();
                      if (idx + 1 < totalRows) focusCell(idx + 1, col);
                      return;
                    }
                    if (e.key === "ArrowUp" && e.currentTarget.tagName !== "SELECT") {
                      e.preventDefault();
                      if (idx - 1 >= 0) focusCell(idx - 1, col);
                    }
                  };
                  const { value: durVal, unit: durUnit } = durationOf(ln.notes);
                  return (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center rounded-lg border border-slate-200 bg-slate-50/50 p-2">
                      <Select
                        data-bor-cell={`${idx}-0`}
                        aria-label="Category"
                        className="col-span-2"
                        required
                        value={ln.description || ""}
                        onKeyDown={onCellKeyDown(0)}
                        onChange={(e) => { const next = [...borModal.lines]; next[idx] = { ...ln, description: e.target.value }; setBorModal({ ...borModal, lines: next }); }}
                      >
                        <option value="">Select</option>
                        <option value="PURCHASE">Purchase</option>
                        <option value="MATERIAL">Material</option>
                        <option value="LABOUR">Labour</option>
                        <option value="OVERHEAD">Overhead</option>
                        <option value="RENTAL">Rental</option>
                        <option value="TRANSPORTATION">Transport</option>
                        <option value="FINISHING">Finishing</option>
                        <option value="CIVIL">Civil</option>
                        <option value="MISC">Misc</option>
                      </Select>
                      <Input
                        data-bor-cell={`${idx}-1`}
                        list="crm-bor-items-list"
                        className="col-span-3"
                        placeholder="Item / Requirement (type to suggest or add new)"
                        required
                        value={ln.itemName || ""}
                        onKeyDown={onCellKeyDown(1)}
                        onChange={(e) => {
                          const val = e.target.value;
                          const matched = (data.itemCatalog || []).find(
                            (it: any) => String(it.name || "").toLowerCase() === val.trim().toLowerCase(),
                          );
                          const next = [...borModal.lines];
                          next[idx] = {
                            ...ln,
                            itemName: val,
                            ...(matched ? { description: matched.category || ln.description, unit: matched.unit || ln.unit } : {}),
                          };
                          setBorModal({ ...borModal, lines: next });
                        }}
                      />
                      <Input
                        data-bor-cell={`${idx}-2`}
                        className="col-span-2"
                        aria-label="Unit"
                        placeholder="Unit"
                        required
                        value={ln.unit || ""}
                        onKeyDown={onCellKeyDown(2)}
                        onChange={(e) => { const next = [...borModal.lines]; next[idx] = { ...ln, unit: e.target.value }; setBorModal({ ...borModal, lines: next }); }}
                      />
                      <QtyInput
                        data-bor-cell={`${idx}-3`}
                        decimals={decimalQty(`bor-${borModal.id || "new"}`, borModal.lines)}
                        aria-label="Quantity"
                        className="col-span-1"
                        required
                        value={ln.qty ?? ""}
                        onKeyDown={onCellKeyDown(3)}
                        onChange={(e) => { const next = [...borModal.lines]; next[idx] = { ...ln, qty: e.target.value }; setBorModal({ ...borModal, lines: next }); }}
                      />
                      <div className="col-span-3 flex items-center gap-1">
                        <Input
                          data-bor-cell={`${idx}-4`}
                          type="number"
                          step="0.1"
                          min="0"
                          placeholder="Duration"
                          required={Boolean(durUnit)}
                          value={durVal}
                          onKeyDown={onCellKeyDown(4)}
                          onChange={(e) => {
                            const v = e.target.value;
                            const next = [...borModal.lines];
                            next[idx] = { ...ln, notes: writeDuration(v, durUnit) };
                            setBorModal({ ...borModal, lines: next });
                          }}
                        />
                        <Select
                          aria-label="Hours, days or months"
                          className="w-24 shrink-0"
                          required={Boolean(durVal)}
                          value={durUnit}
                          onChange={(e) => {
                            const u = e.target.value;
                            const next = [...borModal.lines];
                            next[idx] = { ...ln, notes: writeDuration(durVal, u) };
                            setBorModal({ ...borModal, lines: next });
                          }}
                        >
                          <option value="">Select</option>
                          <option value="HRS">Hrs</option>
                          <option value="DAYS">Days</option>
                          <option value="MONS">Mons</option>
                        </Select>
                      </div>
                      <div className="col-span-1 flex items-center justify-center gap-1">
          <button type="button" title="Add item below" onClick={insertRowBelow} className="rounded p-0.5 text-brand-600 hover:bg-brand-50"><Plus className="h-3.5 w-3.5" /></button>
          <button type="button" title="Remove item" onClick={() => { const next = borModal.lines.filter((_: any, i: number) => i !== idx); setBorModal({ ...borModal, lines: next.length ? next : [emptyBorLine()] }); }} className="rounded p-0.5 text-rose-500 hover:bg-rose-50 hover:text-rose-700"><X className="h-3.5 w-3.5" /></button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <datalist id="crm-bor-items-list">
                {(data.itemCatalog || []).map((it: any) => (
                  <option key={it.key} value={it.name}>{it.category} · {it.unit}</option>
                ))}
              </datalist>
              <button
                type="button"
                onClick={() => {
                  const nextIdx = (borModal.lines || []).length;
                  setBorModal({ ...borModal, lines: [...(borModal.lines || []), emptyBorLine()] });
                  setTimeout(() => {
                    const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-bor-cell="${nextIdx}-0"]`);
                    el?.focus();
                  }, 20);
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/40 py-2 text-xs font-semibold text-slate-600 transition hover:border-brand-400 hover:bg-brand-50/40 hover:text-brand-700"
              >
                <Plus className="h-3.5 w-3.5" /> Add Item
              </button>
            </div>

            <Field label="Notes">
              <Textarea rows={2} value={borModal.notes || ""} onChange={(e) => setBorModal({ ...borModal, notes: e.target.value })} />
            </Field>
            <FormDraft id={`bor-${borModal.id || borModal.enquiryId || "new"}`} value={borModal} onChange={setBorModal} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setBorModal(null)}>Cancel</Button>
              <Button type="submit">{borModal.id ? "Save BOR" : "Create BOR"}</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* QUOTATIONS PORTFOLIO MODAL */}
      <Modal
        open={Boolean(viewQuotationId)}
        onClose={() => { setViewQuotationId(null); setPreviewQuoteFormat(null); }}
        title="Quotation Portfolio"
        maxWidth="max-w-5xl"
      >
      {viewQuotationId && (() => {
        const qt = (data.quotations || []).find((x: any) => x.id === viewQuotationId);
        if (!qt) return null;
        const savedFmt = qt.formatType === "CONCISE" ? "OVERVIEW" : qt.formatType === "DETAILED" ? "DETAILED_QUOTE" : qt.formatType || "OVERVIEW";
        const activeFmt = (previewQuoteFormat || savedFmt) as "OVERVIEW" | "FULL_QUOTE" | "DETAILED_QUOTE";
        const siblingQuotes: any[] = qt.estimationId
          ? (data.quotations || [])
              .filter((x: any) => x.estimationId === qt.estimationId)
              .sort((a: any, b: any) => {
                const aOverall = isOverallQuote(a) ? 0 : 1;
                const bOverall = isOverallQuote(b) ? 0 : 1;
                return aOverall - bOverall || String(a.quoteNo).localeCompare(String(b.quoteNo));
              })
          : [qt];
        return (
          <div className="space-y-4">
            <Card className="p-4 flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-base font-bold text-brand-700">{qt.quoteNo}</span>
                    <JobCode id={qt.id} className="max-w-none text-xs" />
                  <Badge label={`Rev ${qt.revision || 1}`} />
                  <Badge status={qt.approvalStatus} />
                  {supplierCopy(qt) && <Badge label="Supplier copy, print only" />}
                </div>
                <h2 className="text-lg font-bold text-slate-900">{qt.companyName}{qt.subject ? ` — ${qt.subject}` : ""}</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {canEdit && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const tpl = (data.quoteTemplates || [])[0] || { formatType: "OVERVIEW", title: "Standard Quotation Template" };
                      setEditingTemplate({ ...tpl });
                      setQuoteTemplatesOpen(true);
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit Template
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" /> Print / PDF</Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const rowsHtml = (qt.lines || [])
                      .map((l: any, idx: number) => `<tr><td>${idx + 1}</td><td>${l.description || ""}</td><td>${l.vendorName || ""}</td><td>${l.duration || ""}</td><td>${l.qty || 1}</td><td>${Number(l.unitPrice || 0).toFixed(2)}</td><td>${Number(l.totalAmount || 0).toFixed(2)}</td></tr>`)
                      .join("");
                    const docHtml = `<html><head><meta charset="utf-8"><title>${qt.quoteNo}</title></head><body style="font-family:Arial,sans-serif;font-size:12px;"><h2>${qt.companyName} — Commercial Quotation (${qt.quoteNo})</h2><p>${qt.subject || ""}</p><table border="1" cellspacing="0" cellpadding="6" width="100%"><thead><tr><th>#</th><th>Description</th><th>Vendor</th><th>Duration</th><th>Qty</th><th>Rate</th><th>Total</th></tr></thead><tbody>${rowsHtml}</tbody></table><h3>Subtotal: ${Number(qt.subtotal).toFixed(2)} | Tax: ${Number(qt.taxAmount).toFixed(2)} | Grand Total: ${Number(qt.grandTotal).toFixed(2)}</h3></body></html>`;
                    const blob = new Blob([docHtml], { type: "application/msword" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `${qt.quoteNo}.doc`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  <FileText className="h-3.5 w-3.5" /> Word (.doc)
                </Button>
                {canCreate && (
                  <Button size="sm" variant="secondary" onClick={async () => { await apiFetch("/api/v1/crm", { method: "POST", body: JSON.stringify({ entity: "quotation_revise", quotationId: qt.id }) }); await load(); setFeedback({ type: "success", text: `Created new revision from ${qt.quoteNo}` }); setViewQuotationId(null); }}><RefreshCcw className="h-3.5 w-3.5" /> Revise</Button>
                )}
                {canApprove && qt.approvalStatus !== "APPROVED" && <Button size="sm" onClick={() => patch({ entity: "quotation_status", id: qt.id, approvalStatus: "APPROVED" }, "Quotation approved")}>Approve</Button>}
                {canEdit && qt.approvalStatus === "APPROVED" && !supplierCopy(qt) && (
                  <Button size="sm" variant="secondary" onClick={() => setEmailModalQuote(qt)}><Send className="h-3.5 w-3.5" /> Send by Email</Button>
                )}
                {workOrderStep(qt)}
                {canDelete && (
                  <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" onClick={() => { setViewQuotationId(null); setConfirm({ entity: "quotation", id: qt.id, label: qt.quoteNo }); }}><Trash2 className="h-3.5 w-3.5" /></Button>
                )}
              </div>
            </Card>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2">
                {(() => {
                  const fmt = activeFmt;
                  const tpl = getQuoteTemplate(fmt);
                  const pageTheme = tpl?.pageTheme || "LIGHT";
                  const isDarkPage = pageTheme === "DARK";
                  const pageBgCls = pageTheme === "DARK"
                    ? "bg-slate-900 text-slate-100 border-slate-700"
                    : pageTheme === "SLATE"
                      ? "bg-slate-100 text-slate-900 border-slate-300"
                      : pageTheme === "WARM"
                        ? "bg-[#FAF8F5] text-slate-900 border-amber-200/70"
                        : "bg-white text-slate-900 border-slate-200";
                  const mutedTextCls = isDarkPage ? "text-slate-300" : "text-slate-600";
                  const subBoxCls = isDarkPage ? "border-slate-700 bg-slate-800/80 text-slate-200" : "border-slate-200 bg-slate-50/70 text-slate-700";
                  const headerAspectCls = tpl?.headerAspectRatio === "16:3" ? "aspect-[16/3]" : tpl?.headerAspectRatio === "8:1" ? "aspect-[8/1]" : tpl?.headerAspectRatio === "auto" ? "" : "aspect-[21/4]";
                  const footerAspectCls = tpl?.footerAspectRatio === "16:2" ? "aspect-[16/2]" : tpl?.footerAspectRatio === "auto" ? "" : "aspect-[21/2]";
                  const wmOpacity = typeof tpl?.watermarkOpacity === "number" ? tpl.watermarkOpacity : 0.1;

                  return (
                    <div
                      className={`relative mx-auto w-full max-w-[210mm] min-h-[297mm] rounded-xl border p-6 shadow-sm text-xs overflow-hidden print:shadow-none print:border-0 print:rounded-none ${pageBgCls}`}
                      style={{ pageBreakAfter: "auto" }}
                    >
                      {/* Background Watermark */}
                      {(tpl?.watermarkImageUrl || tpl?.watermarkText) && (
                        <div
                          className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden select-none"
                          style={{ opacity: wmOpacity }}
                        >
                          {tpl.watermarkImageUrl ? (
                            <img src={tpl.watermarkImageUrl} alt="Watermark" className="max-w-[65%] max-h-[65%] object-contain -rotate-12" />
                          ) : (
                            <span className="text-5xl font-black uppercase tracking-[0.25em] -rotate-30 text-current">
                              {tpl.watermarkText}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Repeating A4 Table Wrapper so Header & Footer appear on Page 2+ when printed */}
                      <table className="relative z-10 w-full border-collapse">
                        {tpl?.headerImageUrl && (
                          <thead className="table-header-group">
                            <tr>
                              <td className="pb-3">
                                <img
                                  src={tpl.headerImageUrl}
                                  alt="Company Header"
                                  className={`w-full rounded object-cover ${headerAspectCls}`}
                                />
                              </td>
                            </tr>
                          </thead>
                        )}
                        {tpl?.footerImageUrl && (
                          <tfoot className="table-footer-group">
                            <tr>
                              <td className="pt-4">
                                <img
                                  src={tpl.footerImageUrl}
                                  alt="Company Footer"
                                  className={`w-full rounded object-cover ${footerAspectCls}`}
                                />
                              </td>
                            </tr>
                          </tfoot>
                        )}
                        <tbody>
                          <tr>
                            <td className="space-y-4 align-top">
                              <div className={`flex justify-between border-b-2 pb-3 ${isDarkPage ? "border-slate-600" : "border-slate-800"}`}>
                                <div>
                                  <div className="text-base font-extrabold tracking-tight uppercase">
                                    {qt.companyName} — Commercial Quotation
                                  </div>
                                  <div className={`font-medium ${mutedTextCls}`}>{qt.subject || "Project Commercial Proposal"}</div>
                                  <div className={mutedTextCls}>Ref: {qt.quoteNo} (Rev {qt.revision || 1}) · Project: {qt.projectName || "—"} · Validity: {qt.validityDays || 30} days</div>
                                  {tpl?.headerNote && <div className={`mt-1 text-[11px] italic ${mutedTextCls}`}>{tpl.headerNote}</div>}
                                </div>
                                <div className="text-right whitespace-nowrap shrink-0 pl-4">
                                  <div className={`text-[11px] ${mutedTextCls}`}>Grand Total (A4 Fixed)</div>
                                  <div className={`text-base font-bold ${isDarkPage ? "text-teal-300" : "text-brand-700"}`}>{formatMoney(qt.grandTotal, "AED")}</div>
                                </div>
                              </div>

                              {(qt.lines || []).length > 0 && (() => {
                                const isOverallQt = isOverallQuote(qt);
                                const subjParts = String(qt.subject || "").split(" — ");
                                const fixedVendor = !isOverallQt && subjParts.length > 1 ? subjParts[subjParts.length - 1] : "";
                                const linkedEst = qt.estimationId ? (data.estimations || []).find((x: any) => x.id === qt.estimationId) : null;
                                const estSels = linkedEst ? parseEstSelections(linkedEst) : {};
                                const estLines: any[] = linkedEst?.lines || [];
                                const resolveLineVendor = (line: any, lineIdx: number) => {
                                  if (fixedVendor) return fixedVendor;
                                  const estIdx = estLines.findIndex((el: any) => String(el.description || "").toLowerCase() === String(line.description || "").toLowerCase());
                                  const sel = estSels[String(estIdx >= 0 ? estIdx : lineIdx)];
                                  if (sel?.vendorName) return sel.vendorName;
                                  const vqs: any[] = Array.isArray(linkedEst?.vendorQuotes) ? linkedEst.vendorQuotes : [];
                                  let bestV = "";
                                  let bestP = Infinity;
                                  for (const vq of vqs) {
                                    let pNotes: any = {};
                                    try { pNotes = JSON.parse(vq.notes || "{}"); } catch { pNotes = {}; }
                                    const p = Number(pNotes?.itemPrices?.[estIdx >= 0 ? estIdx : lineIdx] ?? 0);
                                    if (p > 0 && p < bestP) {
                                      bestP = p;
                                      bestV = vq.vendorName;
                                    }
                                  }
                                  return bestV || "—";
                                };
                                return (
                                <div>
                                  <div className="font-semibold mb-1">COMMERCIAL SCHEDULE</div>
                                  <table className="w-full text-left text-xs">
                                    <thead>
                                      <tr className={`border-b text-[11px] uppercase ${isDarkPage ? "border-slate-700 text-slate-300" : "border-slate-200 text-slate-500"}`}>
                                        <th className="py-1.5 pr-2">Description</th>
                                        <th className="no-print py-1.5 pr-2">Vendor</th>
                                        <th className="py-1.5 pr-2">Duration</th>
                                        <th className="py-1.5 pr-2">Qty</th>
                                        <th className="py-1.5 pr-2">Unit Rate</th>
                                        <th className="py-1.5 text-right">Total</th>
                                      </tr>
                                    </thead>
                                    <tbody className={`divide-y ${isDarkPage ? "divide-slate-800" : "divide-slate-100"}`}>
                                      {qt.lines.map((l: any, lIdx: number) => (
                                        <tr key={l.id} className="break-inside-avoid">
                                          <td className="py-2 pr-2 font-medium">{l.description}</td>
                                          <td className={`no-print py-2 pr-2 text-[11px] ${mutedTextCls}`}>{resolveLineVendor(l, lIdx)}</td>
                                          <td className="py-2 pr-2">{l.duration || "—"}</td>
                                          <td className="py-2 pr-2">{Number(l.qty)}</td>
                                          <td className="py-2 pr-2">{formatMoney(l.unitPrice, "")}</td>
                                          <td className="py-2 text-right font-bold">{formatMoney(l.totalAmount, "")}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                                );
                              })()}

                              <div className={`rounded border px-3 py-2 text-[11px] font-semibold italic ${subBoxCls}`}>
                                AMOUNT IN WORDS: {amountToWords(Number(qt.grandTotal || 0), "DIRHAMS")}
                              </div>

                              {qt.optionalOfferLines && (() => {
                                let optLines: Array<{ description: string; duration?: string; qty: number; unitPrice: number }> = [];
                                try { optLines = JSON.parse(qt.optionalOfferLines); } catch {}
                                if (!Array.isArray(optLines) || optLines.length === 0) return null;
                                return (
                                  <div className={`rounded-lg border p-3 space-y-2 ${subBoxCls}`}>
                                    <div className="font-bold uppercase text-[11px]">{qt.optionalOfferHeading || "OPTIONAL OFFER"}</div>
                                    <table className="w-full text-left border-collapse text-[11px]">
                                      <thead>
                                        <tr className={`border-b text-[10px] uppercase ${isDarkPage ? "border-slate-700 text-slate-400" : "border-slate-200 text-slate-500"}`}>
                                          <th className="py-1 pr-2">Description</th>
                                          <th className="py-1 pr-2">Duration</th>
                                          <th className="py-1 pr-2">Qty</th>
                                          <th className="py-1 pr-2">Rate</th>
                                          <th className="py-1 text-right">Total</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-200/40">
                                        {optLines.map((ol, oi) => (
                                          <tr key={oi}>
                                            <td className="py-1 pr-2">{ol.description}</td>
                                            <td className="py-1 pr-2">{ol.duration || "—"}</td>
                                            <td className="py-1 pr-2">{Number(ol.qty || 1)}</td>
                                            <td className="py-1 pr-2">{formatMoney(ol.unitPrice || 0, "")}</td>
                                            <td className="py-1 text-right font-semibold">{formatMoney(Number(ol.qty || 1) * Number(ol.unitPrice || 0), "")}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                );
                              })()}

                              <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t ${isDarkPage ? "border-slate-700" : "border-slate-100"}`}>
                                <div><div className="font-semibold">SCOPE INCLUDES</div><p className={`mt-0.5 whitespace-pre-wrap ${mutedTextCls}`}>{qt.scopeIncludes || "—"}</p></div>
                                <div><div className="font-semibold">SCOPE EXCLUDES</div><p className={`mt-0.5 whitespace-pre-wrap ${mutedTextCls}`}>{qt.scopeExcludes || "—"}</p></div>
                                {(() => {
                                  let drawingDocs: Array<{ name: string; url?: string }> = [];
                                  if (qt.refDrawings) {
                                    try {
                                      const parsed = JSON.parse(qt.refDrawings);
                                      if (Array.isArray(parsed)) drawingDocs = parsed;
                                    } catch {
                                      drawingDocs = String(qt.refDrawings).split(",").map((s) => ({ name: s.trim() })).filter((d) => d.name);
                                    }
                                  }
                                  if (drawingDocs.length === 0) return null;
                                  return (
                                    <div>
                                      <div className="font-semibold">REFERENCE DRAWINGS</div>
                                      <div className="mt-1 flex flex-wrap gap-1.5">
                                        {drawingDocs.map((d, dIdx) => (
                                          <button
                                            key={dIdx}
                                            type="button"
                                            onClick={() => openDocPreview(d.name, `Quotation ${qt.quoteNo} · Ref Drawing`, undefined, d.url)}
                                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-brand-700 hover:underline"
                                          >
                                            <Eye className="h-3 w-3" /> {d.name}
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  );
                                })()}
                                <div><div className="font-semibold">PAYMENT &amp; DELIVERY TERMS</div><p className={`mt-0.5 ${mutedTextCls}`}>{qt.paymentTerms || "—"} {qt.deliveryAssumptions ? `· ${qt.deliveryAssumptions}` : ""}</p></div>
                              </div>

                              {qt.termsConditions && (
                                <div className={`pt-2 border-t ${isDarkPage ? "border-slate-700" : "border-slate-100"}`}>
                                  <div className="font-semibold">Terms &amp; Conditions</div>
                                  <p className={`mt-0.5 whitespace-pre-wrap ${mutedTextCls}`}>{qt.termsConditions}</p>
                                </div>
                              )}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
              <div className="space-y-4 h-fit">
                {siblingQuotes.length > 1 && (
                  <Card className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase text-slate-500">Vendors &amp; Overall ({siblingQuotes.length})</span>
                      <span className="text-[10px] text-slate-400">Select to view</span>
                    </div>
                    <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
                      {siblingQuotes.map((sib: any) => {
                        const isOverall = isOverallQuote(sib);
                        const parts = String(sib.subject || "").split(" — ");
                        const label = isOverall ? "Overall Quotation (All Items)" : parts.length > 1 ? parts[parts.length - 1] : sib.quoteNo;
                        const active = sib.id === qt.id;
                        return (
                          <button
                            key={sib.id}
                            type="button"
                            onClick={() => setViewQuotationId(sib.id)}
                            className={`w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                              active
                                ? "border-slate-900 bg-slate-900 text-white"
                                : isOverall
                                  ? "border-brand-200 bg-brand-50/70 text-brand-900 hover:bg-brand-100/70"
                                  : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-semibold truncate">{label}</div>
                              <div className={`font-mono text-[10px] ${active ? "text-slate-300" : "text-slate-400"}`}>{sib.quoteNo}</div>
                            </div>
                            <span className={`font-mono font-bold whitespace-nowrap ${active ? "text-white" : "text-slate-900"}`}>
                              {formatMoney(sib.grandTotal, "")}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </Card>
                )}
                <Card className="p-4 space-y-2 text-xs">
                  <div className="font-semibold uppercase text-slate-500">Approval, PO &amp; Totals</div>
                <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{formatMoney(qt.subtotal, "AED")}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Discount</span><span>{formatMoney(qt.discountAmount || 0, "AED")}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">VAT ({Number(qt.taxRate)}%)</span><span>{formatMoney(qt.taxAmount, "AED")}</span></div>
                <div className="flex justify-between font-bold text-slate-900"><span>Grand Total</span><span>{formatMoney(qt.grandTotal, "AED")}</span></div>
                <div className="pt-2 border-t border-slate-100 space-y-1">
                  <div className="flex justify-between"><span className="text-slate-500">Approved By</span><span>{qt.approvedBy || "Pending"}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Sent At</span><span>{qt.sentAt ? formatDate(qt.sentAt) : "Not sent"}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Client PO</span><span>{qt.clientPoNumber || "—"}</span></div>
                  {qt.clientPoUrl && (
      <button
                      type="button"
                      onClick={() => openDocPreview(qt.clientPoUrl, `Quotation ${qt.quoteNo} · Client PO`, qt.clientPoNumber ? `PO #: ${qt.clientPoNumber}` : undefined)}
                      className="inline-flex items-center gap-1 text-brand-700 hover:underline truncate max-w-full"
                    >
                      <Eye className="h-3 w-3 shrink-0" /> PO File: {storedFileName(qt.clientPoUrl)}
                    </button>
                  )}
                </div>
              </Card>
              </div>
            </div>
          </div>
        );
      })()}
      </Modal>

      {tab === "quotations" && (
        <Card className="p-4 overflow-x-auto">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500">Auto-generated vendor quotations &amp; aging:</span>
              {[
                { days: 0, label: "All" },
                { days: 7, label: "Waiting 7d+" },
                { days: 14, label: "Waiting 14d+" },
                { days: 30, label: "Waiting 30d+" },
              ].map((ag) => (
                <Button key={ag.days} size="sm" variant={quoteAgingFilter === ag.days ? "primary" : "secondary"} onClick={() => setQuoteAgingFilter(ag.days)}>
                  {ag.label}
                </Button>
              ))}
            </div>
            {canEdit && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const tpl = (data.quoteTemplates || [])[0] || { formatType: "OVERVIEW", title: "Standard Quotation Template" };
                  setEditingTemplate({ ...tpl });
                  setQuoteTemplatesOpen(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" /> Edit Quotation Template
              </Button>
            )}
          </div>
          {quotations.length === 0 ? <EmptyState title="No quotations yet" /> : (() => {
            const nowMs = Date.now();
            const agingFiltered = quoteAgingFilter > 0
              ? quotations.filter((x: any) => {
                  if (x.clientStage === "CONFIRMED") return false;
                  const days = Math.floor((nowMs - new Date(x.quoteDate || x.createdAt).getTime()) / (1000 * 60 * 60 * 24));
                  return days >= quoteAgingFilter;
                })
              : quotations;
            const groupMap = new Map<string, any[]>();
            for (const qItem of agingFiltered) {
              const gKey = qItem.estimationId || qItem.id;
              if (!groupMap.has(gKey)) groupMap.set(gKey, []);
              groupMap.get(gKey)!.push(qItem);
            }
            const groupedRows = Array.from(groupMap.values()).map((grp) => {
              const overall = grp.find(isOverallQuote) || grp[0];
              const vendorsOnly = grp.filter((x) => x.id !== overall.id);
              return { overall, vendorsOnly, all: grp };
            });

            return (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500"><th className="py-2 pr-3 whitespace-nowrap">Quote No</th><th className="py-2 pr-3">Company</th><th className="py-2 pr-3 whitespace-nowrap">Vendors / Docs</th><th className="py-2 pr-3">Subtotal</th><th className="py-2 pr-3">Tax</th><th className="py-2 pr-3">Grand Total</th><th className="py-2 pr-3">Internal</th><th className="py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {groupedRows.map(({ overall: qt, vendorsOnly }) => (
                  <tr key={qt.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-brand-700">
                      <button type="button" className="hover:underline" onClick={() => setViewQuotationId(qt.id)}>{qt.quoteNo}</button>
                      <JobCode id={qt.id} />
                    </td>
                    <td className="py-2.5 pr-3 font-semibold">
                      {qt.companyName}
                      {(qt.clientPoNumber || qt.clientPoUrl) && (
                        <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                          {qt.clientPoNumber && <span>PO: {qt.clientPoNumber}</span>}
                          {qt.clientPoUrl && (
                            <button
                              type="button"
                              onClick={() => openDocPreview(qt.clientPoUrl, `Quotation ${qt.quoteNo} · Client PO`, qt.clientPoNumber ? `PO #: ${qt.clientPoNumber}` : undefined)}
                              className="inline-flex items-center gap-0.5 text-brand-700 hover:underline"
                            >
                              <Eye className="h-2.5 w-2.5" /> Preview
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => { setPreviewQuoteFormat(null); setViewQuotationId(qt.id); }}
                        className="inline-flex items-center gap-1 rounded-full border border-brand-200 bg-brand-50 px-2.5 py-0.5 text-[11px] font-semibold text-brand-800 hover:bg-brand-100"
                      >
                        {vendorsOnly.length > 0 ? `${vendorsOnly.length} Vendors + 1 Overall` : "1 Overall"}
                      </button>
                    </td>
                    <td className="py-2.5 pr-3">{formatMoney(qt.subtotal, "")}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatMoney(qt.taxAmount, "")} ({Number(qt.taxRate)}%)</td>
                    <td className="py-2.5 pr-3 font-bold text-slate-900">{formatMoney(qt.grandTotal, "")}</td>
                    <td className="py-2.5 pr-3"><Badge status={qt.approvalStatus} /></td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="secondary" aria-label="View quotation" onClick={() => { setPreviewQuoteFormat(null); setViewQuotationId(qt.id); }}><Eye className="h-3.5 w-3.5" /></Button>
                        {quotationFollowUp(qt)}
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
                        {canEdit && qt.approvalStatus === "APPROVED" && !supplierCopy(qt) && (!qt.poStatus || qt.poStatus === "NONE" || qt.poStatus === "REVISED") && (
                          <><Button size="sm" variant="secondary" onClick={() => setEmailModalQuote(qt)}><Send className="h-3 w-3" /> Send to Client</Button><Button size="sm" variant="ghost" title="It went to the client without an email from the CRM" onClick={() => setOffSent(qt)}>Off sent</Button></>
                        )}
                        {(qt.poStatus === "AWAITING_PO" || qt.poStatus === "TO_VERIFY" || qt.poStatus === "RECEIVED") && (
                          <Button size="sm" variant="secondary" onClick={() => setTab("purchase_orders")}>Open PO</Button>
                        )}
                        {workOrderStep(qt)}
                        {canEdit && <Button size="sm" variant="ghost" aria-label="Edit quotation" onClick={() => openEdit("quotation", qt)}><Pencil className="h-3.5 w-3.5" /></Button>}
                        {canDelete && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-rose-600 hover:bg-rose-50"
                            aria-label="Delete quotation"
                            onClick={() =>
                              setConfirm({
                                entity: vendorsOnly.length > 0 ? "quotation_group" : "quotation",
                                id: qt.id,
                                label: vendorsOnly.length > 0 ? `${qt.quoteNo} (${vendorsOnly.length + 1} docs)` : qt.quoteNo,
                              })
                            }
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
            );
          })()}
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
            {showPrices && <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <Card className="p-3"><div className="text-slate-500">Credit Limit</div><div className="text-base font-bold">{formatMoney(cl.creditLimit, "AED")} ({cl.creditDays}d)</div></Card>
              <Card className="p-3"><div className="text-slate-500">Old Balance</div><div className="text-base font-bold">{formatMoney(cl.oldBalance, "AED")}</div></Card>
              <Card className="p-3"><div className="text-slate-500">Current Exposure</div><div className="text-base font-bold text-brand-700">{formatMoney(cl.currentExposure, "AED")}</div></Card>
            </div>}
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

      {/* PURCHASE ORDERS (PO) PANEL */}
      {tab === "purchase_orders" && (() => {
        const poQuotes = (data.quotations || []).filter((qt: any) =>
          inPoStage(qt) &&
          (!q || qt.quoteNo.toLowerCase().includes(q) || qt.companyName.toLowerCase().includes(q) || (qt.clientPoNumber || "").toLowerCase().includes(q) || inJobCode(qt.id)),
        );
        const receivedPoCount = new Set((data.quotations || []).filter((qt: any) => isPoReceived(qt)).map(jobKey)).size;
        return (
          <Card className="p-4 overflow-x-auto space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Purchase Orders (Client PO Tracking)</h3>
                <p className="text-[11px] text-slate-500">Only the overall quotation goes to the client and appears here once it is sent. Upload the client&apos;s PO, the Manager verifies it, then the work order is started in the Project Panel. Revise sends it back to Estimation with remarks.</p>
              </div>
              <Link
                href={`/app/${companySlug}/projects#handover`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-100"
              >
                <ArrowRightCircle className="h-3.5 w-3.5" />
                <span>Switch to Project Panel</span>
                <span className="rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                  {receivedPoCount}
                </span>
              </Link>
            </div>
            {poQuotes.length === 0 ? <EmptyState title="No quotations in PO stage yet" description="Mark an approved quotation as Sent to move it into Purchase Orders." /> : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Quote No</th>
                    <th className="py-2 pr-3">Company</th>
                    <th className="py-2 pr-3">Grand Total</th>
                    <th className="py-2 pr-3">PO Status</th>
                    <th className="py-2 pr-3">PO Details</th>
                    <th className="py-2 pr-3">Remarks</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {poQuotes.map((qt: any) => (
                    <tr key={qt.id}>
                      <td className="py-2.5 pr-3 font-mono font-bold text-brand-700">
                        <button type="button" className="hover:underline" onClick={() => setViewQuotationId(qt.id)}>{qt.quoteNo}</button>
                        <JobCode id={qt.id} />
                      </td>
                      <td className="py-2.5 pr-3 font-semibold">{qt.companyName}</td>
                      <td className="py-2.5 pr-3 font-bold">{formatMoney(qt.grandTotal, "")}</td>
                      <td className="py-2.5 pr-3">{notSelected(qt) ? <Badge status="CANCELLED" label="Not selected" /> : <Badge status={qt.poStatus || "AWAITING_PO"} label={qt.poStatus === "TO_VERIFY" ? "To verify" : qt.poStatus === "RECEIVED" && !qt.clientPoNumber ? "PO not submitted" : undefined} />}</td>
                      <td className="py-2.5 pr-3">
                        {qt.clientPoNumber ? (
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1 font-mono font-semibold text-emerald-700">{qt.clientPoNumber} <DocumentButtons type="purchase-order" id={qt.id} number={qt.clientPoNumber} /></div>
                            {qt.clientPoDate && <div className="text-[10px] text-slate-500">{formatDate(qt.clientPoDate)}</div>}
                            {qt.clientPoUrl && (
                              <button type="button" onClick={() => openDocPreview(qt.clientPoUrl, `PO — ${qt.quoteNo}`)} className="inline-flex items-center gap-1 text-[11px] text-brand-700 hover:underline">
                                <Eye className="h-3 w-3" /> Preview PO
                              </button>
                            )}
                          </div>
                        ) : notSelected(qt) ? "The job follows another quotation's PO" : "Awaiting PO"}
                      </td>
                      <td className="py-2.5 pr-3 max-w-[200px] truncate text-slate-600">{[qt.sentOffline && `Off sent: ${qt.sentNote}`, qt.poRemarks].filter(Boolean).join(". ") || "—"}</td>
                      <td className="py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {workOrderStep(qt)}
                          {quotationFollowUp(qt)}
                          {canEdit && (qt.poStatus !== "RECEIVED" || !qt.clientPoNumber) && !notSelected(qt) && (!supplierCopy(qt) || isPoReceived(qt)) && !needsApprovalFirst(qt) && (
                            <Button
                              size="sm"
                              onClick={() => {
                                setFeedback(null);
                                setPoModalQuote(qt);
                                setPoForm({
                                  clientPoNumber: qt.clientPoNumber || "",
                                  clientPoDate: qt.clientPoDate ? String(qt.clientPoDate).slice(0, 10) : new Date().toISOString().slice(0, 10),
                                  clientPoUrl: qt.clientPoUrl || "",
                                  poRemarks: qt.poRemarks?.startsWith("Sent back by") ? "" : qt.poRemarks || "",
                                });
                              }}
                            >
                              <Upload className="h-3 w-3" /> {qt.poStatus === "TO_VERIFY" ? "Change PO" : "PO Received"}
                            </Button>
                          )}
                          {canEdit && !notSelected(qt) && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setPoReviseQuote(qt);
                                setPoReviseRemarks("");
                              }}
                            >
                              <RefreshCcw className="h-3 w-3" /> Revise → Est
                            </Button>
                          )}
                          {canVerifyPo && qt.poStatus === "TO_VERIFY" && (
                            <>
                              {supplierCopy(qt) ? <span className="text-[11px] font-medium text-slate-500">Supplier copy: record this PO on the overall quotation</span> : <Button size="sm" onClick={() => patch(poDecision(qt, "APPROVE"), `Client PO for ${qt.quoteNo} verified. The work order can start.`)}>
                                <CheckCircle2 className="h-3 w-3" /> Verify PO
                              </Button>}
                              <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setRejectModal({ entity: "po_verify", id: qt.id, label: `the client PO for ${qt.quoteNo}`, reason: "" })}>
                                <XCircle className="h-3 w-3" /> Send back
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        );
      })()}

      {/* ACTIVITIES / FOLLOW-UPS (ENQUIRY → ESTIMATION & QUOTATION → PO) */}
      {tab === "activities" && (() => {
        const todayStr = new Date().toISOString().slice(0, 10);
        const filteredActs = (data.activities || []).filter((a: any) => {
          if (followUpFilter.stage !== "ALL" && (a.stage || "ENQUIRY") !== followUpFilter.stage) return false;
          if (followUpFilter.person !== "ALL" && (a.assignedTo || "") !== followUpFilter.person) return false;
          const dueStr = a.dueDate ? String(a.dueDate).slice(0, 10) : "";
          if (followUpFilter.view === "today" && dueStr !== todayStr) return false;
          if (followUpFilter.view === "overdue" && !(a.status === "OPEN" && dueStr < todayStr)) return false;
          if (q && !(a.title || "").toLowerCase().includes(q) && !(a.assignedTo || "").toLowerCase().includes(q) && !(a.enquiry?.inquiryNo || "").toLowerCase().includes(q) && !inJobCode(a.quotationId || a.enquiryId || a.leadId)) return false;
          return true;
        });
        return (
          <Card className="p-4 overflow-x-auto space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  { id: "all", label: "All" },
                  { id: "today", label: "Today" },
                  { id: "overdue", label: "Overdue" },
                ] as const).map((v) => (
                  <Button key={v.id} size="sm" variant={followUpFilter.view === v.id ? "primary" : "secondary"} onClick={() => setFollowUpFilter({ ...followUpFilter, view: v.id })}>
                    {v.label}
                  </Button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select className="w-52" value={followUpFilter.stage} onChange={(e) => setFollowUpFilter({ ...followUpFilter, stage: e.target.value })}>
                  <option value="ALL">All follow-ups</option>
                  {FOLLOW_UP_TYPES.map((t) => <option key={t.stage} value={t.stage}>{t.label}</option>)}
                </Select>
                <Select className="w-40" value={followUpFilter.person} onChange={(e) => setFollowUpFilter({ ...followUpFilter, person: e.target.value })}>
                  <option value="ALL">All Assignees</option>
                  {[...new Set<string>((data.activities || []).map((a: any) => a.assignedTo).filter(Boolean))].sort().map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </Select>
              </div>
            </div>
            {filteredActs.length === 0 ? <EmptyState title="No follow-ups match filters" /> : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">Title</th>
                    <th className="py-2 pr-3">Lead / Enquiry / Quote</th>
                    <th className="py-2 pr-3">Assigned Person</th>
                    <th className="py-2 pr-3 whitespace-nowrap">Due Date</th>
                    <th className="py-2 pr-3">Daily Logs</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredActs.map((a: any) => {
                    const logs: any[] = a.logs || [];
                    return (
                      <tr key={a.id}>
                        <td className="py-2.5 pr-3"><Badge label={followUpLabel(a.stage)} className="bg-brand-50 text-brand-800 border-brand-200" /></td>
                        <td className="py-2.5 pr-3 font-semibold">
                          <button type="button" className="text-left text-brand-700 hover:underline" onClick={() => setViewActivityId(a.id)}>
                            {a.title}
                          </button>
                        </td>
                        <td className="py-2.5 pr-3">
                          {a.stage === "LEAD" && a.leadId ? (
                            <button type="button" className="text-brand-700 hover:underline" onClick={() => setViewLeadId(a.leadId)}>{a.lead?.leadNo}</button>
                          ) : a.stage === "QUOTATION" && a.quotationId ? (
                            <button type="button" className="text-brand-700 hover:underline" onClick={() => setViewQuotationId(a.quotationId)}>{a.quotation?.quoteNo}</button>
                          ) : a.enquiryId ? (
                            <button type="button" className="text-brand-700 hover:underline" onClick={() => { setTab("enquiries"); openPortfolio(a.enquiryId); }}>{a.enquiry?.inquiryNo}</button>
                          ) : a.client?.name || "—"}
                          <JobCode id={a.quotationId || a.enquiryId || a.leadId} />
                        </td>
                        <td className="py-2.5 pr-3 font-medium">{a.assignedTo || "—"}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(a.dueDate)}</td>
                        <td className="py-2.5 pr-3">
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">{logs.length} logs</span>
                          {logs[0] && <div className="mt-0.5 max-w-[160px] truncate text-[10px] text-slate-500">{formatDate(logs[0].logDate)}: {logs[0].remarks}</div>}
                        </td>
                        <td className="py-2.5 pr-3"><Badge status={a.status} /></td>
                        <td className="py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <Button size="sm" variant="secondary" aria-label="View follow-up portfolio" onClick={() => setViewActivityId(a.id)}>
                              <Eye className="h-3.5 w-3.5" />
                            </Button>
                            {canEdit && (
                              <Button
                                size="sm"
                                onClick={() => logFollowUp(a)}
                              >
                                Log +
                              </Button>
                            )}
                            {canEdit && <Button size="sm" variant="secondary" onClick={() => toggleFollowUp(a)}>{a.status === "OPEN" ? "Close" : "Reopen"}</Button>}
                            {canEdit && <Button size="sm" variant="ghost" aria-label="Edit follow-up" onClick={() => openEdit("activity", a)}><Pencil className="h-3.5 w-3.5" /></Button>}
                            {canDelete && a.status === "OPEN" && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label="Cancel follow-up" onClick={() => setConfirm({ entity: "activity", id: a.id, label: `Follow-up: ${a.title}`, isArchive: true })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>
        );
      })()}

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
            <FormDraft id="lead-mailbox" value={imapForm} onChange={setImapForm} />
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
          {(() => {
            const leadMatches = !form.linkedClientId ? findMatchingClients({ companyName: form.companyName, email: form.pocEmail, phone: form.pocMobile }) : [];
            return (
              <>
                {form.linkedClientName && (
                  <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                    <span>Connected to existing client: <strong>{form.linkedClientName}</strong> (duplicate avoided)</span>
      <button type="button" className="text-[11px] font-medium underline" onClick={() => setForm({ ...form, linkedClientId: "", linkedClientName: "" })}>Unlink</button>
                  </div>
                )}
                {leadMatches.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs space-y-1.5">
                    <div className="font-semibold text-amber-900">Existing Client Match Detected — Connect details to avoid duplicate:</div>
                    {leadMatches.map(({ client: c, reasons }) => (
                      <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200/80 bg-white px-2.5 py-1.5">
                        <div className="text-[11px] text-slate-700">
                          <span className="font-semibold text-slate-900">{c.name}</span>
                          {c.phone && <span className="ml-2 text-slate-500">· {c.phone}</span>}
                          {c.email && <span className="ml-2 text-slate-500">· {c.email}</span>}
                          {c.location && <span className="ml-2 text-slate-500">· {c.location}</span>}
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">Matched by {reasons.join(", ")}</span>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            setForm({
                              ...form,
                              linkedClientId: c.id,
                              linkedClientName: c.name,
                              companyName: c.name,
                              pocMobile: form.pocMobile || c.phone || "",
                              pocEmail: form.pocEmail || c.email || "",
                              location: form.location || c.location || "",
                            })
                          }
                        >
                          Connect Existing Details
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            );
          })()}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Company Name"><Input value={form.companyName || ""} onChange={(e) => setForm({ ...form, companyName: e.target.value })} placeholder="Start typing company..." /></Field>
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
          <div className="grid grid-cols-2 gap-3">
            <Field label="Subject"><Input value={form.subject || ""} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field>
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
          </div>
          <Field label="Owner">
            <Select value={form.assignedUserId || ""} onChange={(e) => setForm({ ...form, assignedUserId: e.target.value })}>
              <option value="">Me</option>
              {peopleFor("lead").map((u: any) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
            </Select>
          </Field>
          <Field label="Scope of Works"><Textarea rows={3} value={form.scopeOfWorks || ""} onChange={(e) => setForm({ ...form, scopeOfWorks: e.target.value })} /></Field>
          <Field label="Optional Attachments (PDF / Drawings / Images)">
            <Input
              type="file"
              multiple
              accept=".pdf,.dwg,.doc,.docx,.xls,.xlsx,.csv,.jpg,.jpeg,.png"
              onChange={async (e) => {
                const { names, docs } = await uploadFilesToServer(e.target.files);
                if (names) {
                  setForm((prev) => ({
                    ...prev,
                    attachmentNames: prev.attachmentNames ? `${prev.attachmentNames}, ${names}` : names,
                    attachmentDocs: JSON.stringify([...JSON.parse(prev.attachmentDocs || "[]"), ...docs]),
                  }));
                }
              }}
            />
            {form.attachmentNames && (
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                {form.attachmentNames.split(",").map((n: string) => (
                  <span key={n} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5">
      <button type="button" onClick={() => openDocPreview(n, "New Lead")} className="inline-flex items-center gap-1 hover:text-brand-700">
                      <Eye className="h-3 w-3" /> {n.trim()}
                    </button>
      <button type="button" aria-label={`Cancel ${n.trim()}`} onClick={() => setForm({ ...form, attachmentNames: removeAttachedFile(form.attachmentNames, n), attachmentDocs: JSON.stringify(JSON.parse(form.attachmentDocs || "[]").filter((d: LeadFile) => d.name !== n.trim())) })} className="ml-0.5 rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </Field>
          <FormDraft id={`${modal}-${editingId || form.enquiryId || form.recordId || "new"}`} value={form} onChange={setForm} />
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
          <FormDraft id={`lead-${leadActionModal?.status}-${leadActionModal?.id}`} value={leadActionModal} onChange={setLeadActionModal} />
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
                {withCurrent(peopleFor("enquiry"), form.loggedByName).map((u: any) => <option key={u.id} value={u.fullName}>{u.fullName}</option>)}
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
          {!form.clientId && (() => {
            const enqMatches = findMatchingClients({ companyName: form.companyName, email: form.pocEmail, phone: form.pocMobile });
            if (enqMatches.length === 0) return null;
            return (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs space-y-1.5">
                <div className="font-semibold text-amber-900">Existing Client Detected — Connect existing details to avoid duplicate:</div>
                {enqMatches.map(({ client: c, reasons }) => (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200/80 bg-white px-2.5 py-1.5">
                    <div className="text-[11px] text-slate-700">
                      <span className="font-semibold text-slate-900">{c.name}</span>
                      {c.phone && <span className="ml-2 text-slate-500">· {c.phone}</span>}
                      {c.email && <span className="ml-2 text-slate-500">· {c.email}</span>}
                      {c.location && <span className="ml-2 text-slate-500">· {c.location}</span>}
                      <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">Matched by {reasons.join(", ")}</span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        setForm({
                          ...form,
                          clientType: "EXISTING_CLIENT",
                          clientId: c.id,
                          companyName: c.name,
                          pocMobile: form.pocMobile || c.phone || "",
                          pocEmail: form.pocEmail || c.email || "",
                          location: form.location || c.location || "",
                          address: form.address || c.address || "",
                        })
                      }
                    >
                      Connect Existing Client
                    </Button>
                  </div>
                ))}
              </div>
            );
          })()}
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
          <Field label="Address (needed for the site inspection)"><Textarea rows={2} value={form.address || ""} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Full site address" /></Field>
          <Field label="Scope of Works" required><Textarea rows={3} required value={form.scopeOfWorks || ""} onChange={(e) => setForm({ ...form, scopeOfWorks: e.target.value, projectTitle: followTitle(form.projectTitle, form.scopeOfWorks, e.target.value) })} placeholder="Describe scope, materials, deliverables..." /></Field>
          <Field label="Site Inspection Required?">
            <Select value={form.inspectionRequired === false ? "NO" : "YES"} onChange={(e) => setForm({ ...form, inspectionRequired: e.target.value === "YES" })}>
              <option value="YES">Yes — Schedule Visit</option>
              <option value="NO">No — Skip / Defer</option>
            </Select>
          </Field>
          {form.inspectionRequired === false && (
            <Field label="Deferral / Skip Reason"><Input value={form.deferredReason || ""} onChange={(e) => setForm({ ...form, deferredReason: e.target.value })} placeholder="e.g. Site unavailable before PO (post-PO follow-up)" /></Field>
          )}
          <Field label="Remarks"><Textarea rows={2} value={form.remarks || ""} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></Field>
          <FormDraft id={`${modal}-${editingId || form.enquiryId || form.recordId || "new"}`} value={form} onChange={setForm} />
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
            {showPrices && <Field label="Credit Limit" required><Input type="number" required value={form.creditLimit ?? 0} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} /></Field>}
            <Field label="Credit Days" required><Input type="number" required value={form.creditDays ?? 30} onChange={(e) => setForm({ ...form, creditDays: e.target.value })} /></Field>
            {showPrices && <Field label="Old Balance"><Input type="number" value={form.oldBalance ?? 0} onChange={(e) => setForm({ ...form, oldBalance: e.target.value })} /></Field>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Registration Date" required><Input type="date" required value={form.registrationDate || ""} onChange={(e) => setForm({ ...form, registrationDate: e.target.value })} /></Field>
            <Field label="Created By" required>
              <Select value={form.createdByName || ""} onChange={(e) => setForm({ ...form, createdByName: e.target.value })}>
                <option value="">Current User (Auto)</option>
                {withCurrent(peopleFor("client"), form.createdByName).map((u: any) => <option key={u.id} value={u.fullName}>{u.fullName}</option>)}
              </Select>
            </Field>
          </div>
          <FormDraft id={`${modal}-${editingId || form.enquiryId || form.recordId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">{editingId ? "Save Changes" : "Save Client"}</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "inspection"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Site Inspection" : "Inspection Assignment"} maxWidth="max-w-3xl">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editingId) {
              const datePart = form.scheduledDate || new Date().toISOString().slice(0, 10);
              const timePart = form.scheduledTime || "09:00";
              submitForm("inspection", {
                enquiryId: form.enquiryId,
                inspectorName: form.inspectorName,
                scheduledAt: `${datePart}T${timePart}`,
                notes: form.notes || "",
                snapshotCompany: form.snapshotCompany || "",
                snapshotSitePerson: form.snapshotSitePerson || "",
                snapshotSiteContact: form.snapshotSiteContact || "",
                snapshotLocation: form.snapshotLocation || "",
                snapshotScope: form.snapshotScope || "",
              });
            } else {
              submitForm("inspection", { ...form, status: "AUTO" });
            }
          }}
        >
          {!editingId ? (
            <>
              <Field label="Enquiry" required>
                <Select
                  required
                  value={form.enquiryId || ""}
                  onChange={(e) => {
                    const enq = (data.enquiries || []).find((x: any) => x.id === e.target.value);
                    setForm({
                      ...form,
                      enquiryId: e.target.value,
                      scheduledDate: enq?.inspectionDate ? String(enq.inspectionDate).slice(0, 10) : form.scheduledDate || new Date().toISOString().slice(0, 10),
                      scheduledTime: form.scheduledTime || "09:00",
                      snapshotCompany: enq?.companyName || "",
                      snapshotSitePerson: enq?.sitePersonName || enq?.pocName || "",
                      snapshotSiteContact: enq?.siteContactNo || enq?.pocMobile || "",
                      snapshotLocation: enq?.address || enq?.location || "",
                      snapshotScope: enq?.scopeOfWorks || "",
                    });
                  }}
                >
                  <option value="">Select enquiry</option>
                  {data.enquiries
                    .filter((e: any) => e.id === form.enquiryId || (!hasOpenClarification(e) && !openFollowUpOf(e) && !(data.inspections || []).some((i: any) => i.enquiryId === e.id && i.status !== "CANCELLED")))
                    .map((e: any) => <option key={e.id} value={e.id}>{e.inquiryNo} — {e.companyName}</option>)}
                </Select>
              </Field>

              <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/40 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">When &amp; Who</div>
                <Field label="Inspector" required>
                  <div className="flex gap-2">
                    <Select required value={form.inspectorName || ""} onChange={(e) => setForm({ ...form, inspectorName: e.target.value })}>
                      <option value="">-- select inspector --</option>
                      {withCurrent(data.inspectors || [], form.inspectorName).map((u: any) => (
                        <option key={u.id} value={u.fullName}>{u.fullName}{u.designation ? ` (${u.designation})` : ""}</option>
                      ))}
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setInspectorForm({ fullName: "", designation: "Inspector", phone: "", email: "" });
                        setInspectorModal(true);
                      }}
                    >
                      + Add New
                    </Button>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">Not in the list? Add a new inspector on the fly.</p>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Scheduled Date" required>
                    <Input type="date" required value={form.scheduledDate || new Date().toISOString().slice(0, 10)} onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })} />
                  </Field>
                  <Field label="Scheduled Time">
                    <Input type="time" value={form.scheduledTime || "09:00"} onChange={(e) => setForm({ ...form, scheduledTime: e.target.value })} />
                  </Field>
                </div>
              </div>

              <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/40 p-3">
                <div className="flex items-center justify-between">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">Site Snapshot</div>
                  <span className="text-[11px] text-slate-500">Pre-filled from enquiry; edit if needed before assigning.</span>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <Field label="Company Name"><Input value={form.snapshotCompany || ""} onChange={(e) => setForm({ ...form, snapshotCompany: e.target.value })} /></Field>
                  <Field label="Site Person"><Input value={form.snapshotSitePerson || ""} onChange={(e) => setForm({ ...form, snapshotSitePerson: e.target.value })} /></Field>
                  <Field label="Site Contact"><Input value={form.snapshotSiteContact || ""} onChange={(e) => setForm({ ...form, snapshotSiteContact: e.target.value })} /></Field>
                </div>
                <Field label="Site Location / Map"><Textarea rows={2} value={form.snapshotLocation || ""} onChange={(e) => setForm({ ...form, snapshotLocation: e.target.value })} placeholder="Site address or Google Maps link" /></Field>
                <Field label="Scope of Works"><Textarea rows={2} value={form.snapshotScope || ""} onChange={(e) => setForm({ ...form, snapshotScope: e.target.value })} /></Field>
              </div>

              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/40 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">Notes</div>
                <Field label="Notes for Inspector"><Textarea rows={2} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Special instructions, parking, access, etc." /></Field>
              </div>

              <FormDraft id={`${modal}-${editingId || form.enquiryId || form.recordId || "new"}`} value={form} onChange={setForm} />
              <div className="flex justify-end gap-2">
                <Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button>
                <Button type="submit">Assign Inspection</Button>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Inspector" required>
                  <div className="flex gap-1.5">
                    <Select required value={form.inspectorName || ""} onChange={(e) => setForm({ ...form, inspectorName: e.target.value })}>
                      <option value="">-- select inspector --</option>
                      {withCurrent(data.inspectors || [], form.inspectorName).map((u: any) => (
                        <option key={u.id} value={u.fullName}>{u.fullName}</option>
                      ))}
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setInspectorForm({ fullName: "", designation: "Inspector", phone: "", email: "" });
                        setInspectorModal(true);
                      }}
                    >
                      + Add New
                    </Button>
                  </div>
                </Field>
                <Field label="Actual Inspection Date"><Input type="date" value={form.actualDate || ""} onChange={(e) => setForm({ ...form, actualDate: e.target.value })} /></Field>
              </div>
              <Field label="Scheduled Date & Time" required><Input type="datetime-local" required value={form.scheduledAt || ""} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} /></Field>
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
                    const names = registerFiles(e.target.files);
                    if (names) setForm({ ...form, attachmentNames: names });
                  }}
                />
                {form.attachmentNames && (
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                    {form.attachmentNames.split(",").map((n: string) => (
                      <span key={n} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5">
          <button type="button" onClick={() => openDocPreview(n, "Site Inspection")} className="inline-flex items-center gap-1 hover:text-brand-700">
                          <Eye className="h-3 w-3" /> {n.trim()}
                        </button>
          <button type="button" aria-label={`Cancel ${n.trim()}`} title="Remove attached document" onClick={() => setForm({ ...form, attachmentNames: removeAttachedFile(form.attachmentNames, n) })} className="ml-0.5 rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Notes for Inspector"><Input value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Special instructions, parking, access" /></Field>
                <Field label="Reschedule / Return Reason"><Input value={form.rescheduleReason || ""} onChange={(e) => setForm({ ...form, rescheduleReason: e.target.value })} /></Field>
              </div>
              <FormDraft id={`${modal}-${editingId || form.enquiryId || form.recordId || "new"}`} value={form} onChange={setForm} />
              <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">Save Changes</Button></div>
            </>
          )}
        </form>
      </Modal>

      {/* SUPPLIER QUOTE POPUP MODAL (ADD / EDIT SUPPLIER + SMART IMPORT) */}
      <Modal
        open={!!supplierQuoteModal}
        onClose={() => setSupplierQuoteModal(null)}
        title={supplierQuoteModal?.slotIdx !== null && supplierQuoteModal?.slotIdx !== undefined ? "Edit Supplier Quote" : "Add Supplier Quote"}
        maxWidth="max-w-3xl"
        zIndexClass="z-[65]"
      >
        {supplierQuoteModal && (() => {
          const est = (data.estimations || []).find((x: any) => x.id === supplierQuoteModal.estId);
          const linkedBor = est ? (data.bors || []).find((b: any) => b.id === est.borId) : null;
          const borLines: any[] = linkedBor?.lines?.length ? linkedBor.lines : (est?.lines || []);
          const draft = supplierQuoteModal.draft;
          const selectedVendor = (data.vendors || []).find((x: any) => x.id === draft.vendorId);
          const updateDraft = (patchObj: Record<string, any>) =>
            setSupplierQuoteModal((prev) => (prev ? { ...prev, draft: { ...prev.draft, ...patchObj } } : null));

          const saveSupplierDraft = (remarksOnlyFlag: boolean) => {
            if (!draft.vendorName) {
              setFeedback({ type: "error", text: "Please select or add a supplier." });
              return;
            }
            if (remarksOnlyFlag && !String(draft.remarks || "").trim()) {
              setFeedback({ type: "error", text: "Please enter remarks to submit with Remarks Only." });
              return;
            }
            const nextDraft = { ...draft, remarksOnly: remarksOnlyFlag };
            const existingVqs: any[] = Array.isArray(est?.vendorQuotes) ? est.vendorQuotes : [];
            setPreEstQuotes((prev) => {
              const cur = prev[supplierQuoteModal.estId] || existingVqs.map((vq: any) => {
                let parsed: any = {};
                try { parsed = JSON.parse(vq?.notes || "{}"); } catch { parsed = {}; }
                return {
                  vendorId: vq?.vendorId || "",
                  vendorName: vq?.vendorName || "",
                  pocName: parsed?.pocName || "",
                  pocPhone: vq?.vendorPhone || "",
                  pocEmail: vq?.vendorEmail || "",
                  quoteValue: vq?.quoteValue !== undefined ? String(vq.quoteValue) : "",
                  quotationDocName: vq?.quotationDocName || "",
                  quotationDocUrl: vq?.quotationDocUrl || "",
                  itemPrices: parsed?.itemPrices || {},
                  passedItems: parsed?.passedItems || {},
                  remarks: parsed?.remarks || "",
                  validUntil: parsed?.validUntil || "",
                  remarksOnly: Boolean(parsed?.remarksOnly),
                };
              });
              const next = [...cur];
              if (supplierQuoteModal.slotIdx !== null && supplierQuoteModal.slotIdx !== undefined) {
                next[supplierQuoteModal.slotIdx] = nextDraft;
              } else {
                next.push(nextDraft);
              }
              return { ...prev, [supplierQuoteModal.estId]: next };
            });
            setSupplierQuoteModal(null);
          };

          const focusNextItem = (idx: number) => {
            const nextEl = document.querySelector<HTMLInputElement>(`input[data-sq-price="${idx + 1}"]`);
            nextEl?.focus();
            nextEl?.select?.();
          };

          const passItem = (idx: number) => {
            const currentlyPassed = Boolean(draft.passedItems?.[idx]) && !draft.itemPrices?.[idx];
            const nextPrices = { ...(draft.itemPrices || {}) };
            const nextPassed = { ...(draft.passedItems || {}) };
            if (currentlyPassed) {
              delete nextPassed[idx];
              updateDraft({ passedItems: nextPassed });
              setTimeout(() => {
                const curEl = document.querySelector<HTMLInputElement>(`input[data-sq-price="${idx}"]`);
                curEl?.focus();
                curEl?.select?.();
              }, 15);
              return;
            }
            delete nextPrices[idx];
            nextPassed[idx] = true;
            const itemSum = Object.values(nextPrices).reduce((s: number, v: any) => s + (Number(v) || 0), 0);
            updateDraft({
              itemPrices: nextPrices,
              passedItems: nextPassed,
              quoteValue: itemSum > 0 ? String(Math.round(itemSum * 100) / 100) : "",
            });
            setTimeout(() => focusNextItem(idx), 15);
          };

          return (
            <form
              className="space-y-3 text-xs"
              onSubmit={(e) => {
                e.preventDefault();
                saveSupplierDraft(false);
              }}
            >
              <Field label="Supplier" required>
                <div className="flex items-center gap-2">
                  <Select
                    required
                    value={draft.vendorId || ""}
                    onChange={(e) => {
                      const v = (data.vendors || []).find((x: any) => x.id === e.target.value);
                      updateDraft({
                        vendorId: e.target.value,
                        vendorName: v?.name || "",
                        pocPhone: draft.pocPhone || v?.phone || "",
                        pocEmail: draft.pocEmail || v?.email || "",
                      });
                    }}
                  >
                    <option value="">Select Supplier...</option>
                    {(data.vendors || []).map((v: any) => (
                      <option key={v.id} value={v.id}>{v.name} ({v.vendorType})</option>
                    ))}
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setVendorForm({ name: "", vendorType: "SUPPLIER", phone: "", email: "", trade: "", trnNumber: "", address: "" });
                      setVendorModal({ slotIdx: supplierQuoteModal.slotIdx, estId: supplierQuoteModal.estId });
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" /> New Supplier
                  </Button>
                </div>
              </Field>

              {/* Supplier Details & POC Details */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold uppercase text-slate-600">Supplier &amp; POC Details</span>
                  {selectedVendor && (
                    <span className="text-slate-500">
                      {selectedVendor.trade ? `${selectedVendor.trade} · ` : ""}
                      {selectedVendor.phone}{selectedVendor.email ? ` · ${selectedVendor.email}` : ""}
                      {selectedVendor.trnNumber ? ` · TRN: ${selectedVendor.trnNumber}` : ""}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Field label="POC Name">
                    <Input
                      placeholder="Contact person name"
                      value={draft.pocName || ""}
                      onChange={(e) => updateDraft({ pocName: e.target.value })}
                    />
                  </Field>
                  <Field label="POC Phone / Mobile">
                    <Input
                      placeholder="+971..."
                      value={draft.pocPhone || ""}
                      onChange={(e) => updateDraft({ pocPhone: e.target.value })}
                    />
                  </Field>
                  <Field label="POC Email">
                    <Input
                      type="email"
                      placeholder="poc@supplier.com"
                      value={draft.pocEmail || ""}
                      onChange={(e) => updateDraft({ pocEmail: e.target.value })}
                    />
                  </Field>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Offer valid until (optional)">
                  <Input type="date" value={draft.validUntil || ""} onChange={(e) => updateDraft({ validUntil: e.target.value })} />
                </Field>
                <Field label="Supplier Total (auto-calculated from items or lump-sum)">
                  <Input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={draft.quoteValue ?? ""}
                    onChange={(e) => updateDraft({ quoteValue: e.target.value })}
                  />
                </Field>
                <Field label="Attach Quotation Document (PDF / CSV / Image)">
                  <div className="space-y-1.5">
                    <input
                      type="file"
                      accept=".pdf,.doc,.docx,.csv,.tsv,.txt,.jpg,.jpeg,.png"
                      className="w-full text-[11px]"
                      onChange={async (e) => {
                        const { names, docs } = await uploadFilesToServer(e.target.files);
                        if (names) updateDraft({ quotationDocName: docs[0]?.name || names, quotationDocUrl: docs[0]?.url || "" });
                      }}
                    />
                    {draft.quotationDocName && (
                      <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px]">
          <button type="button" onClick={() => openDocPreview(draft.quotationDocName, draft.vendorName || "Supplier", undefined, draft.quotationDocUrl)} className="inline-flex items-center gap-1 text-brand-700 hover:underline">
                          <Eye className="h-3 w-3" /> {draft.quotationDocName}
                        </button>
          <button type="button" onClick={() => updateDraft({ quotationDocName: "", quotationDocUrl: "" })} className="text-slate-400 hover:text-rose-600">
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    )}
                  </div>
                </Field>
              </div>

              {/* BOR Items Copy Table — Enter goes to next price, P or Pass skips item */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
                  <span className="font-semibold uppercase text-slate-600">BOR Items ({borLines.length})</span>
                  <span className="text-[11px] text-slate-500">Enter: next item · Press P or click Pass: skip unavailable item</span>
                </div>
                <div className="max-h-56 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-400">
                        <th className="py-1.5 px-2.5">#</th>
                        <th className="py-1.5 px-2.5">Category</th>
                        <th className="py-1.5 px-2.5">Item Name</th>
                        <th className="py-1.5 px-2.5">Unit · Qty · Dur</th>
                        <th className="py-1.5 px-2.5 w-36">Price</th>
                        <th className="py-1.5 px-2.5 text-center w-20">Pass</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {borLines.map((ln: any, idx: number) => {
                        const isPassed = Boolean(draft.passedItems?.[idx]) && !draft.itemPrices?.[idx];
                        return (
                          <tr key={idx} className={isPassed ? "bg-slate-50/80 text-slate-400" : ""}>
                            <td className="py-1.5 px-2.5">{idx + 1}</td>
                            <td className="py-1.5 px-2.5 text-[11px] font-semibold">{ln.description || ln.head || "PURCHASE"}</td>
                            <td className="py-1.5 px-2.5 font-medium text-slate-800">{ln.itemName || ln.description}</td>
                            <td className="py-1.5 px-2.5 whitespace-nowrap">
                              {Number(ln.qty || 1)} {ln.unit || "NOS"}{ln.notes || ln.duration ? ` · ${ln.notes || ln.duration}` : ""}
                            </td>
                            <td className="py-1.5 px-2.5">
                              <Input
                                data-sq-price={idx}
                                type="number"
                                step="0.01"
                                min="0"
                                placeholder={isPassed ? "PASSED" : "0.00"}
                                value={draft.itemPrices?.[idx] ?? ""}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    focusNextItem(idx);
                                  } else if (e.key === "p" || e.key === "P") {
                                    e.preventDefault();
                                    passItem(idx);
                                  }
                                }}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const nextPrices = { ...(draft.itemPrices || {}) };
                                  const nextPassed = { ...(draft.passedItems || {}) };
                                  if (!val || Number(val) <= 0) {
                                    delete nextPrices[idx];
                                  } else {
                                    nextPrices[idx] = val;
                                    delete nextPassed[idx];
                                  }
                                  const itemSum = Object.values(nextPrices).reduce((s: number, v: any) => s + (Number(v) || 0), 0);
                                  updateDraft({
                                    itemPrices: nextPrices,
                                    passedItems: nextPassed,
                                    ...(itemSum > 0 ? { quoteValue: String(Math.round(itemSum * 100) / 100) } : {}),
                                  });
                                }}
                              />
                            </td>
                            <td className="py-1.5 px-2.5 text-center">
                <button
                                type="button"
                                title={isPassed ? "Click or press P to unpass and enter price" : "Click or press P to pass item"}
                                onClick={() => passItem(idx)}
                                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${isPassed ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
                              >
                                {isPassed ? "Passed ↺" : "Pass"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <Field label="Supplier Remarks (Optional)">
                <Textarea
                  rows={2}
                  placeholder="Delivery lead time, validity, partial supply notes..."
                  value={draft.remarks || ""}
                  onChange={(e) => updateDraft({ remarks: e.target.value })}
                />
              </Field>

              <FormDraft id={`supplier-quote-${supplierQuoteModal!.estId}-${supplierQuoteModal!.slotIdx ?? "new"}`} value={draft} onChange={(next) => setSupplierQuoteModal((prev) => prev && { ...prev, draft: next })} local />
              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <Button type="button" variant="secondary" size="sm" onClick={() => setSupplierQuoteModal(null)}>Cancel</Button>
                <Button type="submit" size="sm">Save Supplier Quote</Button>
              </div>
            </form>
          );
        })()}
      </Modal>

      {/* ADD NEW VENDOR MODAL (FROM ESTIMATION) */}
      <Modal open={Boolean(vendorModal)} onClose={() => setVendorModal(null)} title="Add New Supplier" maxWidth="max-w-xl" zIndexClass="z-[70]">
        <form
          className="space-y-3 text-xs"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!vendorForm.name.trim() || !vendorForm.phone.trim()) return;
            setBusy(true);
            try {
              const created = await apiFetch("/api/v1/crm", {
                method: "POST",
                body: JSON.stringify({ entity: "vendor", ...vendorForm }),
              });
              await load();
              if (supplierQuoteModal) {
                setSupplierQuoteModal((prev) =>
                  prev ? { ...prev, draft: { ...prev.draft, vendorId: created.id, vendorName: created.name } } : null,
                );
              } else if (vendorModal?.slotIdx !== null && vendorModal?.slotIdx !== undefined && vendorModal?.estId) {
                setPreEstQuotes((prev) => {
                  const cur = prev[vendorModal.estId!] || [];
                  const next = [...cur];
                  if (next[vendorModal.slotIdx!]) {
                    next[vendorModal.slotIdx!] = { ...next[vendorModal.slotIdx!], vendorId: created.id, vendorName: created.name };
                  }
                  return { ...prev, [vendorModal.estId!]: next };
                });
              }
              setFeedback({ type: "success", text: `Supplier "${created.name}" added and selected.` });
              setVendorModal(null);
            } catch (err) {
              setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to add vendor" });
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Vendor Name" required><Input required value={vendorForm.name} onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })} placeholder="e.g. Emirates Steel Supplies LLC" /></Field>
            <Field label="Vendor Type" required>
              <Select value={vendorForm.vendorType} onChange={(e) => setVendorForm({ ...vendorForm, vendorType: e.target.value })}>
                <option value="SUPPLIER">SUPPLIER</option>
                <option value="SUBCONTRACTOR">SUBCONTRACTOR</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Phone" required><Input required value={vendorForm.phone} onChange={(e) => setVendorForm({ ...vendorForm, phone: e.target.value })} placeholder="+971..." /></Field>
            <Field label="Email"><Input type="email" value={vendorForm.email} onChange={(e) => setVendorForm({ ...vendorForm, email: e.target.value })} /></Field>
            <Field label="Trade / Specialty"><Input value={vendorForm.trade} onChange={(e) => setVendorForm({ ...vendorForm, trade: e.target.value })} placeholder="Steel, MEP..." /></Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="TRN / Tax ID"><Input value={vendorForm.trnNumber} onChange={(e) => setVendorForm({ ...vendorForm, trnNumber: e.target.value })} /></Field>
            <Field label="Address / Location"><Input value={vendorForm.address} onChange={(e) => setVendorForm({ ...vendorForm, address: e.target.value })} /></Field>
          </div>
          <FormDraft id="new-supplier" value={vendorForm} onChange={setVendorForm} />
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setVendorModal(null)}>Cancel</Button>
            <Button type="submit" disabled={busy}>Save Vendor</Button>
          </div>
        </form>
      </Modal>

      {/* ADD NEW INSPECTOR MODAL */}
      <Modal open={inspectorModal} onClose={() => setInspectorModal(false)} title="Add New Inspector" zIndexClass="z-[70]">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!inspectorForm.fullName.trim()) return;
            setBusy(true);
            try {
              const created = await apiFetch("/api/v1/crm", {
                method: "POST",
                body: JSON.stringify({ entity: "inspector", ...inspectorForm }),
              });
              await load();
              setForm((prev) => ({ ...prev, inspectorName: created.fullName || inspectorForm.fullName.trim() }));
              setFeedback({ type: "success", text: `Inspector "${created.fullName || inspectorForm.fullName.trim()}" added to list.` });
              setInspectorModal(false);
            } catch (err) {
              setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to add inspector" });
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="text-xs text-slate-500">
            Quickly register an inspector for this branch. You can complete their full profile later from Employee Management.
          </p>
          <Field label="Full Name" required>
            <Input
              required
              value={inspectorForm.fullName}
              onChange={(e) => setInspectorForm({ ...inspectorForm, fullName: e.target.value })}
              placeholder="e.g. John Mathew"
            />
          </Field>
          <Field label="Designation">
            <Input
              value={inspectorForm.designation}
              onChange={(e) => setInspectorForm({ ...inspectorForm, designation: e.target.value })}
              placeholder="Inspector"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone">
              <Input
                value={inspectorForm.phone}
                onChange={(e) => setInspectorForm({ ...inspectorForm, phone: e.target.value })}
                placeholder="05XXXXXXXX"
              />
            </Field>
            <Field label="Email">
              <Input
                type="email"
                value={inspectorForm.email}
                onChange={(e) => setInspectorForm({ ...inspectorForm, email: e.target.value })}
                placeholder="name@example.com"
              />
            </Field>
          </div>
          <FormDraft id="new-inspector" value={inspectorForm} onChange={setInspectorForm} />
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setInspectorModal(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>Save Inspector</Button>
          </div>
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

          const saveEstimation = (targetStatus: "DRAFT" | "COMPLETED") => {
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
            const firstCalc = computeSheetTotals(firstSheet);
            const effProfitPct = firstSheet.profitMode === "VAL"
              ? (firstCalc.costTotal > 0 ? Math.round((firstCalc.profitAmt / firstCalc.costTotal) * 10000) / 100 : 0)
              : Number(firstSheet.profitPct ?? 35);
            const effTaxPct = firstSheet.taxMode === "VAL"
              ? (firstCalc.profitAmt > 0 ? Math.round((firstCalc.taxAmt / firstCalc.profitAmt) * 10000) / 100 : 0)
              : Number(firstSheet.taxPct ?? 9);
            const effCommissionPct = firstSheet.commissionMode === "VAL"
              ? (firstCalc.costTotal > 0 ? Math.round((firstCalc.commissionAmt / firstCalc.costTotal) * 10000) / 100 : 0)
              : Number(firstSheet.commissionPct ?? 0);
            const meta = sheets.map((s, idx) => ({
              code: s.code || `EST-${idx + 1}`,
              scopeTitle: s.scopeTitle || "",
              profitPct: Number(s.profitPct ?? 35),
              profitMode: s.profitMode || "PCT",
              taxPct: Number(s.taxPct ?? 9),
              taxMode: s.taxMode || "PCT",
              commissionPct: Number(s.commissionPct ?? 0),
              commissionMode: s.commissionMode || "PCT",
              quoteValue: s.quoteValue ?? "",
              lineCount: (s.lines || []).filter((l: any) => String(l.description || "").trim().length > 0).length,
            }));
            const cleanNotes = stripSheetMeta(form.notes);
            const packedNotes = `${cleanNotes ? `${cleanNotes}\n` : ""}<!--EST_SHEETS:${JSON.stringify(meta)}-->\n<!--EST_SELECTIONS:${JSON.stringify(estSelectedQuotes)}-->`;
            const readableScope = sheets
              .map((s, idx) => `${s.code || `EST-${idx + 1}`}${s.scopeTitle ? `: ${s.scopeTitle}` : ""}`)
              .join(" | ");
            submitForm("estimation", {
              ...form,
              status: targetStatus,
              lines: flatLines,
              purchaseTotal: Math.round(headTotals.purchaseTotal * 100) / 100,
              labourTotal: Math.round(headTotals.labourTotal * 100) / 100,
              overheadTotal: Math.round(headTotals.overheadTotal * 100) / 100,
              miscTotal: Math.round(headTotals.miscTotal * 100) / 100,
              profitMarkupPct: effProfitPct,
              provisionRatePct: effTaxPct,
              commissionPct: effCommissionPct,
              proposedQuoteValue: finalGrandTotal,
              scopeSummary: readableScope || form.scopeSummary || "",
              notes: packedNotes,
            });
          };

          const handleSubmitEstimation = (e: React.FormEvent) => {
            e.preventDefault();
            saveEstimation("COMPLETED");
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

              {/* Link Finalized BOR (Top of Estimation Modal) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  <Field label="Link Finalized BOR (Auto-Loads Requirement Items)" required={!editingId}>
                    <Select
                      required={!editingId}
                      value={form.borId || ""}
                      onChange={(e) => {
                        const b = (data.bors || []).find((x: any) => x.id === e.target.value);
                        if (b) {
                          setForm((prev) => ({
                            ...prev,
                            borId: b.id,
                            enquiryId: b.enquiryId || prev.enquiryId,
                            companyName: b.companyName || prev.companyName,
                            scopeOfWorks: b.scopeOfWorks || prev.scopeOfWorks || "",
                            sheets: [
                              {
                                code: "EST-1",
                                scopeTitle: b.projectTitle || prev.scopeSummary || "",
                                profitPct: 35,
                                taxPct: 9,
                                commissionPct: 0,
                                quoteValue: "",
                                lines: (b.lines || []).map((l: any) => ({
                                  head: l.description || "PURCHASE",
                                  description: l.itemName,
                                  unit: l.unit || "NOS",
                                  duration: l.notes || "",
                                  qty: Number(l.qty || 1),
                                  unitCost: Number(l.unitPrice || 0),
                                })),
                              },
                            ],
                          }));
                        } else {
                          setForm((prev) => ({ ...prev, borId: "" }));
                        }
                      }}
                    >
                      <option value="">-- optional: select Finalized BOR --</option>
                      {(data.bors || [])
                        .filter((b: any) => b.status === "FINALIZED" || b.id === form.borId)
                        .map((b: any) => (
                          <option key={b.id} value={b.id}>{b.borNo} — {b.companyName}</option>
                        ))}
                    </Select>
                  </Field>
                  {form.borId && (
                    <div className="pt-4">
                      <Badge label="Auto-synced with linked BOR" className="bg-emerald-50 text-emerald-700 border-emerald-200" />
                    </div>
                  )}
                </div>
              </div>

              {(() => {
                const normKey = (s: string) => String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
                const firstSheetLines: any[] = sheets[0]?.lines || [];
                const currentVqs: any[] = Array.isArray(form.vendorQuotes) ? form.vendorQuotes : [];
                const oldRatesMap: Record<string, any[]> = data.historicalSupplierRates || {};

                // Build per-item comparison combining Current (New) Pre-Est quotes and Historical (Old) normalized unit rates
                const itemComparisons = firstSheetLines
                  .filter((ln) => String(ln.description || "").trim().length > 0)
                  .map((ln, itemIdx) => {
                    const key = normKey(ln.description);
                    const qty = Number(ln.qty || 1) || 1;
                    const unit = ln.unit || "NOS";

                    // Current Pre-Est quotes for this item
                    const newQuotes: Array<{ vendorName: string; unitRate: number; predictedTotal: number; source: "NEW"; detail: string }> = [];
                    currentVqs.forEach((vq: any) => {
                      let parsed: any = {};
                      try { parsed = JSON.parse(vq?.notes || "{}"); } catch { parsed = {}; }
                      const p = Number(parsed?.itemPrices?.[itemIdx] ?? 0);
                      if (p > 0) {
                        const ur = Math.round((p / qty) * 100) / 100;
                        newQuotes.push({
                          vendorName: vq.vendorName,
                          unitRate: ur,
                          predictedTotal: Math.round(p * 100) / 100,
                          source: "NEW",
                          detail: `Current Pre-Est (${qty} ${unit})`,
                        });
                      }
                    });

                    // Historical (Old) normalized unit rates for this canonical item (exclude current estimation)
                    const oldQuotes: Array<{ vendorName: string; unitRate: number; predictedTotal: number; source: "OLD"; detail: string }> = (oldRatesMap[key] || [])
                      .filter((h: any) => !editingId || h.estId !== editingId)
                      .map((h: any) => ({
                        vendorName: h.vendorName,
                        unitRate: Number(h.unitRate || 0),
                        predictedTotal: Math.round(Number(h.unitRate || 0) * qty * 100) / 100,
                        source: "OLD" as const,
                        detail: `Old ${h.estNo} (${h.sourceQty} ${h.sourceUnit} @ ${formatMoney(h.sourceTotal, "")})`,
                      }));

                    // Merge & rank Low -> High by unitRate
                    const seen = new Set<string>();
                    const allRanked = [...newQuotes, ...oldQuotes]
                      .sort((a, b) => a.unitRate - b.unitRate)
                      .filter((x) => {
                        const k = `${x.source}:${x.vendorName.toLowerCase()}`;
                        if (seen.has(k)) return false;
                        seen.add(k);
                        return true;
                      });

                    return {
                      itemIdx,
                      itemName: ln.description,
                      qty,
                      unit,
                      best: allRanked[0] || null,
                      newQuotes: newQuotes.sort((a, b) => a.unitRate - b.unitRate),
                      oldQuotes: oldQuotes.sort((a, b) => a.unitRate - b.unitRate),
                      allRanked,
                    };
                  });

                // Overall vendor ranking across all items (Old + New combined) + per-item map
                const overallVendorMap = new Map<string, { vendorName: string; source: string; covered: number; predictedSum: number; byItem: Record<number, { unitRate: number; predictedTotal: number; rank: number }> }>();
                itemComparisons.forEach((ic) => {
                  ic.allRanked.forEach((q, rankIdx) => {
                    const k = `${q.vendorName.toLowerCase()}::${q.source}`;
                    const cur = overallVendorMap.get(k) || { vendorName: q.vendorName, source: q.source, covered: 0, predictedSum: 0, byItem: {} };
                    cur.covered += 1;
                    cur.predictedSum = Math.round((cur.predictedSum + q.predictedTotal) * 100) / 100;
                    cur.byItem[ic.itemIdx] = { unitRate: q.unitRate, predictedTotal: q.predictedTotal, rank: rankIdx + 1 };
                    overallVendorMap.set(k, cur);
                  });
                });
                const overallRanked = Array.from(overallVendorMap.values()).sort((a, b) => b.covered - a.covered || a.predictedSum - b.predictedSum);
                const chosenItemsCount = Object.keys(estSelectedQuotes).length;
                const chosenSplitTotal = Math.round(
                  itemComparisons.reduce((s, ic) => s + (estSelectedQuotes[ic.itemIdx]?.predictedTotal || 0), 0) * 100,
                ) / 100;

                const toggleItemVendorPrice = (
                  itemIdx: number,
                  q: { vendorName: string; source: string; unitRate: number; predictedTotal: number },
                ) => {
                  const cur = estSelectedQuotes[itemIdx];
                  const isSame = cur?.vendorName === q.vendorName && cur?.source === q.source;
                  setEstSelectedQuotes((prev) => {
                    const next = { ...prev };
                    if (isSame) delete next[itemIdx];
                    else next[itemIdx] = q;
                    return next;
                  });
                  const nextSheets = [...sheets];
                  if (nextSheets[0]) {
                    const s0 = { ...nextSheets[0] };
                    s0.lines = (s0.lines || []).map((ln: any, lIdx: number) =>
                      lIdx === itemIdx ? { ...ln, unitCost: isSame ? 0 : q.unitRate } : ln,
                    );
                    nextSheets[0] = s0;
                    setSheets(nextSheets);
                  }
                };

                if (itemComparisons.length === 0) return null;

                return (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900">Predictive Supplier Comparison &amp; Rate Intelligence</span>
                        <span className="ml-2 text-[11px] text-slate-500">
                          Click any supplier price in any panel to add or switch its rate directly in Estimation
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {chosenItemsCount > 0 && (
                          <span className="rounded-full border border-brand-200 bg-brand-50 px-2.5 py-1 text-[11px] font-semibold text-brand-800">
                            Selected: {chosenItemsCount}/{itemComparisons.length} · {formatMoney(chosenSplitTotal, form.currency || "AED")}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 4-Option Comparison Tabs */}
                    <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
                      {[
                        { id: "BEST" as const, label: "1. Best Supplier (Each Item)" },
                        { id: "NEW" as const, label: `2. New Suppliers (${currentVqs.length})` },
                        { id: "OLD" as const, label: "3. Old Suppliers (Predictive)" },
                        { id: "ALL" as const, label: `4. Other — All Vendors Ranking (${overallRanked.length})` },
                      ].map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setEstVendorTab(t.id)}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${estVendorTab === t.id ? "bg-slate-900 text-white" : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"}`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>

                    {estVendorTab === "ALL" ? (
                      <div className="space-y-2">
                        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase text-slate-500">
                                <th className="py-1.5 px-2.5 whitespace-nowrap">Rank</th>
                                <th className="py-1.5 px-2.5 whitespace-nowrap">Supplier</th>
                                <th className="py-1.5 px-2.5 whitespace-nowrap">Type</th>
                                <th className="py-1.5 px-2.5 whitespace-nowrap">Covered</th>
                                {itemComparisons.map((ic) => (
                                  <th key={ic.itemIdx} className="py-1.5 px-2.5 whitespace-nowrap">
                                    <div>{ic.itemName}</div>
                                    <div className="text-[9px] font-normal text-slate-400">{ic.qty} {ic.unit}</div>
                                  </th>
                                ))}
                                <th className="py-1.5 px-2.5 text-right whitespace-nowrap">Predicted Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {overallRanked.length === 0 ? (
                                <tr><td colSpan={5 + itemComparisons.length} className="py-3 text-center text-slate-400">No supplier rate history or Pre-Est quotes yet.</td></tr>
                              ) : overallRanked.map((ov, rIdx) => {
                                const rankCls = rIdx === 0
                                  ? "bg-brand-600 text-white border-brand-600"
                                  : rIdx === 1
                                    ? "bg-slate-800 text-white border-slate-800"
                                    : rIdx === 2
                                      ? "bg-slate-200 text-slate-800 border-slate-300"
                                      : "bg-slate-50 text-slate-500 border-slate-200";
                                return (
                                <tr key={`${ov.vendorName}-${ov.source}-${rIdx}`}>
                                  <td className="py-1.5 px-2.5 whitespace-nowrap">
                                    <span className={`inline-block rounded border px-2 py-0.5 font-mono font-bold ${rankCls}`}>#{rIdx + 1}</span>
                                  </td>
                                  <td className="py-1.5 px-2.5 font-semibold text-slate-900 whitespace-nowrap">{ov.vendorName}</td>
                                  <td className="py-1.5 px-2.5 whitespace-nowrap">
                                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${ov.source === "NEW" ? "bg-emerald-50 text-emerald-700" : "bg-sky-50 text-sky-700"}`}>
                                      {ov.source === "NEW" ? "New" : "Old"}
                                    </span>
                                  </td>
                                  <td className="py-1.5 px-2.5 whitespace-nowrap">{ov.covered} / {itemComparisons.length}</td>
                                  {itemComparisons.map((ic) => {
                                    const cell = ov.byItem[ic.itemIdx];
                                    const chosen = estSelectedQuotes[ic.itemIdx];
                                    const isCellSelected = Boolean(cell && chosen?.vendorName === ov.vendorName && chosen?.source === ov.source);
                                    const cellCls = cell?.rank === 1
                                      ? "text-brand-700 font-bold"
                                      : cell?.rank === 2
                                        ? "text-slate-900 font-semibold"
                                        : cell?.rank === 3
                                          ? "text-slate-600 font-medium"
                                          : "text-slate-500";
                                    return (
                                      <td key={ic.itemIdx} className="py-1 px-2 whitespace-nowrap font-mono">
                                        {cell ? (
                                          <button
                                            type="button"
                                            title="Click to apply this supplier rate to Estimation"
                                            onClick={() =>
                                              toggleItemVendorPrice(ic.itemIdx, {
                                                vendorName: ov.vendorName,
                                                source: ov.source,
                                                unitRate: cell.unitRate,
                                                predictedTotal: cell.predictedTotal,
                                              })
                                            }
                                            className={`w-full text-left rounded-md px-1.5 py-1 transition cursor-pointer ${cellCls} ${isCellSelected ? "bg-brand-50 ring-2 ring-brand-600" : "hover:bg-slate-100"}`}
                                          >
                                            {formatMoney(cell.predictedTotal, "")}
                                            <span className="ml-1 text-[9px] text-slate-400">({formatMoney(cell.unitRate, "")}/{ic.unit})</span>
                                          </button>
                                        ) : (
                                          <span className="px-1.5 text-slate-300">—</span>
                                        )}
                                      </td>
                                    );
                                  })}
                                  <td className="py-1.5 px-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">{formatMoney(ov.predictedSum, form.currency || "AED")}</td>
                                </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase text-slate-500">
                              <th className="py-1.5 px-2.5">Item</th>
                              <th className="py-1.5 px-2.5">Current Qty</th>
                              <th className="py-1.5 px-2.5">
                                {estVendorTab === "BEST" ? "Choose Supplier (Old / New)" : estVendorTab === "NEW" ? "Choose New Supplier (Pre-Est)" : "Choose Old Supplier (Predictive)"}
                              </th>
                              <th className="py-1.5 px-2.5 text-right">Chosen Unit Rate</th>
                              <th className="py-1.5 px-2.5 text-right">Predicted Total</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {itemComparisons.map((ic) => {
                              const list = estVendorTab === "BEST" ? ic.allRanked : estVendorTab === "NEW" ? ic.newQuotes : ic.oldQuotes;
                              const chosen = estSelectedQuotes[ic.itemIdx] || null;
                              return (
                                <tr key={ic.itemIdx}>
                                  <td className="py-1.5 px-2.5 font-semibold text-slate-900">{ic.itemName}</td>
                                  <td className="py-1.5 px-2.5 whitespace-nowrap text-slate-600">{ic.qty} {ic.unit}</td>
                                  <td className="py-1.5 px-2.5">
                                    {list.length === 0 ? (
                                      <span className="text-slate-400">No quote history</span>
                                    ) : (
                                      <div className="flex flex-wrap items-center gap-1">
                                        {list.slice(0, 3).map((q, qIdx) => {
                                          const badgeCls = qIdx === 0
                                            ? "bg-brand-50/50 text-slate-900 border-brand-300"
                                            : qIdx === 1
                                              ? "bg-slate-100/80 text-slate-800 border-slate-300"
                                              : "bg-white text-slate-600 border-slate-200";
                                          const numCls = qIdx === 0
                                            ? "bg-brand-600 text-white"
                                            : qIdx === 1
                                              ? "bg-slate-800 text-white"
                                              : "bg-slate-200 text-slate-700";
                                          const isSelected = chosen?.vendorName === q.vendorName && chosen?.source === q.source;
                                          return (
                                            <button
                                              key={qIdx}
                                              type="button"
                                              onClick={() =>
                                                toggleItemVendorPrice(ic.itemIdx, {
                                                  vendorName: q.vendorName,
                                                  source: q.source,
                                                  unitRate: q.unitRate,
                                                  predictedTotal: q.predictedTotal,
                                                })
                                              }
                                              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[10px] font-medium border transition cursor-pointer ${badgeCls} ${isSelected ? "ring-2 ring-slate-900" : "hover:border-slate-400"}`}
                                            >
                                              <span className={`rounded px-1 py-0.2 font-mono text-[9px] font-bold ${numCls}`}>#{qIdx + 1}</span>
                                              <span className="font-semibold">{q.vendorName}</span>
                                              <span className="text-slate-500">({q.source === "NEW" ? "New" : "Old"}: {formatMoney(q.unitRate, "")}/{ic.unit})</span>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-1.5 px-2.5 text-right font-mono text-slate-700">{chosen ? formatMoney(chosen.unitRate, "") : "—"}</td>
                                  <td className="py-1.5 px-2.5 text-right font-mono font-bold text-emerald-700">{chosen ? formatMoney(chosen.predictedTotal, form.currency || "AED") : "—"}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()}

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

              <Field label="Scope of Work">
                <Textarea
                  rows={3}
                  value={form.scopeOfWorks || ""}
                  onChange={(e) => {
                    const text = e.target.value;
                    const next = sheets.map((s, i) => (i === 0 ? { ...s, scopeTitle: followTitle(s.scopeTitle, form.scopeOfWorks, text) } : s));
                    setForm((prev) => ({ ...prev, scopeOfWorks: text, sheets: next }));
                  }}
                />
              </Field>

              {/* Multi-Scope Estimation Sheets */}
              <div className="space-y-3">
                {sheetCalcs.map(({ sheet, costTotal, profitAmt, taxAmt, commissionAmt, grandTotal }, sIdx) => (
                  <div key={sIdx} className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm">
                    <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                      <span className="inline-flex items-center rounded-md border border-brand-200 bg-brand-50 px-2 py-0.5 font-mono text-xs font-bold text-brand-700">
                        {sheet.code || `EST-${sIdx + 1}`}
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Project title</span>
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
                      <DecimalsBox decimals={decimalQty(`est-${editingId || "new"}-${sIdx}`, sheet.lines)} />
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
                            <QtyInput
                              className="col-span-1"
                              decimals={decimalQty(`est-${editingId || "new"}-${sIdx}`, sheet.lines)}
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
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-semibold uppercase text-emerald-700">Profit</span>
                            <div className="flex items-center gap-1">
                              <div className="inline-flex rounded border border-slate-200 bg-slate-50 p-0.5 text-[9px] font-semibold">
                  <button type="button" onClick={() => { const next = [...sheets]; next[sIdx] = { ...sheet, profitMode: "PCT" }; setSheets(next); }} className={`rounded px-1.5 py-0.5 ${(sheet.profitMode || "PCT") === "PCT" ? "bg-emerald-600 text-white" : "text-slate-500"}`}>%</button>
                  <button type="button" onClick={() => { const next = [...sheets]; next[sIdx] = { ...sheet, profitMode: "VAL" }; setSheets(next); }} className={`rounded px-1.5 py-0.5 ${sheet.profitMode === "VAL" ? "bg-emerald-600 text-white" : "text-slate-500"}`}>Val</button>
                              </div>
                              <span className="font-mono font-semibold text-emerald-700">{formatMoney(profitAmt, "")}</span>
                            </div>
                          </div>
                          <Input
                            className="mt-1"
                            type="number"
                            step="0.01"
                            placeholder={sheet.profitMode === "VAL" ? "Amount" : "%"}
                            value={sheet.profitPct ?? (sheet.profitMode === "VAL" ? 0 : 35)}
                            onChange={(e) => {
                              const next = [...sheets];
                              next[sIdx] = { ...sheet, profitPct: e.target.value };
                              setSheets(next);
                            }}
                          />
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-semibold uppercase text-sky-700">Corp. Tax</span>
                            <div className="flex items-center gap-1">
                              <div className="inline-flex rounded border border-slate-200 bg-slate-50 p-0.5 text-[9px] font-semibold">
                  <button type="button" onClick={() => { const next = [...sheets]; next[sIdx] = { ...sheet, taxMode: "PCT" }; setSheets(next); }} className={`rounded px-1.5 py-0.5 ${(sheet.taxMode || "PCT") === "PCT" ? "bg-sky-600 text-white" : "text-slate-500"}`}>%</button>
                  <button type="button" onClick={() => { const next = [...sheets]; next[sIdx] = { ...sheet, taxMode: "VAL" }; setSheets(next); }} className={`rounded px-1.5 py-0.5 ${sheet.taxMode === "VAL" ? "bg-sky-600 text-white" : "text-slate-500"}`}>Val</button>
                              </div>
                              <span className="font-mono font-semibold text-sky-700">{formatMoney(taxAmt, "")}</span>
                            </div>
                          </div>
                          <Input
                            className="mt-1"
                            type="number"
                            step="0.01"
                            placeholder={sheet.taxMode === "VAL" ? "Amount" : "%"}
                            value={sheet.taxPct ?? (sheet.taxMode === "VAL" ? 0 : 9)}
                            onChange={(e) => {
                              const next = [...sheets];
                              next[sIdx] = { ...sheet, taxPct: e.target.value };
                              setSheets(next);
                            }}
                          />
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-semibold uppercase text-rose-600">Commission</span>
                            <div className="flex items-center gap-1">
                              <div className="inline-flex rounded border border-slate-200 bg-slate-50 p-0.5 text-[9px] font-semibold">
                  <button type="button" onClick={() => { const next = [...sheets]; next[sIdx] = { ...sheet, commissionMode: "PCT" }; setSheets(next); }} className={`rounded px-1.5 py-0.5 ${(sheet.commissionMode || "PCT") === "PCT" ? "bg-rose-600 text-white" : "text-slate-500"}`}>%</button>
                  <button type="button" onClick={() => { const next = [...sheets]; next[sIdx] = { ...sheet, commissionMode: "VAL" }; setSheets(next); }} className={`rounded px-1.5 py-0.5 ${sheet.commissionMode === "VAL" ? "bg-rose-600 text-white" : "text-slate-500"}`}>Val</button>
                              </div>
                              <span className="font-mono font-semibold text-rose-600">{formatMoney(commissionAmt, "")}</span>
                            </div>
                          </div>
                          <Input
                            className="mt-1"
                            type="number"
                            step="0.01"
                            placeholder={sheet.commissionMode === "VAL" ? "Amount" : "%"}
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

              <FormDraft id={`${modal}-${editingId || form.enquiryId || form.recordId || "new"}`} value={{ ...form, selectedQuotes: estSelectedQuotes }} onChange={({ selectedQuotes, ...rest }) => { setForm(rest); setEstSelectedQuotes(selectedQuotes || {}); }} saveButton={false} />
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button>
                <Button variant="secondary" type="button" data-draft-send onClick={() => saveEstimation("DRAFT")}>Save as Draft</Button>
                <Button type="submit">Completed</Button>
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
                        <th className="py-2 px-2 w-28">Qty / Unit<DecimalsBox decimals={decimalQty(`boq-${editingId || "new"}`, lines)} /></th>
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
                                <QtyInput
                                  className="w-14"
                                  decimals={decimalQty(`boq-${editingId || "new"}`, lines)}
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

              {/* Link Finalized BOR + 3-Vendor Comparison (Auto-Ranked Low → High) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  <Field label="Link Finalized BOR (Auto-Loads Requirement Items)" required={!editingId}>
                    <Select
                      required={!editingId}
                      value={form.borId || ""}
                      onChange={(e) => {
                        const b = (data.bors || []).find((x: any) => x.id === e.target.value);
                        if (b) {
                          setForm((prev) => ({
                            ...prev,
                            borId: b.id,
                            enquiryId: b.enquiryId || prev.enquiryId,
                            companyName: b.companyName || prev.companyName,
                            scopeOfWorks: b.scopeOfWorks || prev.scopeOfWorks || "",
                            sheets: [
                              {
                                code: "EST-1",
                                scopeTitle: b.projectTitle || prev.scopeSummary || "",
                                profitPct: 35,
                                taxPct: 9,
                                commissionPct: 0,
                                quoteValue: "",
                                lines: (b.lines || []).map((l: any) => ({
                                  head: l.description || "PURCHASE",
                                  description: l.itemName,
                                  unit: l.unit || "NOS",
                                  duration: l.notes || "",
                                  qty: Number(l.qty || 1),
                                  unitCost: Number(l.unitPrice || 0),
                                })),
                              },
                            ],
                          }));
                        } else {
                          setForm((prev) => ({ ...prev, borId: "" }));
                        }
                      }}
                    >
                      <option value="">-- optional: select Finalized BOR --</option>
                      {(data.bors || [])
                        .filter((b: any) => b.status === "FINALIZED" || b.id === form.borId)
                        .map((b: any) => (
                          <option key={b.id} value={b.id}>{b.borNo} — {b.companyName} ({formatMoney(b.totalAmount || 0, "AED")})</option>
                        ))}
                    </Select>
                  </Field>
                  {form.borId && (
                    <div className="pt-4">
                      <Badge label="Auto-synced with linked BOR" className="bg-emerald-50 text-emerald-700 border-emerald-200" />
                    </div>
                  )}
                </div>
              </div>

              <Field label="Remarks">
                <Textarea rows={2} value={form.remarks || ""} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="Internal notes about this BOQ (procurement strategy, vendor instructions, ...)" />
              </Field>

              <FormDraft id={`${modal}-${editingId || form.enquiryId || form.recordId || "new"}`} value={form} onChange={setForm} saveButton={false} />
              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button>
                <Button variant="secondary" type="button" data-draft-send onClick={() => submitBoq("DRAFT")}>Save Draft</Button>
                <Button type="submit">{editingId ? "Save Changes" : "Create BOQ"}</Button>
              </div>
            </form>
          );
        })()}
      </Modal>

      <Modal open={modal === "quotation"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Quotation" : "New Quotation"} maxWidth="max-w-4xl">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submitForm("quotation", form); }}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Company Name" required><Input required value={form.companyName || ""} onChange={(e) => setForm({ ...form, companyName: e.target.value })} /></Field>
            <Field label="Subject" required><Input required value={form.subject || ""} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Commercial offer subject" /></Field>
            <Field label="Project Name"><Input value={form.projectName || ""} onChange={(e) => setForm({ ...form, projectName: e.target.value })} /></Field>
          </div>
          {!editingId && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Link Enquiry (Optional)"><Select value={form.enquiryId || ""} onChange={(e) => setForm({ ...form, enquiryId: e.target.value })}><option value="">None</option>{data.enquiries.map((e: any) => <option key={e.id} value={e.id}>{e.inquiryNo} — {e.companyName}</option>)}</Select></Field>
                <Field label={editingId ? "Linked Estimation" : "Approved Estimation"} required={!editingId}><Select required={!editingId} value={form.estimationId || ""} onChange={(e) => {
                  const est = data.estimations.find((x: any) => x.id === e.target.value);
                  const start = quotationStart(est);
                  const isStandard = !form.scopeIncludes || (data.quoteTemplates || []).some((t: any) => t.scopeIncludes === form.scopeIncludes);
                  setForm({ ...form, estimationId: e.target.value, ...(est ? { enquiryId: form.enquiryId || est.enquiryId, companyName: form.companyName || est.companyName, subject: form.subject || start.subject, projectName: form.projectName || start.projectName, scopeIncludes: isStandard ? start.scopeIncludes : form.scopeIncludes } : {}) });
                }}><option value="">{editingId ? "None" : "Choose an approved estimation"}</option>{data.estimations.filter((e: any) => e.status === "APPROVED" || e.id === form.estimationId).map((e: any) => <option key={e.id} value={e.id}>{e.estNo} — {e.companyName}</option>)}</Select></Field>
              </div>
              {(() => {
                const linkedEst = (data.estimations || []).find((x: any) => x.id === form.estimationId);
                const vqs: any[] = Array.isArray(linkedEst?.vendorQuotes) ? linkedEst.vendorQuotes.filter((v: any) => v.vendorName && v.vendorName !== "Direct / No Supplier" && v.vendorName !== "Remarks Only") : [];
                if (!linkedEst || vqs.length === 0) return null;
                const estLines = linkedEst.lines || [];
                const buildVendorLines = (vq: any) => {
                  let parsed: any = {};
                  try { parsed = JSON.parse(vq?.notes || "{}"); } catch { parsed = {}; }
                  const itemPrices = parsed?.itemPrices || {};
                  const picked = estLines
                    .map((ln: any, idx: number) => {
                      const p = Number(itemPrices[idx] ?? 0);
                      if (p <= 0) return null;
                      const qty = Number(ln.qty || 1) || 1;
                      return {
                        description: ln.description,
                        duration: ln.duration || "",
                        unit: ln.unit || "LOT",
                        qty,
                        unitPrice: Math.round((p / qty) * 100) / 100,
                      };
                    })
                    .filter(Boolean);
                  return picked.length > 0 ? picked : estLines.map((ln: any) => ({
                    description: ln.description,
                    duration: ln.duration || "",
                    unit: ln.unit || "LOT",
                    qty: Number(ln.qty || 1),
                    unitPrice: Number(ln.unitCost || 0),
                  }));
                };
                return (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-700">Vendor Quotation Scope:</span>
                      <Select
                        className="max-w-xs"
                        value={form.selectedVendorFilter || ""}
                        onChange={(e) => {
                          const vName = e.target.value;
                          if (!vName) {
                            updateQuoteLines(estLines.map((ln: any) => ({
                              description: ln.description,
                              duration: ln.duration || "",
                              unit: ln.unit || "LOT",
                              qty: Number(ln.qty || 1),
                              unitPrice: Number(ln.unitCost || 0),
                            })));
                            setForm((prev) => ({ ...prev, selectedVendorFilter: "", subject: linkedEst.scopeSummary || prev.subject }));
                            return;
                          }
                          const vq = vqs.find((x: any) => x.vendorName === vName);
                          if (vq) {
                            const vLines = buildVendorLines(vq);
                            updateQuoteLines(vLines);
                            setForm((prev) => ({
                              ...prev,
                              selectedVendorFilter: vName,
                              subject: `${linkedEst.scopeSummary || "Commercial Offer"} — ${vName}`,
                            }));
                          }
                        }}
                      >
                        <option value="">All Estimation Items (Combined)</option>
                        {vqs.map((vq: any) => (
                          <option key={vq.id || vq.vendorName} value={vq.vendorName}>{vq.vendorName}</option>
                        ))}
                      </Select>
                    </div>
                    {vqs.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            let createdCount = 0;
                            for (const vq of vqs) {
                              const vLines = buildVendorLines(vq);
                              const sub = Math.round(vLines.reduce((s: number, l: any) => s + Number(l.qty || 1) * Number(l.unitPrice || 0), 0) * 100) / 100;
                              await apiFetch("/api/v1/crm", {
                                method: "POST",
                                body: JSON.stringify({
                                  ...form,
                                  entity: "quotation",
                                  subject: `${form.subject || linkedEst.scopeSummary || "Commercial Offer"} — ${vq.vendorName}`,
                                  lines: vLines,
                                  subtotal: sub,
                                }),
                              });
                              createdCount += 1;
                            }
                            await load();
                            setModal(null);
                            setTab("quotations");
                            setFeedback({ type: "success", text: `Created ${createdCount} separated vendor quotations from ${linkedEst.estNo}` });
                          } catch (err) {
                            setFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to create vendor quotations" });
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        Generate Separate Quotations ({vqs.length} Vendors)
                      </Button>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
          <div className="rounded-lg border border-slate-200 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex flex-wrap items-center gap-3"><span className="text-xs font-semibold text-slate-700">Commercial Offer Line Items</span><DecimalsBox decimals={decimalQty(`quote-${editingId || "new"}`, form.lines)} /></span>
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
                <QtyInput className="col-span-2" decimals={decimalQty(`quote-${editingId || "new"}`, form.lines)} value={ln.qty ?? 1} onChange={(e) => {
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
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Inclusions (Scope Includes)"><Textarea rows={2} value={form.scopeIncludes || ""} onChange={(e) => setForm({ ...form, scopeIncludes: e.target.value })} /></Field>
            <Field label="Excludes (Scope Excludes)"><Textarea rows={2} value={form.scopeExcludes || ""} onChange={(e) => setForm({ ...form, scopeExcludes: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Ref Drawings (Attach Only)">
              {(() => {
                let drawingDocs: Array<{ name: string; url?: string }> = [];
                if (form.refDrawings) {
                  try {
                    const parsed = JSON.parse(form.refDrawings);
                    if (Array.isArray(parsed)) drawingDocs = parsed;
                  } catch {
                    drawingDocs = String(form.refDrawings).split(",").map((s) => ({ name: s.trim() })).filter((d) => d.name);
                  }
                }
                return (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-2.5">
                    <input
                      type="file"
                      multiple
                      accept=".pdf,.dwg,.png,.jpg,.jpeg,.doc,.docx"
                      className="w-full text-[11px]"
                      onChange={async (e) => {
                        const { docs } = await uploadFilesToServer(e.target.files);
                        if (docs.length > 0) {
                          const merged = [...drawingDocs, ...docs];
                          setForm({ ...form, refDrawings: JSON.stringify(merged) });
                        }
                      }}
                    />
                    {drawingDocs.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {drawingDocs.map((d, dIdx) => (
                          <span key={dIdx} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() => openDocPreview(d.name, "Ref Drawing", undefined, d.url)}
                              className="inline-flex items-center gap-1 text-brand-700 hover:underline"
                            >
                              <Eye className="h-3 w-3" /> {d.name}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const next = drawingDocs.filter((_, i) => i !== dIdx);
                                setForm({ ...form, refDrawings: next.length ? JSON.stringify(next) : "" });
                              }}
                              className="text-slate-400 hover:text-rose-600"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </Field>
            <Field label="Terms & Conditions"><Textarea rows={2} value={form.termsConditions || ""} onChange={(e) => setForm({ ...form, termsConditions: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Payment Terms"><Input value={form.paymentTerms || ""} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} placeholder="50% Advance / 50% Handover" /></Field>
            <Field label="Delivery / Duration Assumptions"><Input value={form.deliveryAssumptions || ""} onChange={(e) => setForm({ ...form, deliveryAssumptions: e.target.value })} /></Field>
          </div>
          <Field label="Remarks"><Textarea rows={2} value={form.remarks || ""} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></Field>
          {(() => {
            let optLines: Array<{ description: string; duration?: string; qty: number; unitPrice: number }> = [];
            if (form.optionalOfferLines) {
              try { optLines = JSON.parse(form.optionalOfferLines); } catch {}
            }
            const hasOpt = Boolean(form.optionalOfferHeading || optLines.length > 0);
            return (
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hasOpt}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setForm({
                            ...form,
                            optionalOfferHeading: form.optionalOfferHeading || "Optional Additional Scope",
                            optionalOfferLines: JSON.stringify(optLines.length ? optLines : [{ description: "", duration: "5 DAYS", qty: 1, unitPrice: 0 }]),
                          });
                        } else {
                          setForm({ ...form, optionalOfferHeading: "", optionalOfferLines: "" });
                        }
                      }}
                    />
                    <span>Print an Optional Offer on this quotation</span>
                  </label>
                  {hasOpt && (
                    <Button
                      size="sm"
                      type="button"
                      variant="secondary"
                      onClick={() => setForm({ ...form, optionalOfferLines: JSON.stringify([...optLines, { description: "", duration: "5 DAYS", qty: 1, unitPrice: 0 }]) })}
                    >
                      + Add Optional Line
                    </Button>
                  )}
                </div>
                {hasOpt && (
                  <>
                    <Input placeholder="Optional Offer Heading" value={form.optionalOfferHeading || ""} onChange={(e) => setForm({ ...form, optionalOfferHeading: e.target.value })} />
                    {optLines.map((ol, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <Input className="col-span-5" placeholder="Description" value={ol.description} onChange={(e) => { const next = [...optLines]; next[idx] = { ...ol, description: e.target.value }; setForm({ ...form, optionalOfferLines: JSON.stringify(next) }); }} />
                        <Input className="col-span-2" placeholder="Duration" value={ol.duration || ""} onChange={(e) => { const next = [...optLines]; next[idx] = { ...ol, duration: e.target.value }; setForm({ ...form, optionalOfferLines: JSON.stringify(next) }); }} />
                        <QtyInput className="col-span-2" decimals={decimalQty(`quote-${editingId || "new"}`, form.lines)} value={ol.qty} onChange={(e) => { const next = [...optLines]; next[idx] = { ...ol, qty: Number(e.target.value) }; setForm({ ...form, optionalOfferLines: JSON.stringify(next) }); }} />
                        <Input className="col-span-2" type="number" step="0.01" placeholder="Rate" value={ol.unitPrice} onChange={(e) => { const next = [...optLines]; next[idx] = { ...ol, unitPrice: Number(e.target.value) }; setForm({ ...form, optionalOfferLines: JSON.stringify(next) }); }} />
                        <button type="button" onClick={() => { const next = optLines.filter((_, i) => i !== idx); setForm({ ...form, optionalOfferLines: next.length ? JSON.stringify(next) : "" }); }} className="col-span-1 text-rose-500 hover:text-rose-700"><X className="h-3.5 w-3.5" /></button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            );
          })()}
          <FormDraft id={`${modal}-${editingId || form.enquiryId || form.recordId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit">{editingId ? "Save Changes" : "Create Quotation"}</Button></div>
        </form>
      </Modal>

      <Modal open={modal === "activity"} onClose={() => { setModal(null); setEditingId(null); }} title={editingId ? "Edit Follow-up" : form.recordLabel ? `New Follow-up: ${form.recordLabel}` : "New Follow-up"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submitForm("activity", form); }}>
          {!editingId && !form.recordLabel && (() => {
            const stage = form.stage || "LEAD";
            const records: Array<{ id: string; label: string }> =
              stage === "LEAD"
                ? (data.leads || []).filter((l: any) => !l.enquiryId && l.status !== "CLOSED").map((l: any) => ({ id: l.id, label: `${l.leadNo} — ${l.companyName || l.senderName || "Unknown"}` }))
                : stage === "ENQUIRY"
                  ? (data.enquiries || []).map((e: any) => ({ id: e.id, label: `${e.inquiryNo} — ${e.companyName}` }))
                  : (data.quotations || []).filter((x: any) => x.clientStage === "SENT").map((x: any) => ({ id: x.id, label: `${x.quoteNo} — ${x.companyName}` }));
            return (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Type">
                  <Select value={stage} onChange={(e) => setForm({ ...form, stage: e.target.value, recordId: "" })}>
                    {FOLLOW_UP_TYPES.map((t) => <option key={t.stage} value={t.stage}>{t.label}</option>)}
                  </Select>
                </Field>
                <Field label={FOLLOW_UP_TYPES.find((t) => t.stage === stage)?.record || "Record"} required>
                  <Select required value={form.recordId || ""} onChange={(e) => setForm({ ...form, stage, recordId: e.target.value })}>
                    <option value="">Select</option>
                    {records.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                  </Select>
                </Field>
              </div>
            );
          })()}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Assigned To">
              <Select value={form.assignedUserId || ""} onChange={(e) => setForm({ ...form, assignedUserId: e.target.value })}>
                <option value="">{editingId ? form.assignedTo || "Not assigned" : "Me"}</option>
                {peopleFor("followup").map((u: any) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
              </Select>
            </Field>
            <Field label="Due Date" required><Input type="date" required value={form.dueDate || ""} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></Field>
          </div>
          <Field label="Title" required={Boolean(editingId)}><Input required={Boolean(editingId)} value={form.title || ""} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Leave empty to use the record's name" /></Field>
          <Field label="Notes"><Textarea rows={2} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <FormDraft id={`${modal}-${editingId || form.enquiryId || form.recordId || "new"}`} value={form} onChange={setForm} />
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setModal(null)}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></div>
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
                <FormDraft id={`clarify-${clarifyEnqId}`} value={{ question: clarifyQuestion, channel: clarifyChannel }} onChange={(v) => { setClarifyQuestion(v.question); setClarifyChannel(v.channel); }} />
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
                  "Inspection verified — moved to Report Creation",
                );
                if (res?.ok) {
                  setViewInspectionId(null);
                  setPortfolioId(null);
                  setTab("report_creation");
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
            <FormDraft id={`verify-inspection-${scopeInsp.id}`} value={scopeForm} onChange={setScopeForm} />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" type="button" onClick={() => setScopeInsp(null)}>Cancel</Button>
              <Button type="submit" variant={scopeForm.decision === "REWORK_REQUIRED" ? "danger" : "primary"}>{scopeForm.decision === "REWORK_REQUIRED" ? "Mark Needs Rework" : "Verify, Send Report & Move to Estimation"}</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* BRANCH ADMIN APPROVAL REASON */}
      <Modal open={Boolean(reasonRequest)} onClose={() => reasonRequest?.resolve(null)} title="Reason for approval" zIndexClass="z-[70]">
        {reasonRequest && (
          <form
            className="space-y-3"
            onSubmit={(ev) => {
              ev.preventDefault();
              reasonRequest.resolve(reasonRequest.text.trim());
            }}
          >
            <p className="text-xs text-slate-600">Your name and reason are kept in the approval history.</p>
            <Field label="Reason" required>
              <Textarea rows={3} required minLength={3} autoFocus value={reasonRequest.text} onChange={(e) => setReasonRequest({ ...reasonRequest, text: e.target.value })} placeholder="For example: the client needs the quotation today" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" type="button" onClick={() => reasonRequest.resolve(null)}>Cancel</Button>
              <Button type="submit" disabled={reasonRequest.text.trim().length < 3}>Approve</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* CLIENT FOLLOW-UP CLOSING NOTE */}
      <Modal open={Boolean(noteRequest)} onClose={() => noteRequest?.resolve(null)} title={noteRequest?.title || ""} zIndexClass="z-[80]">
        {noteRequest && (
          <form
            className="space-y-3"
            onSubmit={(ev) => {
              ev.preventDefault();
              noteRequest.resolve(noteRequest.text.trim());
            }}
          >
            <p className="text-xs text-slate-600">{noteRequest.message}</p>
            <Field label="What did the client say?" required>
              <Textarea rows={3} required minLength={3} autoFocus value={noteRequest.text} onChange={(e) => setNoteRequest({ ...noteRequest, text: e.target.value })} placeholder="For example: Called the client, they agreed to go ahead" />
            </Field>
            <FormDraft id={`note-${noteRequest.title}`} value={noteRequest.text} onChange={(text) => setNoteRequest({ ...noteRequest, text })} local />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" type="button" onClick={() => noteRequest.resolve(null)}>Cancel</Button>
              <Button type="submit" disabled={noteRequest.text.trim().length < 3}>{noteRequest.action}</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* MANDATORY RETURN / REJECTION REASON MODAL (EST-03 / QUO-02) */}
      <Modal
        open={Boolean(rejectModal)}
        onClose={() => setRejectModal(null)}
        title={rejectModal?.entity === "po_verify" ? `Send back ${rejectModal.label}` : `Return ${rejectModal?.label || ""} for Revision`}
      >
        <form
          className="space-y-3"
          onSubmit={async (ev) => {
            ev.preventDefault();
            if (!rejectModal) return;
            if (rejectModal.entity === "estimation_reject") {
              await patch({ entity: "estimation_reject", id: rejectModal.id, stage: rejectModal.stage, rejectionReason: rejectModal.reason }, "Returned to BA for revision");
            } else if (rejectModal.entity === "po_verify") {
              const qt = data.quotations.find((x: any) => x.id === rejectModal.id);
              if (qt) await patch({ ...poDecision(qt, "SEND_BACK"), comments: rejectModal.reason }, "Client PO sent back");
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
              placeholder={rejectModal?.entity === "po_verify" ? "For example: the amount on the PO is lower than our quotation" : "Specify required cost, scope, or pricing corrections..."}
            />
          </Field>
          <FormDraft id={`send-back-${rejectModal?.entity}-${rejectModal?.id}`} value={rejectModal} onChange={setRejectModal} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" type="button" onClick={() => setRejectModal(null)}>Cancel</Button>
            <Button type="submit" variant="danger">{rejectModal?.entity === "po_verify" ? "Send back" : "Return for Rework"}</Button>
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
          <FormDraft id={`link-client-${linkClientEnq?.id}`} value={linkClientId} onChange={setLinkClientId} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setLinkClientEnq(null)}>Cancel</Button>
            <Button type="submit">Link Client</Button>
          </div>
        </form>
      </Modal>

      {/* UPLOAD / RECEIVE PO MODAL */}
      <Modal open={Boolean(poModalQuote)} onClose={() => setPoModalQuote(null)} title={`PO Received — ${poModalQuote?.quoteNo || ""}`}>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!poModalQuote) return;
            const saved = await patch({ entity: "po_receive", id: poModalQuote.id, ...poForm });
            // When it wasn't saved, the form stays open and says why.
            if (!saved) return;
            setPoModalQuote(null);
            const verified = saved.poStatus === "RECEIVED";
            setFeedback({ type: "success", text: verified ? `Client PO ${saved.clientPoNumber} for ${poModalQuote.quoteNo} received and verified. The work order is started in Projects.` : `Client PO ${saved.clientPoNumber} for ${poModalQuote.quoteNo} submitted. It now waits for the Manager to verify it.` });
          }}
        >
          <Field label="PO number (leave empty to generate one)"><Input value={poForm.clientPoNumber} onChange={(e) => setPoForm({ ...poForm, clientPoNumber: e.target.value })} placeholder="e.g. PO-2026-0042" /></Field>
          <Field label="PO Date"><Input type="date" value={poForm.clientPoDate} onChange={(e) => setPoForm({ ...poForm, clientPoDate: e.target.value })} /></Field>
          <Field label="PO Document (PDF / JPG / PNG)" required>
            <Input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => uploadPoFile(e.target.files, (clientPoUrl) => setPoForm((prev) => ({ ...prev, clientPoUrl })))} />
            {poForm.clientPoUrl && (
              <div className="mt-1 inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px]">
  <button type="button" onClick={() => openDocPreview(poForm.clientPoUrl, `PO — ${poModalQuote?.quoteNo || ""}`)} className="inline-flex items-center gap-1 text-brand-700 hover:underline">
                  <Eye className="h-3 w-3" /> Preview: {storedFileName(poForm.clientPoUrl)}
                </button>
  <button type="button" aria-label="Cancel PO file" title="Remove attached PO file" onClick={() => setPoForm({ ...poForm, clientPoUrl: "" })} className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </Field>
          <Field label="Remarks"><Textarea rows={2} value={poForm.poRemarks} onChange={(e) => setPoForm({ ...poForm, poRemarks: e.target.value })} placeholder="Optional notes on received PO" /></Field>
          {feedback?.type === "error" && <p role="alert" className="rounded-lg bg-rose-50 p-2.5 text-sm font-medium text-rose-700">Not saved: {feedback.text}</p>}
          <FormDraft id={`client-po-${poModalQuote?.id}`} value={poForm} onChange={setPoForm} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPoModalQuote(null)}>Cancel</Button>
            <Button type="submit" disabled={!poForm.clientPoUrl && !poModalQuote?.clientPoNumber}>Submit PO</Button>
          </div>
        </form>
      </Modal>

      {/* PO REVISE → BACK TO ESTIMATION MODAL */}
      <Modal open={Boolean(poReviseQuote)} onClose={() => setPoReviseQuote(null)} title={`Revise PO → Back to Estimation (${poReviseQuote?.quoteNo || ""})`}>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!poReviseQuote) return;
            await patch({ entity: "po_revise", id: poReviseQuote.id, remarks: poReviseRemarks }, `Reversed ${poReviseQuote.quoteNo} back to Estimation`);
            setPoReviseQuote(null);
            setPoReviseRemarks("");
            setTab("estimations");
          }}
        >
          <p className="text-xs text-slate-600">
            Revising this quotation will move it back to <strong>Estimation</strong> so you can update rates or reverse further if needed. Enter remarks from previous follow-ups:
          </p>
          <Field label="Revision / Follow-up Remarks" required>
            <Textarea required rows={3} minLength={3} value={poReviseRemarks} onChange={(e) => setPoReviseRemarks(e.target.value)} placeholder="Explain what changed or client feedback from follow-up..." />
          </Field>
          <FormDraft id={`revise-po-${poReviseQuote?.id}`} value={poReviseRemarks} onChange={setPoReviseRemarks} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPoReviseQuote(null)}>Cancel</Button>
            <Button type="submit">Confirm Revise → Estimation</Button>
          </div>
        </form>
      </Modal>

      {/* LEAD → ENQUIRY (WITH OR WITHOUT ATTACHMENTS) */}
      {leadTransferModal && (
        <LeadToEnquiry
          lead={leadTransferModal.lead}
          onClose={() => setLeadTransferModal(null)}
          onUpload={async (files) => (await uploadFilesToServer(files)).docs}
          onPreview={(file) => openDocPreview(file.name, `Lead ${leadTransferModal.lead.leadNo}`, undefined, file.url)}
          onMove={(withFiles, added) => moveLeadToEnquiry(leadTransferModal.lead, leadTransferModal.direct, withFiles, added)}
        />
      )}

      {/* FOLLOW-UP PORTFOLIO MODAL */}
      <Modal
        open={Boolean(viewActivityId)}
        onClose={() => setViewActivityId(null)}
        title="Follow-up Portfolio"
        maxWidth="max-w-3xl"
      >
        {viewActivityId && (() => {
          const act = (data.activities || []).find((x: any) => x.id === viewActivityId);
          if (!act) return <p className="text-xs text-slate-500">Follow-up not found.</p>;
          const logs: any[] = act.logs || [];
          return (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge label={followUpLabel(act.stage)} className="bg-brand-50 text-brand-800 border-brand-200" />
                    <Badge status={act.status} />
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{act.title}</h3>
                  <div className="text-[11px] text-slate-600">
                    Assigned: <strong>{act.assignedTo || "—"}</strong> · Due: <strong>{formatDate(act.dueDate)}</strong>
                    {act.lead?.leadNo && <> · Lead: <strong className="font-mono text-brand-700">{act.lead.leadNo}</strong></>}
                    {act.enquiry?.inquiryNo && <> · Enquiry: <strong className="font-mono text-brand-700">{act.enquiry.inquiryNo}</strong></>}
                    {act.quotation?.quoteNo && <> · Quote: <strong className="font-mono text-brand-700">{act.quotation.quoteNo}</strong></>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {act.enquiryId && (
                    <Button size="sm" variant="secondary" onClick={() => { setViewActivityId(null); setTab("enquiries"); openPortfolio(act.enquiryId); }}>
                      Open Enquiry
                    </Button>
                  )}
                  {canEdit && (
                    <Button size="sm" variant="secondary" onClick={() => toggleFollowUp(act)}>
                      {act.status === "OPEN" ? "Close follow-up" : "Reopen"}
                    </Button>
                  )}
                  {canEdit && (
                    <Button size="sm" onClick={() => { setViewActivityId(null); openEdit("activity", act); }}>
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </Button>
                  )}
                </div>
              </div>

              {act.notes && (
                <Card className="p-3 space-y-1">
                  <div className="text-[11px] font-semibold uppercase text-slate-500">Notes</div>
                  <p className="text-slate-700 whitespace-pre-wrap">{act.notes}</p>
                </Card>
              )}

              {canEdit && (
                <form
                  className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/50 p-3"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await apiFetch("/api/v1/crm", {
                      method: "POST",
                      body: JSON.stringify({ entity: "followup_daily_log", activityId: act.id, ...dailyLogForm }),
                    });
                    setDailyLogForm({ logDate: new Date().toISOString().slice(0, 10), remarks: "", nextFollowUpDate: "" });
                    await load();
                    setFeedback({ type: "success", text: "Logged daily follow-up update" });
                  }}
                >
                  <div className="font-semibold uppercase text-slate-500">Add Daily Follow-up Log</div>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Date" required>
                      <Input type="date" required value={dailyLogForm.logDate} onChange={(e) => setDailyLogForm({ ...dailyLogForm, logDate: e.target.value })} />
                    </Field>
                    <Field label="Next Follow-up">
                      <Input type="date" value={dailyLogForm.nextFollowUpDate} onChange={(e) => setDailyLogForm({ ...dailyLogForm, nextFollowUpDate: e.target.value })} />
                    </Field>
                  </div>
                  <Field label="Remarks" required>
                    <Textarea required rows={2} value={dailyLogForm.remarks} onChange={(e) => setDailyLogForm({ ...dailyLogForm, remarks: e.target.value })} placeholder="Client feedback, call summary, next step..." />
                  </Field>
                  <FormDraft id={`follow-up-log-${act.id}`} value={dailyLogForm} onChange={setDailyLogForm} />
                  <div className="flex justify-end"><Button type="submit" size="sm">Save Daily Log</Button></div>
                </form>
              )}

              <div className="space-y-2 max-h-64 overflow-y-auto">
                <div className="font-semibold uppercase text-slate-500">Daily Follow-up History ({logs.length})</div>
                {logs.length === 0 ? (
                  <p className="text-slate-500">No daily logs recorded yet.</p>
                ) : (
                  logs.map((lg: any) => (
                    <div key={lg.id} className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-slate-900">{lg.loggedByName || "Staff"} · <Badge label={followUpLabel(lg.stage)} /></span>
                        <span className="text-slate-500">{formatDate(lg.logDate)}</span>
                      </div>
                      <p className="text-slate-700">{lg.remarks}</p>
                      {lg.nextFollowUpDate && <div className="text-[10px] text-brand-700">Next follow-up: {formatDate(lg.nextFollowUpDate)}</div>}
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* DAILY FOLLOW-UP LOG MODAL */}
      <Modal open={Boolean(dailyLogActivity)} onClose={() => setDailyLogActivity(null)} title={`Daily Follow-up Log — ${dailyLogActivity?.title || ""}`} maxWidth="max-w-2xl">
        {dailyLogActivity && (
          <div className="space-y-4 text-xs">
            <form
              className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                void saveFollowUpLog((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "close");
              }}
            >
              <div className="grid grid-cols-2 gap-2">
                <Field label="Log Date" required>
                  <Input type="date" required value={dailyLogForm.logDate} onChange={(e) => setDailyLogForm({ ...dailyLogForm, logDate: e.target.value })} />
                </Field>
                <Field label="Next Follow-up">
                  <Input type="date" value={dailyLogForm.nextFollowUpDate} onChange={(e) => setDailyLogForm({ ...dailyLogForm, nextFollowUpDate: e.target.value })} />
                </Field>
              </div>
              <Field label="Today's Follow-up Remarks" required>
                <Textarea required rows={2} value={dailyLogForm.remarks} onChange={(e) => setDailyLogForm({ ...dailyLogForm, remarks: e.target.value })} placeholder="Call outcome, client response, next action..." />
              </Field>
              <FormDraft id={`follow-up-log-${dailyLogActivity.id}`} value={dailyLogForm} onChange={setDailyLogForm} />
              <div className="flex justify-end gap-2">
                {canEdit && (!dailyLogActivity.status || dailyLogActivity.status === "OPEN") && <Button type="submit" size="sm" variant="secondary" value="close" disabled={busy}>Save and close follow-up</Button>}
                <Button type="submit" size="sm" disabled={busy}>Save Log</Button>
              </div>
            </form>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              <div className="font-semibold uppercase text-slate-500">Previous Daily Logs ({(dailyLogActivity.logs || []).length})</div>
              {(dailyLogActivity.logs || []).length === 0 ? (
                <p className="text-slate-500">No daily logs recorded yet.</p>
              ) : (
                (dailyLogActivity.logs || []).map((lg: any) => (
                  <div key={lg.id} className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-900">{lg.loggedByName || "Staff"} · <Badge label={followUpLabel(lg.stage)} /></span>
                      <span className="text-slate-500">{formatDate(lg.logDate)}</span>
                    </div>
                    <p className="text-slate-700">{lg.remarks}</p>
                    {lg.nextFollowUpDate && <div className="text-[10px] text-brand-700">Next follow-up: {formatDate(lg.nextFollowUpDate)}</div>}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>

      {offSent && (
        <ReasonDialog
          id={`off-sent-${offSent.id}`}
          title={`Off sent: ${offSent.quoteNo}`}
          label="How was it sent, and why not by email?"
          hint="It moves on without an email. Start the follow-up with the Follow-up button."
          confirmLabel="Off sent"
          onClose={() => setOffSent(null)}
          onConfirm={async (reason) => {
            const done = await patch({ entity: "quotation_send", id: offSent.id, reason }, `${offSent.quoteNo} is marked as sent. No email went out.`);
            if (!done) return;
            setOffSent(null);
            setViewQuotationId(null);
            setTab("purchase_orders");
          }}
        />
      )}

      {emailModalQuote && (
        <EmailDialog
          key={emailModalQuote.id}
          type="quotation"
          id={emailModalQuote.id}
          onClose={() => setEmailModalQuote(null)}
          onSent={(text) => {
            setEmailModalQuote(null);
            setViewQuotationId(null);
            setTab("purchase_orders");
            load().then(() => setFeedback({ type: "success", text }));
          }}
          extra={
            emailModalQuote.clientStage === "OPEN" && (
              <Button type="button" variant="ghost" className="mr-auto" disabled={busy} onClick={() => { setOffSent(emailModalQuote); setEmailModalQuote(null); }}>Off sent</Button>
            )
          }
        />
      )}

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
                  status: "COMPLETED",
                  findings: addReportForm.findings,
                  measurements: addReportForm.measurements,
                  siteConditions: addReportForm.siteConditions,
                  requirements: addReportForm.requirements,
                  voiceNotesTranscript: addReportForm.voiceTranscriptEn || addReportForm.voiceNotesTranscript,
                  voiceNoteUrl: addReportForm.voiceNoteUrl || undefined,
                  voiceNoteLang: addReportForm.voiceNoteLang || "en",
                  voiceTranscriptNative: addReportForm.voiceTranscriptNative || undefined,
                  voiceTranscriptEn: addReportForm.voiceTranscriptEn || undefined,
                  attachmentNames: combinedAttachments || undefined,
                },
                "Inspection details saved — click Verify to proceed",
              );
              setAddReportInsp(null);
            }}
          >
            <div className="grid grid-cols-3 gap-3 rounded-lg border border-sky-200 bg-sky-50/70 p-3">
              <div><div className="text-[10px] uppercase text-slate-500">Inspection</div><div className="font-mono font-bold text-brand-700">{addReportInsp.enquiry?.inquiryNo}</div></div>
              <div><div className="text-[10px] uppercase text-slate-500">Company</div><div className="font-semibold text-slate-900">{addReportInsp.enquiry?.companyName}</div></div>
              <div><div className="text-[10px] uppercase text-slate-500">Inspector</div><div className="font-semibold text-slate-900">{addReportInsp.inspectorName}</div></div>
            </div>

            <EnquiryDetails enquiry={enquiryOf(addReportInsp)} openDoc={openDocPreview} />

            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Visit Details</div>
              <Field label="Actual Inspection Date" required><Input type="date" required value={addReportForm.actualDate} onChange={(e) => setAddReportForm({ ...addReportForm, actualDate: e.target.value })} /></Field>
            </div>

            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Findings</div>
              <Field label="Final Scope of Work" required><Textarea rows={3} required value={addReportForm.findings} onChange={(e) => setAddReportForm({ ...addReportForm, findings: e.target.value })} placeholder="Describe final confirmed site scope..." /></Field>
              <Field label="Measurements" required><Textarea rows={2} required value={addReportForm.measurements} onChange={(e) => setAddReportForm({ ...addReportForm, measurements: e.target.value })} placeholder="e.g. tank dia 1.5m x 2.0m, roof slab 4 x 6m, etc." /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Site Conditions" required><Textarea rows={2} required value={addReportForm.siteConditions} onChange={(e) => setAddReportForm({ ...addReportForm, siteConditions: e.target.value })} placeholder="Access, parking, power, water, noise constraints" /></Field>
                <Field label="Requirements" required><Textarea rows={2} required value={addReportForm.requirements} onChange={(e) => setAddReportForm({ ...addReportForm, requirements: e.target.value })} placeholder="Permits, scaffolding, crane, special tools, PPE" /></Field>
              </div>
              <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                  Voice Note &amp; Multi-Language Translation (Tamil, Malayalam, Telugu, Hindi, Arabic, Urdu → English)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                  <Field label="Voice / Speech Language">
                    <Select
                      value={addReportForm.voiceNoteLang}
                      onChange={(e) => setAddReportForm({ ...addReportForm, voiceNoteLang: e.target.value })}
                    >
                      {VOICE_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>{l.label}</option>
                      ))}
                    </Select>
                  </Field>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={isRecordingVoice ? "danger" : "secondary"}
                      onClick={toggleVoiceRecording}
                    >
                      {isRecordingVoice ? <><Square className="h-3.5 w-3.5" /> Stop Recording</> : <><Mic className="h-3.5 w-3.5" /> Record Voice Note</>}
                    </Button>
                  </div>
                  <Field label="Or Upload Audio Note">
                    <Input
                      type="file"
                      accept=".webm,.mp3,.wav,.m4a,.ogg,audio/*"
                      onChange={async (e) => {
                        const { docs } = await uploadFilesToServer(e.target.files);
                        if (docs[0]?.url) setAddReportForm({ ...addReportForm, voiceNoteUrl: docs[0].url });
                      }}
                    />
                  </Field>
                </div>
                {addReportForm.voiceNoteUrl && (
                  <div className="flex items-center gap-2 pt-1">
                    <audio controls src={addReportForm.voiceNoteUrl} className="h-8 flex-1" />
      <button type="button" onClick={() => setAddReportForm({ ...addReportForm, voiceNoteUrl: "" })} className="rounded p-1 text-slate-400 hover:text-rose-600" title="Remove voice note">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Field label="Native Transcript / Notes">
                    <Textarea
                      rows={2}
                      value={addReportForm.voiceTranscriptNative}
                      onChange={(e) => setAddReportForm({ ...addReportForm, voiceTranscriptNative: e.target.value })}
                      placeholder="Speak or type in Tamil, Malayalam, Telugu, Hindi, Arabic, Urdu..."
                    />
                  </Field>
                  <Field label="English Translation (Auto / Editable)">
                    <Textarea
                      rows={2}
                      value={addReportForm.voiceTranscriptEn}
                      onChange={(e) => setAddReportForm({ ...addReportForm, voiceTranscriptEn: e.target.value, voiceNotesTranscript: e.target.value })}
                      placeholder="Translated English text appears here..."
                    />
                  </Field>
                </div>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={translatingVoice || !addReportForm.voiceTranscriptNative.trim()}
                    onClick={() => translateVoiceText(addReportForm.voiceTranscriptNative, addReportForm.voiceNoteLang)}
                  >
                    <Languages className="h-3.5 w-3.5" /> {translatingVoice ? "Translating..." : "Translate Native → English"}
                  </Button>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Site Photos &amp; Drawings (Report file uploaded in Report Creation panel)</div>
              <Field label="Site Photos (JPG / PNG / GIF — Multiple files allowed)">
                <Input type="file" multiple accept=".jpg,.jpeg,.png,.gif" onChange={(e) => { const n = registerFiles(e.target.files); if (n) setAddReportForm({ ...addReportForm, sitePhotos: n }); }} />
                {addReportForm.sitePhotos && (
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
                    {addReportForm.sitePhotos.split(",").map((n: string) => (
                      <span key={n} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700">
          <button type="button" onClick={() => openDocPreview(n, "Site Photos")} className="inline-flex items-center gap-1 hover:text-brand-700">
                          <Eye className="h-3 w-3" /> {n.trim()}
                        </button>
          <button type="button" aria-label={`Cancel ${n.trim()}`} title="Remove attached photo" onClick={() => setAddReportForm({ ...addReportForm, sitePhotos: removeAttachedFile(addReportForm.sitePhotos, n) })} className="ml-0.5 rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </Field>
              <Field label="Layout Drawings (DWG / PDF / JPG / PNG)">
                <Input type="file" multiple accept=".dwg,.pdf,.jpg,.jpeg,.png" onChange={(e) => { const n = registerFiles(e.target.files); if (n) setAddReportForm({ ...addReportForm, layoutDrawings: n }); }} />
                {addReportForm.layoutDrawings && (
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
                    {addReportForm.layoutDrawings.split(",").map((n: string) => (
                      <span key={n} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700">
          <button type="button" onClick={() => openDocPreview(n, "Layout Drawings")} className="inline-flex items-center gap-1 hover:text-brand-700">
                          <Eye className="h-3 w-3" /> {n.trim()}
                        </button>
          <button type="button" aria-label={`Cancel ${n.trim()}`} title="Remove attached drawing" onClick={() => setAddReportForm({ ...addReportForm, layoutDrawings: removeAttachedFile(addReportForm.layoutDrawings, n) })} className="ml-0.5 rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </Field>
            </div>

            <FormDraft id={`inspection-report-${addReportInsp.id}`} value={addReportForm} onChange={setAddReportForm} />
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
            {canEdit && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <Field label="Upload Report File (PDF / DOC / DOCX)">
                  <Input
                    type="file"
                    accept=".pdf,.doc,.docx"
                    onChange={(e) => {
                      const fileName = registerFiles(e.target.files);
                      if (fileName) setReportDocInsp({ ...reportDocInsp, uploadedReportName: fileName });
                    }}
                  />
                </Field>
                {(reportDocInsp.uploadedReportName || reportDocInsp.reportPdfName) && (
                  <div className="inline-flex items-center gap-1.5 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px]">
      <button
                      type="button"
                      onClick={() => openDocPreview(reportDocInsp.uploadedReportName || reportDocInsp.reportPdfName, `Site Inspection · ${reportDocInsp.enquiry?.inquiryNo || ""}`, reportDocInsp.findings)}
                      className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                    >
                      <Eye className="h-3.5 w-3.5" /> Preview Selected Report: {reportDocInsp.uploadedReportName || reportDocInsp.reportPdfName}
                    </button>
      <button
                      type="button"
                      aria-label="Cancel attached report"
                      title="Remove attached report"
                      onClick={() => setReportDocInsp({ ...reportDocInsp, uploadedReportName: "", reportPdfName: "" })}
                      className="rounded p-0.5 text-emerald-600 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2">
              {canEdit && (
                <Button
                  type="button"
                  onClick={async () => {
                    const fileName =
                      reportDocInsp.uploadedReportName ||
                      reportDocInsp.reportPdfName ||
                      `${reportDocInsp.enquiry?.inquiryNo || "inspection"}-report.pdf`;
                    await patch(
                      { entity: "inspection_report_send", id: reportDocInsp.id, reportPdfName: fileName },
                      `Report (${fileName}) uploaded & sent`,
                    );
                    setReportDocInsp(null);
                  }}
                >
                  <Send className="h-3.5 w-3.5" /> Send as Report
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* QUOTATION TEMPLATE EDITOR MODAL (SINGLE UNIFIED A4 TEMPLATE) */}
      <Modal
        open={quoteTemplatesOpen}
        onClose={() => { setQuoteTemplatesOpen(false); setEditingTemplate(null); }}
        title="Edit Quotation Template (A4 Branding & Defaults)"
        maxWidth="max-w-4xl"
        zIndexClass="z-[70]"
      >
        <div className="space-y-4 text-xs">
          {editingTemplate && (
            <form
              className="space-y-3"
              onSubmit={async (e) => {
                e.preventDefault();
                await patch(
                  {
                    entity: "quote_template",
                    id: editingTemplate.id,
                    formatType: editingTemplate.formatType || "OVERVIEW",
                    title: editingTemplate.title,
                    headerNote: editingTemplate.headerNote,
                    scopeIncludes: editingTemplate.scopeIncludes,
                    scopeExcludes: editingTemplate.scopeExcludes,
                    paymentTerms: editingTemplate.paymentTerms,
                    deliveryAssumptions: editingTemplate.deliveryAssumptions,
                    termsConditions: editingTemplate.termsConditions,
                    headerImageUrl: editingTemplate.headerImageUrl || "",
                    headerAspectRatio: editingTemplate.headerAspectRatio || "21:4",
                    footerImageUrl: editingTemplate.footerImageUrl || "",
                    footerAspectRatio: editingTemplate.footerAspectRatio || "21:2",
                    watermarkImageUrl: editingTemplate.watermarkImageUrl || "",
                    watermarkText: editingTemplate.watermarkText || "",
                    watermarkOpacity: Number(editingTemplate.watermarkOpacity ?? 0.1),
                    pageTheme: editingTemplate.pageTheme || "LIGHT",
                  },
                  "Quotation template updated",
                );
                setQuoteTemplatesOpen(false);
                setEditingTemplate(null);
              }}
            >
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Customize the A4 header/footer images, watermark, page color, and default terms applied to all quotations.</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await patch({ entity: "quote_template", id: editingTemplate.id, formatType: editingTemplate.formatType || "OVERVIEW", resetDefault: true }, "Quotation template reset to default");
                    setQuoteTemplatesOpen(false);
                    setEditingTemplate(null);
                  }}
                >
                  Reset to Default
                </Button>
              </div>
              <Field label="Template Title" required>
                <Input required value={editingTemplate.title || ""} onChange={(e) => setEditingTemplate({ ...editingTemplate, title: e.target.value })} />
              </Field>
              <Field label="Header Note">
                <Input value={editingTemplate.headerNote || ""} onChange={(e) => setEditingTemplate({ ...editingTemplate, headerNote: e.target.value })} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Default Scope Includes">
                  <Textarea rows={3} value={editingTemplate.scopeIncludes || ""} onChange={(e) => setEditingTemplate({ ...editingTemplate, scopeIncludes: e.target.value })} />
                </Field>
                <Field label="Default Scope Excludes">
                  <Textarea rows={3} value={editingTemplate.scopeExcludes || ""} onChange={(e) => setEditingTemplate({ ...editingTemplate, scopeExcludes: e.target.value })} />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Default Payment Terms">
                  <Input value={editingTemplate.paymentTerms || ""} onChange={(e) => setEditingTemplate({ ...editingTemplate, paymentTerms: e.target.value })} />
                </Field>
                <Field label="Default Delivery / Assumptions">
                  <Input value={editingTemplate.deliveryAssumptions || ""} onChange={(e) => setEditingTemplate({ ...editingTemplate, deliveryAssumptions: e.target.value })} />
                </Field>
              </div>
              <Field label="Default Terms & Conditions">
                <Textarea rows={4} value={editingTemplate.termsConditions || ""} onChange={(e) => setEditingTemplate({ ...editingTemplate, termsConditions: e.target.value })} />
              </Field>

              {/* A4 Visual Branding: Header/Footer Images, Aspect Ratio, Watermark Transparency, Page Color Light -> Dark */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-3">
                <div className="font-semibold uppercase text-slate-600">A4 Print Branding &amp; Layout (210mm × 297mm Fixed · Repeats on Page 2+)</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-700">Company Header Image</span>
                      <Select
                        className="w-40"
                        value={editingTemplate.headerAspectRatio || "21:4"}
                        onChange={(e) => setEditingTemplate({ ...editingTemplate, headerAspectRatio: e.target.value })}
                      >
                        <option value="21:4">21:4 (2480×472 px)</option>
                        <option value="16:3">16:3 (2480×465 px)</option>
                        <option value="8:1">8:1 (2480×310 px)</option>
                        <option value="auto">Auto Aspect</option>
                      </Select>
                    </div>
                    <input
                      type="file"
                      accept="image/*"
                      className="w-full text-[11px]"
                      onChange={async (e) => {
                        const { docs } = await uploadFilesToServer(e.target.files);
                        if (docs[0]?.url) setEditingTemplate({ ...editingTemplate, headerImageUrl: docs[0].url });
                      }}
                    />
                    {editingTemplate.headerImageUrl && (
                      <div className="space-y-1">
                        <img
                          src={editingTemplate.headerImageUrl}
                          alt="Header preview"
                          className="w-full max-h-16 rounded border border-slate-200 object-cover"
                          onLoad={(e) => {
                            const img = e.currentTarget;
                            img.title = `${img.naturalWidth} × ${img.naturalHeight} px`;
                          }}
                        />
                        <div className="flex items-center justify-between text-[10px] text-slate-500">
                          <span>Ratio: {editingTemplate.headerAspectRatio || "21:4"}</span>
                          <button type="button" className="text-rose-600 hover:underline" onClick={() => setEditingTemplate({ ...editingTemplate, headerImageUrl: "" })}>Remove</button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-700">Company Footer Image</span>
                      <Select
                        className="w-40"
                        value={editingTemplate.footerAspectRatio || "21:2"}
                        onChange={(e) => setEditingTemplate({ ...editingTemplate, footerAspectRatio: e.target.value })}
                      >
                        <option value="21:2">21:2 (2480×236 px)</option>
                        <option value="16:2">16:2 (2480×310 px)</option>
                        <option value="auto">Auto Aspect</option>
                      </Select>
                    </div>
                    <input
                      type="file"
                      accept="image/*"
                      className="w-full text-[11px]"
                      onChange={async (e) => {
                        const { docs } = await uploadFilesToServer(e.target.files);
                        if (docs[0]?.url) setEditingTemplate({ ...editingTemplate, footerImageUrl: docs[0].url });
                      }}
                    />
                    {editingTemplate.footerImageUrl && (
                      <div className="space-y-1">
                        <img
                          src={editingTemplate.footerImageUrl}
                          alt="Footer preview"
                          className="w-full max-h-14 rounded border border-slate-200 object-cover"
                        />
                        <div className="flex items-center justify-between text-[10px] text-slate-500">
                          <span>Ratio: {editingTemplate.footerAspectRatio || "21:2"}</span>
                          <button type="button" className="text-rose-600 hover:underline" onClick={() => setEditingTemplate({ ...editingTemplate, footerImageUrl: "" })}>Remove</button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2.5">
                    <span className="font-semibold text-slate-700 block">Background Watermark &amp; Transparency ({Math.round(Number(editingTemplate.watermarkOpacity ?? 0.1) * 100)}%)</span>
                    <Input
                      placeholder="Watermark text (e.g. CONFIDENTIAL) or upload image below"
                      value={editingTemplate.watermarkText || ""}
                      onChange={(e) => setEditingTemplate({ ...editingTemplate, watermarkText: e.target.value })}
                    />
                    <input
                      type="file"
                      accept="image/*"
                      className="w-full text-[11px]"
                      onChange={async (e) => {
                        const { docs } = await uploadFilesToServer(e.target.files);
                        if (docs[0]?.url) setEditingTemplate({ ...editingTemplate, watermarkImageUrl: docs[0].url });
                      }}
                    />
                    <input
                      type="range"
                      min="0.03"
                      max="0.5"
                      step="0.01"
                      value={editingTemplate.watermarkOpacity ?? 0.1}
                      onChange={(e) => setEditingTemplate({ ...editingTemplate, watermarkOpacity: Number(e.target.value) })}
                      className="w-full accent-brand-600"
                    />
                    {editingTemplate.watermarkImageUrl && (
                      <button type="button" className="text-[10px] text-rose-600 hover:underline" onClick={() => setEditingTemplate({ ...editingTemplate, watermarkImageUrl: "" })}>
                        Remove Watermark Image
                      </button>
                    )}
                  </div>

                  <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2.5">
                    <span className="font-semibold text-slate-700 block">Page Color (Light → Dark)</span>
                    <div className="grid grid-cols-2 gap-1.5 pt-1">
                      {[
                        { id: "LIGHT", label: "White (Light)", swatch: "bg-white border-slate-300 text-slate-900" },
                        { id: "WARM", label: "Warm Ivory", swatch: "bg-[#FAF8F5] border-amber-200 text-slate-900" },
                        { id: "SLATE", label: "Cool Slate", swatch: "bg-slate-100 border-slate-300 text-slate-900" },
                        { id: "DARK", label: "Executive Dark", swatch: "bg-slate-900 border-slate-700 text-white" },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setEditingTemplate({ ...editingTemplate, pageTheme: opt.id })}
                          className={`rounded-lg border px-2.5 py-2 text-[11px] font-semibold transition ${opt.swatch} ${(editingTemplate.pageTheme || "LIGHT") === opt.id ? "ring-2 ring-brand-600" : ""}`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
              <FormDraft id={`quote-template-${editingTemplate.id || editingTemplate.formatType}`} value={editingTemplate} onChange={setEditingTemplate} />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setEditingTemplate(null)}>Cancel</Button>
                <Button type="submit">Save Template</Button>
              </div>
            </form>
          )}
        </div>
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
          <FormDraft id={`renumber-${renumberEst?.id}`} value={renumberEst} onChange={setRenumberEst} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setRenumberEst(null)}>Cancel</Button>
            <Button type="submit">Save Number</Button>
          </div>
        </form>
      </Modal>

      {/* DOCUMENT PREVIEW MODAL */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={`Document Preview — ${previewDoc?.name || ""}`}
        maxWidth="max-w-4xl"
        zIndexClass="z-[80]"
      >
        {previewDoc && (() => {
          const lower = previewDoc.name.toLowerCase();
          const isImg = previewDoc.mime?.startsWith("image/") || /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(lower);
          const isPdf = previewDoc.mime === "application/pdf" || /\.pdf$/i.test(lower);
          return (
            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <div>
                  <span className="font-semibold text-slate-800">{previewDoc.name}</span>
                  <span className="ml-2 text-slate-500">· Source: {previewDoc.source}</span>
                </div>
                {previewDoc.url && (
                  <a
                    href={previewDoc.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-brand-700 hover:bg-brand-50"
                  >
                    <Download className="h-3.5 w-3.5" /> Open / Download
                  </a>
                )}
              </div>
              {previewDoc.url ? (
                isImg ? (
                  <div className="flex justify-center rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <img src={previewDoc.url} alt={previewDoc.name} className="max-h-[65vh] w-auto rounded-lg object-contain" />
                  </div>
                ) : isPdf ? (
                  <iframe src={previewDoc.url} title={previewDoc.name} className="h-[68vh] w-full rounded-xl border border-slate-200 bg-white" />
                ) : (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center space-y-2">
                    <FileText className="mx-auto h-10 w-10 text-brand-600" />
                    <p className="font-semibold text-slate-800">{previewDoc.name}</p>
                    <p className="text-slate-500">Browser inline preview is not available for this file format. Use Open / Download above.</p>
                  </div>
                )
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-3">
                  <FileText className="mx-auto h-10 w-10 text-slate-400" />
                  <div>
                    <p className="font-semibold text-slate-800">{previewDoc.name}</p>
                    <p className="mt-1 text-slate-500">
                      This record stores the file reference name. Select the local file below to preview it immediately:
                    </p>
                    {previewDoc.details && (
                      <p className="mt-2 rounded bg-white border border-slate-200 p-2 text-left text-[11px] text-slate-600">
                        <strong className="text-slate-700">Record Context:</strong> {previewDoc.details}
                      </p>
                    )}
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100">
                    <Upload className="h-3.5 w-3.5" /> Load File to Preview
                    <input
                      type="file"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const url = URL.createObjectURL(f);
                        setFileObjectUrls((prev) => ({ ...prev, [previewDoc.name]: { url, mime: f.type || "" } }));
                        setPreviewDoc({ ...previewDoc, url, mime: f.type || "" });
                      }}
                    />
                  </label>
                </div>
              )}
            </div>
          );
        })()}
      </Modal>

      {/* VERIFY ESTIMATION & AUTO-GENERATED QUOTATION PREVIEW MODAL */}
      <Modal
        open={Boolean(verifyEstPreview)}
        onClose={() => setVerifyEstPreview(null)}
        title={`Verify Estimation & Quotation Preview — ${verifyEstPreview?.estNo || ""}`}
        maxWidth="max-w-5xl"
      >
        {verifyEstPreview && (() => {
          const est = verifyEstPreview;
          const sels = parseEstSelections(est);
          const estLines: any[] = Array.isArray(est.lines) ? est.lines : [];

          const costLines = estLines.map((ln: any, idx: number) => {
            const chosen = Number(sels[String(idx)]?.unitRate) || 0;
            return { qty: Number(ln.qty || 1) || 1, unitRate: Math.round((chosen > 0 ? chosen : Number(ln.unitCost || 0)) * 100) / 100 };
          });
          const rates = sellingRates(costLines, Number(est.proposedQuoteValue || 0));

          const overallItems = estLines.map((ln: any, idx: number) => {
            const sel = sels[String(idx)];
            const { qty } = costLines[idx];
            const unitRate = rates[idx];
            const total = Math.round(qty * unitRate * 100) / 100;
            return {
              idx,
              description: ln.description,
              vendorName: sel?.vendorName ? String(sel.vendorName).trim() : "",
              duration: ln.duration || "—",
              unit: ln.unit || "LOT",
              qty,
              unitRate,
              total,
            };
          });

          const vendorGroupMap = new Map<string, typeof overallItems>();
          overallItems.forEach((it) => {
            if (!it.vendorName) return;
            if (!vendorGroupMap.has(it.vendorName)) vendorGroupMap.set(it.vendorName, []);
            vendorGroupMap.get(it.vendorName)!.push(it);
          });
          const vendorGroups = Array.from(vendorGroupMap.entries());

          const overallSubtotal = overallItems.length > 0
            ? Math.round(overallItems.reduce((s, it) => s + it.total, 0) * 100) / 100
            : Number(est.proposedQuoteValue || est.grandTotal || 0);
          const overallVat = Math.round(overallSubtotal * 0.05 * 100) / 100;
          const overallGrand = Math.round((overallSubtotal + overallVat) * 100) / 100;

          return (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                <div>
                  <div className="font-mono font-bold text-brand-700">{est.estNo} · {est.companyName}</div>
                  <div className="text-slate-600">{est.scopeSummary || "Commercial Proposal"}</div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-brand-200 bg-brand-50 px-2.5 py-1 font-semibold text-brand-800">
                    1 Overall + {vendorGroups.length} Vendor Quotation(s) will be created
                  </span>
                </div>
              </div>

              {/* 1. Overall Quotation Preview */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3.5 py-2.5">
                  <span className="font-bold text-slate-900">Overall Quotation Preview ({overallItems.length} Items)</span>
                  <span className="font-mono font-bold text-brand-700">
                    Subtotal: {formatMoney(overallSubtotal, est.currency || "AED")} · VAT 5%: {formatMoney(overallVat, "")} · Grand Total: {formatMoney(overallGrand, est.currency || "AED")}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                        <th className="py-1.5 px-3">#</th>
                        <th className="py-1.5 px-3">Item Description</th>
                        <th className="py-1.5 px-3">Chosen Vendor</th>
                        <th className="py-1.5 px-3">Duration</th>
                        <th className="py-1.5 px-3">Qty · Unit</th>
                        <th className="py-1.5 px-3 text-right">Unit Rate</th>
                        <th className="py-1.5 px-3 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {overallItems.map((it) => (
                        <tr key={it.idx}>
                          <td className="py-1.5 px-3 text-slate-400">{it.idx + 1}</td>
                          <td className="py-1.5 px-3 font-semibold text-slate-900">{it.description}</td>
                          <td className="py-1.5 px-3">
                            {it.vendorName ? (
                              <span className="inline-block rounded bg-brand-50 border border-brand-200 px-2 py-0.5 text-[10px] font-semibold text-brand-800">{it.vendorName}</span>
                            ) : (
                              <span className="text-slate-400">Manual / Estimation Rate</span>
                            )}
                          </td>
                          <td className="py-1.5 px-3 text-slate-600">{it.duration}</td>
                          <td className="py-1.5 px-3 text-slate-600">{it.qty} {it.unit}</td>
                          <td className="py-1.5 px-3 text-right font-mono">{formatMoney(it.unitRate, "")}</td>
                          <td className="py-1.5 px-3 text-right font-mono font-bold text-slate-900">{formatMoney(it.total, "")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 2. Separate Vendor Quotation Previews */}
              {vendorGroups.length > 0 && (
                <div className="space-y-2.5">
                  <div className="font-semibold uppercase text-slate-500">Vendor-Separated Quotations Preview ({vendorGroups.length})</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {vendorGroups.map(([vName, vItems]) => {
                      const vSub = Math.round(vItems.reduce((s, it) => s + it.total, 0) * 100) / 100;
                      const vVat = Math.round(vSub * 0.05 * 100) / 100;
                      const vGrand = Math.round((vSub + vVat) * 100) / 100;
                      return (
                        <div key={vName} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                          <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                            <span className="font-bold text-slate-900">{vName}</span>
                            <span className="font-mono font-bold text-brand-700">{formatMoney(vGrand, est.currency || "AED")}</span>
                          </div>
                          <div className="space-y-1">
                            {vItems.map((it) => (
                              <div key={it.idx} className="flex items-center justify-between text-[11px] text-slate-700">
                                <span className="truncate pr-2">{it.description} ({it.qty} {it.unit})</span>
                                <span className="font-mono font-semibold whitespace-nowrap">{formatMoney(it.total, "")}</span>
                              </div>
                            ))}
                          </div>
                          <div className="border-t border-slate-100 pt-1 text-[10px] text-slate-500 flex justify-between">
                            <span>Subtotal: {formatMoney(vSub, "")}</span>
                            <span>VAT (5%): {formatMoney(vVat, "")}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <Button type="button" variant="secondary" size="sm" onClick={() => setVerifyEstPreview(null)}>Cancel</Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    const res = await patch({ entity: "estimation", id: est.id, action: "FINALIZE" }, `${est.estNo} verified — quotations generated`);
                    if (res) {
                      setVerifyEstPreview(null);
                      setTab("quotations");
                    }
                  }}
                >
                  <Check className="h-3.5 w-3.5" /> Confirm Verify &amp; Generate Quotations
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.isArchive ? "Archive Record?" : "Delete Record?"}
        description={confirm ? `Are you sure you want to ${confirm.isArchive ? "archive" : "delete"} "${confirm.label}"? An Admin or Branch Admin can restore it in Settings, Deleted records.` : ""}
        confirmLabel={confirm?.isArchive ? "Archive" : "Delete"}
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
