"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Moon, ShieldCheck, Sun } from "lucide-react";

export default function SignUpPage() {
  const [form, setForm] = useState({
    companyName: "",
    country: "UAE",
    currency: "AED",
    defaultTaxRate: "5",
    trnNumber: "",
    fullName: "",
    email: "",
    phone: "",
    password: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [nvTheme, setNvTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("ruvian:theme");
      const active: "dark" | "light" = saved === "light" ? "light" : "dark";
      setNvTheme(active);
      document.documentElement.classList.toggle("dark", active === "dark");
    } catch {
      // ignore
    }
  }, []);

  function toggleTheme() {
    const next: "dark" | "light" = nvTheme === "dark" ? "light" : "dark";
    setNvTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    try {
      localStorage.setItem("ruvian:theme", next);
    } catch {
      // ignore
    }
  }

  function onCountryChange(country: string) {
    const preset: Record<string, { currency: string; tax: string }> = {
      UAE: { currency: "AED", tax: "5" },
      "Saudi Arabia": { currency: "SAR", tax: "15" },
      India: { currency: "INR", tax: "18" },
      USA: { currency: "USD", tax: "0" },
    };
    const p = preset[country] || { currency: "USD", tax: "0" };
    setForm({ ...form, country, currency: p.currency, defaultTaxRate: p.tax });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Registration failed");
      window.location.href = `/app/${json.company.slug}/dashboard`;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not register");
      setBusy(false);
    }
  }

  const inputStyle = {
    background: "var(--nv-nbox)",
    border: "1px solid var(--nv-line-2)",
    color: "var(--nv-ink)",
  };

  return (
    <div
      data-nv-theme={nvTheme}
      className="norvik-shell relative flex min-h-screen flex-col justify-between overflow-hidden px-5 py-6 transition-colors duration-300 sm:px-8"
    >
      <div
        className="pointer-events-none absolute -top-24 right-[-10%] h-[480px] w-[480px] rounded-full blur-[130px]"
        style={{ background: "var(--nv-glow)" }}
      />

      {/* Top Bar */}
      <div className="relative mx-auto flex w-full max-w-[1840px] items-center justify-between">
        <Link
          href="/"
          className="nv-mono inline-flex items-center gap-2 text-xs transition hover:text-[var(--nv-acc)]"
          style={{ color: "var(--nv-muted)" }}
        >
          <ArrowLeft className="h-3.5 w-3.5" /> [ back to home ]
        </Link>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle color theme"
          className="flex h-10 w-10 items-center justify-center rounded-full border transition hover:border-[var(--nv-acc)]"
          style={{ borderColor: "var(--nv-line-2)", color: "var(--nv-ink)" }}
        >
          {nvTheme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>

      {/* Center Registration Card */}
      <div className="relative mx-auto my-8 w-full max-w-xl">
        <div className="nv-glass rounded-[14px] p-8 shadow-2xl">
          <div className="mb-6 flex flex-col items-center text-center">
            <img
              src={nvTheme === "dark" ? "/ruhvion-logo-dark.png" : "/ruhvion-logo-light.png"}
              alt="Ruhvion CRM"
              className="h-28 w-auto object-contain"
            />
            <span className="nv-mono mt-4 text-[11px] uppercase tracking-wider" style={{ color: "var(--nv-acc)" }}>
              [ new company workspace ]
            </span>
            <h1 className="nv-display mt-2 text-2xl font-bold tracking-tight" style={{ color: "var(--nv-ink)" }}>
              Register your company workspace
            </h1>
            <p className="mt-1.5 text-xs" style={{ color: "var(--nv-muted)" }}>
              Creates a private workspace with ready-to-use accounting defaults, tax codes &amp; numbering.
            </p>
          </div>

          <form onSubmit={submit} className="space-y-4">
            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-300">
                {error}
              </div>
            )}

            <div className="space-y-3 rounded-xl p-4" style={{ background: "var(--nv-nbox)", border: "1px solid var(--nv-line)" }}>
              <p className="nv-mono text-[11px] uppercase tracking-wider" style={{ color: "var(--nv-acc)" }}>
                [ company details ]
              </p>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>
                  Company Name <span style={{ color: "var(--nv-acc)" }}>*</span>
                </label>
                <input
                  required
                  value={form.companyName}
                  onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                  placeholder="e.g. Horizon Contracting LLC"
                  className="w-full rounded-lg px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#f45d22]/50"
                  style={inputStyle}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>Country</label>
                  <select
                    value={form.country}
                    onChange={(e) => onCountryChange(e.target.value)}
                    className="w-full rounded-lg px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#f45d22]/50"
                    style={inputStyle}
                  >
                    <option value="UAE" className="bg-[#141110] text-[#f6f3ef]">UAE</option>
                    <option value="Saudi Arabia" className="bg-[#141110] text-[#f6f3ef]">Saudi Arabia</option>
                    <option value="India" className="bg-[#141110] text-[#f6f3ef]">India</option>
                    <option value="USA" className="bg-[#141110] text-[#f6f3ef]">USA</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>Currency</label>
                  <input
                    required
                    value={form.currency}
                    onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })}
                    className="w-full rounded-lg px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#f45d22]/50"
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>Tax Rate %</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={form.defaultTaxRate}
                    onChange={(e) => setForm({ ...form, defaultTaxRate: e.target.value })}
                    className="w-full rounded-lg px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#f45d22]/50"
                    style={inputStyle}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>TRN / Tax ID (Optional)</label>
                <input
                  value={form.trnNumber}
                  onChange={(e) => setForm({ ...form, trnNumber: e.target.value })}
                  placeholder="100..."
                  className="w-full rounded-lg px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#f45d22]/50"
                  style={inputStyle}
                />
              </div>
            </div>

            <div className="space-y-3 rounded-xl p-4" style={{ background: "var(--nv-nbox)", border: "1px solid var(--nv-line)" }}>
              <p className="nv-mono text-[11px] uppercase tracking-wider" style={{ color: "var(--nv-acc)" }}>
                [ admin account ]
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>
                    Full Name <span style={{ color: "var(--nv-acc)" }}>*</span>
                  </label>
                  <input
                    required
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    placeholder="Admin Name"
                    className="w-full rounded-lg px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#f45d22]/50"
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>Phone</label>
                  <input
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+971 ..."
                    className="w-full rounded-lg px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#f45d22]/50"
                    style={inputStyle}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>
                  Work Email <span style={{ color: "var(--nv-acc)" }}>*</span>
                </label>
                <input
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="admin@company.com"
                  className="w-full rounded-lg px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#f45d22]/50"
                  style={inputStyle}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>
                  Password (min 8 characters) <span style={{ color: "var(--nv-acc)" }}>*</span>
                </label>
                <input
                  type="password"
                  minLength={8}
                  required
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder="••••••••"
                  className="w-full rounded-lg px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#f45d22]/50"
                  style={inputStyle}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="group flex h-[50px] w-full items-center justify-between rounded-full pl-6 pr-2 text-sm font-semibold transition hover:opacity-90 disabled:opacity-60"
              style={{ background: "var(--nv-acc)", color: "var(--nv-acc-ink)" }}
            >
              <span>{busy ? "Creating Workspace..." : "Create Workspace & Launch Dashboard"}</span>
              <span
                className="flex h-9 w-9 items-center justify-center rounded-full transition-transform group-hover:rotate-45"
                style={{ background: "var(--nv-bg)", color: "var(--nv-ink)" }}
              >
                <ArrowUpRight className="h-4 w-4" />
              </span>
            </button>

            <p className="flex items-center justify-center gap-1.5 text-[11px]" style={{ color: "var(--nv-muted)" }}>
              <ShieldCheck className="h-3.5 w-3.5" style={{ color: "var(--nv-acc)" }} /> Every company gets a dedicated, private workspace.
            </p>
          </form>

          <p className="mt-5 text-center text-xs" style={{ color: "var(--nv-muted)" }}>
            Already have a workspace?{" "}
            <Link href="/signin" className="font-semibold hover:underline" style={{ color: "var(--nv-acc)" }}>
              Sign in
            </Link>
          </p>
        </div>
      </div>

      <div className="relative text-center text-[11px]" style={{ color: "var(--nv-dim)" }}>
        © {new Date().getFullYear()} RUHVION CRM
      </div>
    </div>
  );
}
