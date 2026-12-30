"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  ChevronDown,
  ClipboardCheck,
  KeyRound,
  ListTodo,
  Landmark,
  Layers,
  Link2,
  LayoutDashboard,
  LogOut,
  Moon,
  Package,
  Plus,
  Search,
  Settings,
  Sun,
  TrendingUp,
  UserCog,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useInbox } from "@/lib/useInbox";
import { AlertRow } from "@/components/app/AlertRow";
import { Button, Field, Input, Modal } from "@/components/ui/primitives";
import { RoleProvider } from "@/components/app/PermissionsContext";
import { PortfolioExplorer } from "@/components/app/PortfolioExplorer";
import { canApproveAnything, canOpenPage, canPerform, canViewDirectory, type AppAction, type AppModule, type UserExtraAccess } from "@/lib/permissions";

interface ShellProps {
  company: { id: string; name: string; slug: string; currency: string; country: string; defaultTaxRate: number; logoUrl?: string | null };
  user: { id: string; fullName: string; email: string; role: string; extraAccess?: UserExtraAccess; avatarUrl?: string | null };
  companies: { id: string; name: string; slug: string; role: string }[];
  children: React.ReactNode;
}

export function WorkspaceShell({ company, user, companies, children }: ShellProps) {
  const pathname = usePathname();
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [portfolioOpen, setPortfolioOpen] = useState(false);
  const [jumpQuery, setJumpQuery] = useState("");
  const [dark, setDark] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  // The row of pages scrolls sideways on a small screen, so bring the open page into view.
  useEffect(() => {
    const nav = navRef.current;
    const open = nav?.querySelector<HTMLElement>("[aria-current=page]");
    if (!nav || !open) return;
    const [row, item] = [nav.getBoundingClientRect(), open.getBoundingClientRect()];
    nav.scrollLeft += item.left - row.left - (row.width - item.width) / 2;
  }, [pathname]);
  const { inbox, markRead } = useInbox(company.slug, pathname);
  const unread = (inbox?.alerts ?? []).filter((a) => !a.isRead);
  const [pwdForm, setPwdForm] = useState({ currentPassword: "", newPassword: "" });
  const [pwdMsg, setPwdMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("ruvian:theme", next ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  }

  const base = `/app/${company.slug}`;
  // Clients and vendors are part of the CRM, so they open with CRM access.
  const allowed = (href: string, action: AppAction) => {
    const page = href.split("/").pop()!.split("#")[0];
    if (page === "clients" || page === "vendors") return canViewDirectory(user.role) && canPerform(user.role, "crm", action);
    return canPerform(user.role, page as AppModule, action);
  };
  const nav = [
    { href: `${base}/dashboard`, label: "Overview", fullLabel: "Dashboard Overview", icon: LayoutDashboard },
    { href: `${base}/crm`, label: user.role === "SITE_INSPECTOR" ? "Inspections" : "CRM & Sales", fullLabel: "CRM, Enquiries, Report Creation, BOR & Quotations", icon: TrendingUp },
    { href: `${base}/clients`, label: "Clients", fullLabel: "Client Directory, Credit & 360° Portfolio", icon: Building2 },
    { href: `${base}/vendors`, label: "Vendors", fullLabel: "Vendor Directory, Suppliers & Subcontractors", icon: Package },
    { href: `${base}/projects`, label: "Projects", fullLabel: "Projects, Schedules & Work Orders", icon: Briefcase },
    { href: `${base}/procurement`, label: "Supply", fullLabel: "Procurement, POs & Inventory", icon: Package },
    { href: `${base}/finance`, label: "Money", fullLabel: "Finance, Invoices & Banking", icon: Landmark },
    { href: `${base}/workforce`, label: "Workforce", fullLabel: "Workforce, Attendance & Payroll", icon: Users },
    { href: `${base}/reports`, label: "Insights", fullLabel: "Reports, VAT & Analytics", icon: BarChart3 },
  ].filter((item) => allowed(item.href, "view"));
  if (canOpenPage(user.role, "users")) {
    nav.push({ href: `${base}/users`, label: "Users", fullLabel: "Active users, sign-ins, devices & activity log", icon: UserCog });
  }
  if (canApproveAnything(user.role)) {
    nav.splice(1, 0, { href: `${base}/approvals`, label: "Approvals", fullLabel: "Everything waiting for your decision", icon: ClipboardCheck });
  }

  nav.splice(1, 0, { href: `${base}/tasks`, label: "Tasks", fullLabel: "Your tasks, and tasks you gave to others", icon: ListTodo });

  const allDestinations = [
    ...nav,
    { href: `${base}/alerts`, label: "Alerts", fullLabel: "Assignments, due dates, decisions and warnings", icon: Bell },
    ...(canViewDirectory(user.role)
      ? [{ href: `${base}/dashboard#portfolio`, label: "#portfolio", fullLabel: "Find any deal by hash, client or document number", icon: Link2 }]
      : []),
    { href: `${base}/settings`, label: "Settings", fullLabel: "Company Settings, Users & Masters", icon: Settings },
  ];
  const filteredDestinations = allDestinations.filter(
    (d) =>
      !jumpQuery.trim() ||
      d.label.toLowerCase().includes(jumpQuery.toLowerCase()) ||
      d.fullLabel.toLowerCase().includes(jumpQuery.toLowerCase()),
  );

  const initials = user.fullName
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("") || "U";

  const companyInitials = company.name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("") || "RV";

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/signin";
  }

  async function switchCompany(slug: string) {
    if (slug === company.slug) return;
    const res = await fetch("/api/auth/switch-company", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companySlug: slug }),
    });
    if (res.ok) {
      window.location.href = `/app/${slug}/dashboard`;
    }
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdMsg(null);
    const res = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-company-slug": company.slug },
      body: JSON.stringify(pwdForm),
    });
    const json = await res.json();
    if (!res.ok) {
      setPwdMsg({ type: "err", text: json.error || "Failed to update password" });
      return;
    }
    setPwdMsg({ type: "ok", text: "Password updated successfully!" });
    setPwdForm({ currentPassword: "", newPassword: "" });
  }

  return (
    <RoleProvider role={user.role} extraAccess={user.extraAccess || {}}>
      <div className="min-h-screen bg-[#f0eee9] text-slate-900 transition-colors duration-200 dark:bg-[#171615] dark:text-stone-100 print:!bg-white">
        {/* Sunrow Top Navbar (Two-row spatial layout) */}
        <header className="no-print sticky top-0 z-30 border-b border-stone-200/70 bg-[#f0eee9]/85 backdrop-blur-xl dark:border-zinc-800/80 dark:bg-[#171615]/85">
          {/* Row 1: Brand + Open Space + Right Utility Controls */}
          <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6">
            {/* Brand */}
            <Link href={`${base}/dashboard`} className="flex shrink-0 items-center gap-3">
              <img
                src="/ruhvion-logo-light.png"
                alt="Ruhvion CRM"
                className="h-12 w-auto object-contain dark:hidden"
              />
              <img
                src="/ruhvion-logo-dark.png"
                alt="Ruhvion CRM"
                className="hidden h-12 w-auto object-contain dark:block"
              />
              <div className="hidden sm:block">
                <p className="text-base font-extrabold leading-none tracking-tight text-slate-900 dark:text-stone-100">
                  CRM
                </p>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-stone-500 dark:text-zinc-400">
                  Cloud ERP
                </p>
              </div>
            </Link>

            {/* Open spatial middle */}
            <div className="flex-1" />

            {/* Right Controls */}
            <div className="flex shrink-0 items-center gap-2">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen((o) => !o);
                    setProfileOpen(false);
                  }}
                  className="relative flex h-9 w-9 items-center justify-center rounded-full border border-stone-200/80 bg-white/80 text-stone-600 transition hover:bg-white hover:text-slate-900 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  aria-label={unread.length > 0 ? `Alerts, ${unread.length} not read` : "Alerts"}
                  aria-expanded={notifOpen}
                >
                  <Bell className="h-4 w-4" />
                  {unread.length > 0 && (
                    <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-rose-600 px-1 text-center text-[10px] font-bold leading-4 tabular-nums text-white">
                      {unread.length > 99 ? "99+" : unread.length}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
                    {unread.length === 0 ? (
                      <p className="p-4 text-sm text-stone-600 dark:text-zinc-400">{inbox ? "No new alerts." : "Loading alerts..."}</p>
                    ) : (
                      unread.slice(0, 5).map((a) => (
                        <AlertRow
                          key={a.key}
                          alert={a}
                          href={`${base}${a.path}`}
                          onOpen={() => {
                            setNotifOpen(false);
                            markRead([a.key]).catch(() => {});
                          }}
                          className="border-b border-stone-100 px-4 py-2.5 dark:border-zinc-800"
                        />
                      ))
                    )}
                    <Link
                      href={`${base}/alerts`}
                      onClick={() => setNotifOpen(false)}
                      className="flex items-center gap-1 px-4 py-3 text-xs font-bold text-brand-700 hover:underline dark:text-emerald-400"
                    >
                      See all alerts <ArrowUpRight className="h-3 w-3" />
                    </Link>
                  </div>
                )}
              </div>

              {/* Company Switcher Pill */}
              <div className="hidden md:flex items-center gap-2 rounded-full border border-stone-200/80 bg-white/80 py-1 pl-1.5 pr-3 dark:border-zinc-800 dark:bg-zinc-900/80">
                {company.logoUrl ? (
                  <img src={company.logoUrl} alt={company.name} className="h-7 w-7 rounded-full object-cover border border-stone-200" />
                ) : (
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-stone-100 text-[10px] font-extrabold text-stone-700 dark:bg-zinc-800 dark:text-stone-200">
                    {companyInitials}
                  </span>
                )}
                {companies.length > 1 ? (
                  <select
                    aria-label="Switch company"
                    value={company.slug}
                    onChange={(e) => switchCompany(e.target.value)}
                    className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none dark:text-stone-100"
                  >
                    {companies.map((c) => (
                      <option key={c.id} value={c.slug} className="dark:bg-zinc-900">
                        {c.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="leading-tight">
                    <p className="max-w-[180px] truncate text-xs font-bold text-slate-900 dark:text-stone-100">{company.name}</p>
                    <p className="text-[10px] text-stone-500 dark:text-zinc-400">{company.country} · Tax {company.defaultTaxRate}%</p>
                  </div>
                )}
              </div>

              {/* User Profile Pill */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen((o) => !o);
                    setNotifOpen(false);
                  }}
                  className="flex items-center gap-2 rounded-full border border-stone-200/80 bg-white/80 py-1 pl-1 pr-2.5 text-left transition hover:bg-white dark:border-zinc-800 dark:bg-zinc-900/80 dark:hover:bg-zinc-800"
                >
                  {user.avatarUrl ? (
                    <img src={user.avatarUrl} alt={user.fullName} className="h-7 w-7 rounded-full object-cover border border-stone-200" />
                  ) : (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#181b1a] text-[11px] font-bold text-white dark:bg-emerald-500 dark:text-zinc-950">
                      {initials}
                    </span>
                  )}
                  <div className="hidden lg:block leading-tight">
                    <p className="max-w-[110px] truncate text-xs font-bold text-slate-900 dark:text-stone-100">{user.fullName}</p>
                    <p className="text-[10px] font-medium text-stone-500 dark:text-zinc-400">{user.role.replace(/_/g, " ")}</p>
                  </div>
                  <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
                </button>
                {profileOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-2xl border border-stone-200/90 bg-white/95 p-1.5 shadow-xl backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
                    <div className="border-b border-stone-100 px-3 py-2 dark:border-zinc-800">
                      <p className="truncate text-xs font-bold text-slate-900 dark:text-stone-100">{user.fullName}</p>
                      <p className="truncate text-[11px] text-stone-500 dark:text-zinc-400">{user.email}</p>
                      <p className="mt-1 inline-block rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-700 dark:bg-zinc-800 dark:text-stone-300">
                        {user.role}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setPwdMsg(null);
                        setPwdOpen(true);
                      }}
                      className="mt-1 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-zinc-800"
                    >
                      <KeyRound className="h-3.5 w-3.5" /> Change Password
                    </button>
                    <Link
                      href={`${base}/settings`}
                      onClick={() => setProfileOpen(false)}
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-zinc-800"
                    >
                      <Settings className="h-3.5 w-3.5" /> Profile & Settings
                    </Link>
                    <button
                      type="button"
                      onClick={logout}
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                    >
                      <LogOut className="h-3.5 w-3.5" /> Sign Out
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Row 2: Full-freedom Spatial Navigation Bar with Icons */}
          <div className="border-t border-stone-200/60 dark:border-zinc-800/70">
            <div className="mx-auto max-w-[1600px] px-4 py-1.5 sm:px-6">
              <nav
                ref={navRef}
                aria-label="Primary navigation"
                className={cn(
                  "flex items-center gap-1 overflow-x-auto rounded-full border border-stone-200/80 bg-white/75 p-1 shadow-xs backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/80",
                  // A full menu fills the row; a short one is only as wide as its pages.
                  nav.length > 6 ? "w-full" : "w-fit max-w-full",
                )}
              >
                {nav.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold whitespace-nowrap transition-all duration-150",
                        active
                          ? "bg-[#181b1a] text-white shadow-sm dark:bg-white dark:text-zinc-950"
                          : "text-stone-600 hover:bg-stone-200/60 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-stone-100",
                      )}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{item.label}</span>
                      {item.href === `${base}/approvals` && Boolean(inbox?.approvals) && (
                        <span className="rounded-full bg-amber-400 px-1.5 text-[10px] font-bold tabular-nums text-zinc-950">{inbox!.approvals}</span>
                      )}
                    </Link>
                  );
                })}
              </nav>
            </div>
          </div>
        </header>

        {/* Sunrow Left Floating Dark Dock (Bottom Bar on Mobile/Tablet) */}
        <aside
          aria-label="Quick dock"
          className="no-print fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/10 bg-[#181b1a] p-1.5 text-stone-300 shadow-2xl lg:bottom-auto lg:left-4 lg:top-1/2 lg:-translate-y-1/2 lg:translate-x-0 lg:flex-col"
        >
          <button
            type="button"
            title="Quick Jump"
            aria-label="Quick Jump"
            onClick={() => {
              setJumpQuery("");
              setSearchOpen(true);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full text-stone-300 transition hover:bg-white/10 hover:text-white"
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Quick Create"
            aria-label="Quick Create"
            onClick={() => setQuickOpen(true)}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500 text-zinc-950 transition hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" />
          </button>
          {canViewDirectory(user.role) && (
            <button
              type="button"
              title="#portfolio — Search & Open Full Deal Flow"
              aria-label="Open #portfolio search"
              onClick={() => setPortfolioOpen(true)}
              className={cn(
                "flex h-9 w-9 items-center justify-center rounded-full transition",
                portfolioOpen
                  ? "bg-white text-zinc-950"
                  : "text-stone-300 hover:bg-white/10 hover:text-white",
              )}
            >
              <Link2 className="h-4 w-4" />
            </button>
          )}
          <Link
            href={`${base}/settings`}
            title="Company Settings"
            aria-label="Company Settings"
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded-full transition",
              pathname.startsWith(`${base}/settings`)
                ? "bg-white text-zinc-950"
                : "text-stone-300 hover:bg-white/10 hover:text-white",
            )}
          >
            <Settings className="h-4 w-4" />
          </Link>
          <div className="h-4 w-px bg-white/10 lg:h-px lg:w-4" />
          <button
            type="button"
            title={dark ? "Switch to Light Mode" : "Switch to Dark Mode"}
            aria-label="Toggle theme"
            onClick={toggleTheme}
            className="flex h-9 w-9 items-center justify-center rounded-full text-stone-300 transition hover:bg-white/10 hover:text-white"
          >
            {dark ? <Sun className="h-4 w-4 text-amber-300" /> : <Moon className="h-4 w-4" />}
          </button>
        </aside>

        {/* Main Workspace Canvas */}
        <main className="mx-auto max-w-[1600px] px-4 pb-24 pt-5 sm:px-6 lg:pb-10 lg:pl-20">{children}</main>

        {/* Quick Jump Modal */}
        <Modal open={searchOpen} onClose={() => setSearchOpen(false)} title="Quick Navigation" maxWidth="max-w-md">
          <div className="space-y-3">
            <Input
              autoFocus
              placeholder="Jump to Overview, CRM, Projects, Supply, Money..."
              value={jumpQuery}
              onChange={(e) => setJumpQuery(e.target.value)}
            />
            <div className="space-y-1">
              {filteredDestinations.map((d) => (
                <Link
                  key={d.href}
                  href={d.href}
                  onClick={() => setSearchOpen(false)}
                  className="flex items-center justify-between rounded-xl px-3 py-2.5 text-xs transition hover:bg-stone-100 dark:hover:bg-zinc-800"
                >
                  <div className="flex items-center gap-2.5">
                    <d.icon className="h-4 w-4 text-brand-600 dark:text-emerald-400" />
                    <div>
                      <p className="font-bold text-slate-900 dark:text-stone-100">{d.label}</p>
                      <p className="text-[11px] text-stone-500 dark:text-zinc-400">{d.fullLabel}</p>
                    </div>
                  </div>
                  <ArrowUpRight className="h-3.5 w-3.5 text-stone-400" />
                </Link>
              ))}
            </div>
          </div>
        </Modal>

        {/* Quick Create Shortcuts Modal */}
        <Modal open={quickOpen} onClose={() => setQuickOpen(false)} title="Quick Workspace Actions" maxWidth="max-w-md">
          <div className="grid grid-cols-2 gap-2.5">
            {[
              { label: "New Enquiry", sub: "CRM & Sales", href: `${base}/crm`, icon: TrendingUp },
              { label: "New Project", sub: "Operations", href: `${base}/projects`, icon: Briefcase },
              { label: "New Invoice", sub: "Finance", href: `${base}/finance`, icon: Landmark },
              { label: "New Purchase Order", sub: "Supply", href: `${base}/procurement`, icon: Package },
              { label: "Log Attendance", sub: "Workforce", href: `${base}/workforce`, icon: Users },
              { label: "Company Settings", sub: "Users & Masters", href: `${base}/settings`, icon: Building2 },
            ].filter((item) => allowed(item.href, item.href.endsWith("/settings") ? "view" : "create")).map((item) => (
              <Link
                key={item.label}
                href={item.href}
                onClick={() => setQuickOpen(false)}
                className="flex items-start gap-2.5 rounded-2xl border border-stone-200/80 bg-stone-50/70 p-3 text-left transition hover:border-brand-500/40 hover:bg-white dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#181b1a] text-white dark:bg-emerald-500 dark:text-zinc-950">
                  <item.icon className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-stone-100">{item.label}</p>
                  <p className="text-[11px] text-stone-500 dark:text-zinc-400">{item.sub}</p>
                </div>
              </Link>
            ))}
          </div>
        </Modal>

        {/* #portfolio Quick Search & Full Flow Modal */}
        <Modal
          open={portfolioOpen}
          onClose={() => setPortfolioOpen(false)}
          title="#portfolio — Full Deal Flow & Hash Search"
          maxWidth="max-w-5xl"
        >
          {portfolioOpen && <PortfolioExplorer companySlug={company.slug} openHash={null} />}
        </Modal>

        {/* Change Password Modal */}
        <Modal open={pwdOpen} onClose={() => setPwdOpen(false)} title="Change Password">
          <form onSubmit={changePassword} className="space-y-4">
            {pwdMsg && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                  pwdMsg.type === "ok"
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                    : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-200"
                }`}
              >
                {pwdMsg.text}
              </div>
            )}
            <Field label="Current Password" required>
              <Input type="password" required value={pwdForm.currentPassword} onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })} />
            </Field>
            <Field label="New Password (min 8 chars)" required>
              <Input type="password" minLength={8} required value={pwdForm.newPassword} onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setPwdOpen(false)}>Cancel</Button>
              <Button type="submit">Update Password</Button>
            </div>
          </form>
        </Modal>
      </div>
    </RoleProvider>
  );
}
