"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Briefcase,
  Calendar as CalendarIcon,
  CheckCircle2,
  ClipboardCheck,
  DollarSign,
  Landmark,
  Receipt,
  RefreshCw,
  Sparkles,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { useTenantApi } from "@/lib/useTenantApi";
import { Badge, Button, Card, EmptyState, KpiTile, PageRecordsSkeleton, Tabs } from "@/components/ui/primitives";
import { usePermissions } from "@/components/app/PermissionsContext";
import { PortfolioExplorer } from "@/components/app/PortfolioExplorer";
import { RoleHome } from "@/components/app/RoleHome";
import { canViewDirectory, hasOwnHome } from "@/lib/permissions";
import { formatDate, formatMoney } from "@/lib/utils";

interface DashboardData {
  access: { finance: boolean; audit: boolean; crm: boolean; workforce: boolean; prices: boolean; costs: boolean; bank: boolean };
  company: { name: string; slug: string; currency: string; country: string; defaultTaxRate: number; onboardingDismissed: boolean };
  currentUser?: { id: string; fullName: string };
  kpis: {
    openEnquiries: number;
    totalEnquiries: number;
    pipelineValue: number;
    pendingApprovals: number;
    pendingQuotesCount?: number;
    oldestQuoteDays?: number;
    pendingQuotesValue?: number;
    activeProjects: number;
    totalProjects: number;
    totalRevenueBilled: number;
    pendingReceivables: number;
    overdueReceivables: number;
    totalCollected: number;
    totalExpenses: number;
    totalPayables: number;
    cashAndBankBalance: number;
  };
  monthlyEnquiriesAndWins?: { key: string; month: string; enquiries: number; wins: number }[];
  expiringDocuments?: { type: string; label: string; expiresAt: string; daysLeft: number }[];
  pipelineStages: { stage: string; count: number }[];
  projectSummaries: { id: string; projectCode: string; name: string; jobType: string; clientName: string; status: string; progressPct: number; quotedValue: number; boqBudget: number; actualCost: number }[];
  accounts: { id: string; name: string; accountType: string; currentBalance: number; currency: string }[];
  workforce: { totalEmployees: number; presentToday: number; pendingLeaves: number; expiringDocs30d: number };
  pendingTasks: { id: string; title: string; priority: string; status: string; dueDate: string | null; project?: { projectCode: string } | null }[];
  pendingActivities: { id: string; kind: string; title: string; dueDate: string; client?: { name: string } | null }[];
  pendingCheques: { id: string; direction: string; amount: number; chequeDate: string; partyName: string; chequeNo: string }[];
  recentActivity: { id: string; action: string; entity: string; summary: string; createdAt: string; user?: { fullName: string } | null }[];
  onboardingSteps: { key: string; label: string; done: boolean }[];
}

/**
 * Overview. The address decides the view: #portfolio, or #portfolio/L10-E45-Q1 for one job, and #figures for the
 * company's numbers where the role starts with its own work.
 */
export default function OverviewPage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { role } = usePermissions();
  const ownHome = hasOwnHome(role);
  const canSeeDeals = canViewDirectory(role);
  const [hash, setHash] = useState<string | null>(null);

  useEffect(() => {
    const read = () => setHash(window.location.hash);
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  if (hash === null) return <PageRecordsSkeleton kpiCount={4} rows={6} columns={5} />;
  const inPortfolio = hash === "#portfolio" || hash.startsWith("#portfolio/");

  const today = ownHome ? <RoleHome companySlug={companySlug} /> : <TodayView companySlug={companySlug} />;
  if (!canSeeDeals) return today;
  const inFigures = ownHome && hash === "#figures";

  return (
    <div className="space-y-4">
      <Tabs
        active={inPortfolio ? "portfolio" : inFigures ? "figures" : "today"}
        onChange={(id) => {
          window.location.hash = id === "today" ? "" : id;
        }}
        tabs={[
          { id: "today", label: "Today" },
          ...(ownHome ? [{ id: "figures", label: "Figures" }] : []),
          { id: "portfolio", label: "#portfolio" },
        ]}
      />
      {inPortfolio ? <PortfolioExplorer key={hash} inAddress companySlug={companySlug} openHash={decodeURIComponent(hash.slice("#portfolio/".length)) || null} /> : inFigures ? <TodayView companySlug={companySlug} /> : today}
    </div>
  );
}

function TodayView({ companySlug }: { companySlug: string }) {
  const { apiFetch } = useTenantApi(companySlug);
  const { can, role } = usePermissions();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const json = await apiFetch("/api/v1/dashboard");
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    load();
  }, [load]);

  async function toggleTask(id: string) {
    await apiFetch("/api/v1/tasks", {
      method: "PATCH",
      body: JSON.stringify({ id, status: "DONE" }),
    });
    load();
  }

  async function dismissOnboarding() {
    await apiFetch("/api/v1/settings", {
      method: "PATCH",
      body: JSON.stringify({ entity: "company", onboardingDismissed: true }),
    });
    load();
  }

  if (loading && !data) {
    return <PageRecordsSkeleton kpiCount={4} rows={6} columns={5} />;
  }
  if (error || !data) {
    return <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">{error || "Unable to load dashboard"}</div>;
  }

  const cur = data.company.currency;
  const maxStage = Math.max(1, ...data.pipelineStages.map((s) => s.count));
  const incompleteSteps = data.onboardingSteps.filter((s) => !s.done);
  const base = `/app/${companySlug}`;

  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const formattedDate = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });

  // Collection % for donut chart
  const collectionPct =
    data.kpis.totalRevenueBilled > 0
      ? Math.min(100, Math.round((data.kpis.totalCollected / data.kpis.totalRevenueBilled) * 100))
      : 100;

  // Health score for dark teal Sunrow insight card
  const healthScore = Math.max(
    40,
    Math.min(
      98,
      Math.round(
        100 -
          (data.kpis.overdueReceivables > 0 ? 15 : 0) -
          Math.min(15, data.kpis.pendingApprovals * 3) -
          (data.workforce.expiringDocs30d > 0 ? 5 : 0),
      ),
    ),
  );

  const keyInsight =
    data.kpis.overdueReceivables > 0
      ? `${formatMoney(data.kpis.overdueReceivables, cur)} in overdue invoices requires follow-up.`
      : data.kpis.pendingApprovals > 0
      ? `${data.kpis.pendingApprovals} ${data.kpis.pendingApprovals === 1 ? "approval is" : "approvals are"} waiting for you.`
      : "Portfolio cashflow, approvals, and schedules are running smoothly.";

  // Mini Calendar dates for current month
  const year = now.getFullYear();
  const month = now.getMonth();
  const monthLabel = now.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const firstDayIdx = (new Date(year, month, 1).getDay() + 6) % 7; // Mon=0..Sun=6
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayDate = now.getDate();

  const eventDays = new Set<number>();
  for (const t of data.pendingTasks) {
    if (t.dueDate) {
      const d = new Date(t.dueDate);
      if (d.getMonth() === month && d.getFullYear() === year) eventDays.add(d.getDate());
    }
  }
  for (const a of data.pendingActivities) {
    const d = new Date(a.dueDate);
    if (d.getMonth() === month && d.getFullYear() === year) eventDays.add(d.getDate());
  }

  return (
    <div className="space-y-4">
      {/* Onboarding Checklist */}
      {can("settings", "edit") && !data.company.onboardingDismissed && incompleteSteps.length > 0 && (
        <Card className="border-emerald-200/80 bg-emerald-50/70 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/30">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-stone-100">
                Complete workspace setup ({data.onboardingSteps.length - incompleteSteps.length}/{data.onboardingSteps.length})
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {data.onboardingSteps.map((step) => (
                  <Link
                    key={step.key}
                    href={`${base}/settings`}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                      step.done
                        ? "bg-emerald-200/70 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200"
                        : "bg-white/90 text-stone-700 border border-stone-200 hover:border-brand-400 dark:bg-zinc-900 dark:text-stone-300 dark:border-zinc-700"
                    }`}
                  >
                    <CheckCircle2 className={`h-3.5 w-3.5 ${step.done ? "text-emerald-600" : "text-stone-400"}`} />
                    {step.label}
                  </Link>
                ))}
              </div>
            </div>
            <button onClick={dismissOnboarding} className="rounded-full p-1 text-stone-500 hover:bg-white/70" title="Dismiss">
              <X className="h-4 w-4" />
            </button>
          </div>
        </Card>
      )}

      {/* Main Sunrow Asymmetric Grid */}
      <div className="grid gap-4 lg:grid-cols-12 items-stretch">
        {/* LEFT 8 COLUMNS */}
        <div className="flex flex-col gap-4 lg:col-span-8">
          {/* Hero Greeting + Dark Teal Insight Card */}
          <Card className="p-5 sm:p-6">
            <div className="grid gap-5 md:grid-cols-12 md:items-center">
              <div className="space-y-3 md:col-span-7">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500 dark:text-zinc-400">
                    <CalendarIcon className="h-3.5 w-3.5" /> {formattedDate}
                  </span>
                  <Button variant="ghost" size="sm" onClick={load} title="Refresh workspace">
                    <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                  </Button>
                </div>
                <div>
                  <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-stone-100">
                    {greeting}, {(data.currentUser?.fullName || data.company.name).split(" ")[0]}
                  </h1>
                  <p className="mt-1.5 text-sm text-stone-600 dark:text-zinc-400">
                    {can("crm", "view") ? (
                      <>
                        {data.kpis.activeProjects} active projects and {data.kpis.openEnquiries} open enquiries in your pipeline.{" "}
                        {data.kpis.pendingApprovals > 0 && (
                          <Link href={`${base}/approvals`} className="font-semibold text-brand-700 hover:underline dark:text-emerald-400">
                            {data.kpis.pendingApprovals} waiting for your approval
                          </Link>
                        )}
                      </>
                    ) : can("projects", "view") ? (
                      <>You have {data.kpis.activeProjects} active projects and {data.pendingTasks.length} open tasks.</>
                    ) : (
                      <>{data.workforce.totalEmployees} active staff and {data.workforce.pendingLeaves} leave requests waiting.</>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-200/90 bg-stone-50 px-3 py-1 text-xs font-semibold text-stone-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-stone-200">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" /> Live · {data.company.country}
                  </span>
                  {data.access.prices && <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-200/90 bg-stone-50 px-3 py-1 text-xs font-semibold text-stone-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-stone-200">
                    Pipeline: {formatMoney(data.kpis.pipelineValue, cur)}
                  </span>}
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-200/90 bg-stone-50 px-3 py-1 text-xs font-semibold text-stone-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-stone-200">
                    {data.workforce.presentToday}/{data.workforce.totalEmployees} Staff On-Site
                  </span>
                </div>
              </div>

              {/* Sunrow Dark Forest Teal Insight Card */}
              <div className="rounded-2xl bg-gradient-to-br from-[#0f2e2b] via-[#133834] to-[#0a211f] p-4 text-white shadow-lg md:col-span-5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-200">
                    <Sparkles className="h-3 w-3" /> Workspace Insights
                  </span>
                </div>
                <div className="mt-4 flex items-center gap-4">
                  <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
                    <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64">
                      <circle cx="32" cy="32" r="26" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="6" />
                      <circle
                        cx="32"
                        cy="32"
                        r="26"
                        fill="none"
                        stroke="#34d399"
                        strokeWidth="6"
                        strokeLinecap="round"
                        strokeDasharray={`${(healthScore / 100) * 163.36} 163.36`}
                      />
                    </svg>
                    <span className="absolute text-lg font-extrabold tabular-nums">{healthScore}</span>
                  </div>
                  <div>
                    <p className="text-xs font-bold text-white">Delivery Confidence</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-emerald-100/80">
                      {healthScore >= 80 ? "Strong operational health across active jobs." : "Attention needed on overdue or pending items."}
                    </p>
                  </div>
                </div>
                <div className="mt-3 rounded-xl bg-white/10 px-3 py-2 text-[11px] text-emerald-50">
                  <span className="font-bold text-emerald-300">Key insight:</span> {keyInsight}
                </div>
                {can("reports", "view") && <Link
                  href={`${base}/reports`}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-white/15 py-2 text-xs font-bold text-white transition hover:bg-white/25"
                >
                  View full reports <ArrowRight className="h-3.5 w-3.5" />
                </Link>}
              </div>
            </div>
          </Card>

          {/* 6 Sunrow Soft Pastel KPI Tiles */}
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 items-stretch">
            {data.access.crm && <Link href={`${base}/crm`} className="block h-full">
              <KpiTile
                className="h-full flex flex-col justify-between"
                tone="mint"
                label="Open Enquiries"
                value={String(data.kpis.openEnquiries)}
                sub={`${data.kpis.totalEnquiries} total`}
                icon={TrendingUp}
              />
            </Link>}
            {can("projects", "view") && <Link href={`${base}/projects`} className="block h-full">
              <KpiTile
                className="h-full flex flex-col justify-between"
                tone="frost"
                label="Active Projects"
                value={String(data.kpis.activeProjects)}
                sub={`${data.kpis.totalProjects} total jobs`}
                icon={Briefcase}
              />
            </Link>}
            {data.access.finance && <Link href={`${base}/finance`} className="block h-full">
              <KpiTile
                className="h-full flex flex-col justify-between"
                tone={data.kpis.overdueReceivables > 0 ? "rose" : "frost"}
                label="Receivables"
                value={formatMoney(data.kpis.pendingReceivables, cur)}
                sub={data.kpis.overdueReceivables > 0 ? `${formatMoney(data.kpis.overdueReceivables, cur)} overdue` : "No overdue"}
                icon={DollarSign}
              />
            </Link>}
            {data.access.finance && <Link href={`${base}/finance`} className="block h-full">
              <KpiTile
                className="h-full flex flex-col justify-between"
                tone="frost"
                label="Revenue Billed"
                value={formatMoney(data.kpis.totalRevenueBilled, cur)}
                sub={`${formatMoney(data.kpis.totalCollected, cur)} collected`}
                icon={Receipt}
              />
            </Link>}
            {data.access.crm && <Link href={`${base}/crm`} className="block h-full">
              <KpiTile
                className="h-full flex flex-col justify-between"
                tone={data.kpis.pendingApprovals > 0 || (data.kpis.pendingQuotesCount || 0) > 0 ? "amber" : "frost"}
                label="Pending Quotes"
                value={String(data.kpis.pendingQuotesCount ?? data.kpis.pendingApprovals)}
                sub={`${data.kpis.oldestQuoteDays || 0}d oldest${data.access.prices ? ` · ${formatMoney(data.kpis.pendingQuotesValue || 0, cur)}` : ""}`}
                icon={ClipboardCheck}
              />
            </Link>}
            {data.access.bank && <Link href={`${base}/finance`} className="block h-full">
              <KpiTile
                className="h-full flex flex-col justify-between"
                tone="frost"
                label="Cash & Bank"
                value={formatMoney(data.kpis.cashAndBankBalance, cur)}
                sub={`${data.accounts.length} accounts`}
                icon={Landmark}
              />
            </Link>}
          </div>

          {/* 3-Card Sunrow Analytics Row */}
          {(data.access.crm || data.access.workforce) && ((data.expiringDocuments?.length ?? 0) > 0 || (data.monthlyEnquiriesAndWins?.length ?? 0) > 0) && (
            <div className="grid gap-4 md:grid-cols-12">
              {data.access.crm && (data.monthlyEnquiriesAndWins?.length ?? 0) > 0 && (
                <Card className="p-4 md:col-span-7 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-stone-100">Enquiries vs Wins (6 Months)</h2>
                    <div className="flex items-center gap-3 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-brand-600" /> Enquiries</span>
                      <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Won</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-6 gap-2 items-end h-28 pt-2">
                    {(() => {
                      const rows = data.monthlyEnquiriesAndWins || [];
                      const maxVal = Math.max(1, ...rows.map((m) => Math.max(m.enquiries, m.wins)));
                      return rows.map((m) => (
                        <div key={m.key} className="flex flex-col items-center gap-1 h-full justify-end">
                          <div className="flex items-end gap-1 h-20 w-full justify-center">
                            <div className="w-3 rounded-t bg-brand-500/80" style={{ height: `${Math.max(8, (m.enquiries / maxVal) * 100)}%` }} title={`${m.enquiries} enquiries`} />
                            <div className="w-3 rounded-t bg-emerald-500" style={{ height: `${Math.max(4, (m.wins / maxVal) * 100)}%` }} title={`${m.wins} won`} />
                          </div>
                          <span className="text-[10px] font-medium text-slate-500">{m.month}</span>
                        </div>
                      ));
                    })()}
                  </div>
                </Card>
              )}
              {data.access.workforce && <Card className="p-4 md:col-span-5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-stone-100">Documents About to Expire (30d)</h2>
                  <Badge status={(data.expiringDocuments?.length ?? 0) > 0 ? "PENDING" : "ACTIVE"} />
                </div>
                {(data.expiringDocuments?.length ?? 0) === 0 ? (
                  <p className="text-xs text-slate-500 py-4">No employee visas or vehicle Mulkiya/Insurance expiring in the next 30 days.</p>
                ) : (
                  <div className="space-y-1.5 max-h-28 overflow-y-auto text-xs">
                    {(data.expiringDocuments || []).slice(0, 5).map((doc, idx) => (
                      <div key={idx} className="flex items-center justify-between rounded-lg border border-amber-200/80 bg-amber-50/60 px-2.5 py-1.5">
                        <span className="font-medium text-slate-800 truncate pr-2">{doc.type}: {doc.label}</span>
                        <span className={`shrink-0 font-bold ${doc.daysLeft <= 0 ? "text-rose-600" : "text-amber-700"}`}>
                          {doc.daysLeft <= 0 ? "Expired" : `${doc.daysLeft}d`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>}
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-3 flex-1 items-stretch">
            {/* Collection & Spend Donut */}
            {data.access.finance && (<Card className="p-5 flex flex-col justify-between h-full">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-stone-100">Collection Utilization</h2>
                <Link href={`${base}/finance`} className="text-xs font-semibold text-brand-700 hover:underline dark:text-emerald-400">
                  Finance →
                </Link>
              </div>
              <div className="my-4 flex justify-center">
                <div className="relative flex h-32 w-32 items-center justify-center">
                  <svg className="h-32 w-32 -rotate-90" viewBox="0 0 100 100">
                    <circle cx="50" cy="50" r="38" fill="none" stroke="currentColor" className="text-stone-200 dark:text-zinc-800" strokeWidth="12" />
                    <circle
                      cx="50"
                      cy="50"
                      r="38"
                      fill="none"
                      stroke="#0d9488"
                      strokeWidth="12"
                      strokeLinecap="round"
                      strokeDasharray={`${(collectionPct / 100) * 238.76} 238.76`}
                    />
                  </svg>
                  <div className="absolute text-center">
                    <p className="text-xl font-extrabold tabular-nums text-slate-900 dark:text-stone-100">{collectionPct}%</p>
                    <p className="text-[10px] font-medium text-stone-500 dark:text-zinc-400">collected</p>
                  </div>
                </div>
              </div>
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-stone-500 dark:text-zinc-400">Total Billed</span>
                  <span className="font-bold tabular-nums">{formatMoney(data.kpis.totalRevenueBilled, cur)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-500 dark:text-zinc-400">Collected</span>
                  <span className="font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{formatMoney(data.kpis.totalCollected, cur)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-500 dark:text-zinc-400">Operating Expenses</span>
                  <span className="font-bold tabular-nums">{formatMoney(data.kpis.totalExpenses, cur)}</span>
                </div>
              </div>
            </Card>)}

            {/* Sales Pipeline Chart */}
            {data.access.crm && <Card className="p-5 flex flex-col justify-between h-full">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-stone-100">Sales Pipeline</h2>
                <Link href={`${base}/crm`} className="text-xs font-semibold text-brand-700 hover:underline dark:text-emerald-400">
                  CRM →
                </Link>
              </div>
              <div className="mt-4 space-y-2.5">
                {data.pipelineStages.map((st) => (
                  <div key={st.stage} className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="font-medium text-stone-600 dark:text-zinc-400">{st.stage.replace(/_/g, " ")}</span>
                      <span className="font-bold tabular-nums text-slate-900 dark:text-stone-100">{st.count}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-stone-100 dark:bg-zinc-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-brand-600 to-emerald-400 transition-all duration-300"
                        style={{ width: `${Math.max(st.count > 0 ? 10 : 0, (st.count / maxStage) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </Card>}

            {/* Site / Project Performance */}
            {can("projects", "view") && <Card className="p-5 flex flex-col h-full">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-stone-100">Project Performance</h2>
                <Link href={`${base}/projects`} className="text-xs font-semibold text-brand-700 hover:underline dark:text-emerald-400">
                  View all →
                </Link>
              </div>
              <div className="mt-3 space-y-2.5">
                {data.projectSummaries.length === 0 ? (
                  <EmptyState title="No active projects" />
                ) : (
                  data.projectSummaries.slice(0, 4).map((p) => {
                    const overBudget = p.boqBudget > 0 && p.actualCost > p.boqBudget;
                    return (
                      <div key={p.id} className="rounded-xl border border-stone-200/70 bg-stone-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-800/50">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-slate-900 dark:text-stone-100">{p.name}</p>
                            <p className="truncate text-[10px] text-stone-500 dark:text-zinc-400">{p.projectCode} · {p.clientName}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-xs font-extrabold tabular-nums">{p.progressPct}%</p>
                            {data.access.costs && <span
                              className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                overBudget
                                  ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                                  : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                              }`}
                            >
                              {overBudget ? "Over budget" : "On track"}
                            </span>}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </Card>}
          </div>
        </div>

        {/* RIGHT 4 COLUMNS (Sunrow Calendar + Tasks) */}
        <div className="flex flex-col gap-4 lg:col-span-4">
          {/* Interactive Mini Calendar */}
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-stone-100">Calendar</h2>
              <span className="text-xs font-semibold text-stone-500 dark:text-zinc-400">{monthLabel}</span>
            </div>
            <div className="mt-3 grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-stone-400">
              {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
                <div key={d} className="py-1">{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-xs">
              {Array.from({ length: firstDayIdx }).map((_, idx) => (
                <div key={`empty-${idx}`} />
              ))}
              {Array.from({ length: daysInMonth }).map((_, idx) => {
                const day = idx + 1;
                const isToday = day === todayDate;
                const hasEvent = eventDays.has(day);
                return (
                  <div
                    key={day}
                    className={`relative flex h-8 flex-col items-center justify-center rounded-xl font-semibold tabular-nums ${
                      isToday
                        ? "bg-[#181b1a] text-white shadow-sm dark:bg-emerald-500 dark:text-zinc-950"
                        : "text-stone-700 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-zinc-800"
                    }`}
                  >
                    <span>{day}</span>
                    {hasEvent && (
                      <span className={`h-1 w-1 rounded-full ${isToday ? "bg-emerald-300" : "bg-brand-600"}`} />
                    )}
                  </div>
                );
              })}
            </div>

            {/* Upcoming Pending Cheques / Deadlines */}
            {data.access.bank && (<div className="mt-4 border-t border-stone-200/70 pt-3 dark:border-zinc-800">
              <p className="text-xs font-bold text-slate-900 dark:text-stone-100">
                Upcoming & Cheques ({data.pendingCheques.length})
              </p>
              <div className="mt-2 space-y-1.5">
                {data.pendingCheques.slice(0, 3).map((ch) => (
                  <div key={ch.id} className="flex items-center justify-between text-xs">
                    <span className="truncate text-stone-600 dark:text-zinc-400">
                      <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-500" />
                      {ch.partyName} (#{ch.chequeNo})
                    </span>
                    <span className="font-bold tabular-nums">{formatMoney(ch.amount, cur)}</span>
                  </div>
                ))}
                {data.pendingCheques.length === 0 && (
                  <p className="text-xs text-stone-400">No pending PDC cheques.</p>
                )}
              </div>
            </div>)}
          </Card>

          {/* My Tasks & Follow-ups */}
          <Card className="p-5 flex-1 flex flex-col">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-stone-100">My Tasks & Follow-ups</h2>
              <Link href={`${base}/tasks`} className="text-xs font-semibold text-brand-700 hover:underline dark:text-emerald-400">
                View all →
              </Link>
            </div>
            <div className="mt-3 space-y-2">
              {data.pendingTasks.length === 0 && data.pendingActivities.length === 0 ? (
                <EmptyState title="All caught up!" description="No pending tasks or follow-ups." />
              ) : (
                <>
                  {data.pendingTasks.slice(0, 4).map((t) => (
                    <div key={t.id} className="flex items-center justify-between gap-2 rounded-xl border border-stone-200/70 bg-stone-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-800/50">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-slate-900 dark:text-stone-100">{t.title}</p>
                        <p className="text-[10px] text-stone-500 dark:text-zinc-400">
                          {t.project?.projectCode || "General"} · {formatDate(t.dueDate)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge status={t.priority} />
                        {role !== "VIEWER" && <Button size="sm" variant="secondary" onClick={() => toggleTask(t.id)}>
                          Done
                        </Button>}
                      </div>
                    </div>
                  ))}
                  {data.pendingActivities.slice(0, 3).map((a) => (
                    <div key={a.id} className="flex items-center justify-between gap-2 rounded-xl border border-stone-200/70 bg-stone-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-800/50">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-slate-900 dark:text-stone-100">{a.title}</p>
                        <p className="text-[10px] text-stone-500 dark:text-zinc-400">
                          {a.client?.name || a.kind} · {formatDate(a.dueDate)}
                        </p>
                      </div>
                      <Link href={`/app/${companySlug}/crm#follow-ups`} className="text-xs font-semibold text-brand-700 hover:underline">
                        Open
                      </Link>
                    </div>
                  ))}
                </>
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* Bottom Row: Cash Accounts + Workforce + Recent Audit Trail */}
      <div className="grid gap-4 lg:grid-cols-3 items-stretch">
        {data.access.bank && (<Card className="p-5 h-full">
          <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-stone-100">Cash & Bank Accounts</h2>
          <div className="space-y-2">
            {data.accounts.map((acc) => (
              <div key={acc.id} className="flex items-center justify-between rounded-xl bg-stone-50/80 px-3 py-2 text-xs dark:bg-zinc-800/60">
                <div>
                  <p className="font-bold text-slate-900 dark:text-stone-100">{acc.name}</p>
                  <p className="text-[10px] text-stone-500 dark:text-zinc-400">{acc.accountType}</p>
                </div>
                <span className="font-extrabold tabular-nums">{formatMoney(acc.currentBalance, acc.currency)}</span>
              </div>
            ))}
          </div>
        </Card>)}

        <Card className="p-5 h-full">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-stone-100">Workforce Snapshot</h2>
            <Users className="h-4 w-4 text-stone-400" />
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-emerald-50/80 p-3 dark:bg-emerald-950/40">
              <p className="text-stone-500 dark:text-zinc-400">Active Staff</p>
              <p className="mt-1 text-lg font-extrabold tabular-nums">{data.workforce.totalEmployees}</p>
            </div>
            <div className="rounded-xl bg-stone-50 p-3 dark:bg-zinc-800/60">
              <p className="text-stone-500 dark:text-zinc-400">Present Today</p>
              <p className="mt-1 text-lg font-extrabold tabular-nums">{data.workforce.presentToday}</p>
            </div>
            <div className="rounded-xl bg-amber-50/80 p-3 dark:bg-amber-950/40">
              <p className="text-stone-500 dark:text-zinc-400">Pending Leaves</p>
              <p className="mt-1 text-lg font-extrabold tabular-nums">{data.workforce.pendingLeaves}</p>
            </div>
            <div className="rounded-xl bg-rose-50/80 p-3 dark:bg-rose-950/40">
              <p className="text-stone-500 dark:text-zinc-400">Expiring Visas</p>
              <p className="mt-1 text-lg font-extrabold tabular-nums">{data.workforce.expiringDocs30d}</p>
            </div>
          </div>
        </Card>

        {data.access.audit && (<Card className="p-5 h-full">
          <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-stone-100">Recent Audit Activity</h2>
          <div className="space-y-2">
            {data.recentActivity.slice(0, 5).map((log) => (
              <div key={log.id} className="flex items-start justify-between gap-2 border-b border-stone-100 pb-2 text-xs last:border-0 dark:border-zinc-800">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-800 dark:text-stone-200">{log.summary}</p>
                  <p className="text-[10px] text-stone-400">{log.user?.fullName || "System"} · {log.action}</p>
                </div>
                <span className="shrink-0 text-[10px] text-stone-400">{formatDate(log.createdAt)}</span>
              </div>
            ))}
          </div>
        </Card>)}
      </div>
    </div>
  );
}
