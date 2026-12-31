"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Eye, EyeOff, Moon, Sun } from "lucide-react";

/** Only the email address stays on the device. The password is never kept here. */
const EMAIL_KEY = "ruvian:sign-in-email";

export default function SignInPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [nvTheme, setNvTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("ruvian:theme");
      const active: "dark" | "light" = saved === "light" ? "light" : "dark";
      setNvTheme(active);
      document.documentElement.classList.toggle("dark", active === "dark");
      setEmail((typed) => typed || localStorage.getItem(EMAIL_KEY) || "");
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

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, remember }),
      });
      const raw = await res.text();
      let json: any = null;
      if (raw) {
        try {
          json = JSON.parse(raw);
        } catch {
          throw new Error(`Server returned an invalid response (HTTP ${res.status})`);
        }
      }
      if (!res.ok || !json) {
        throw new Error(json?.error || `Sign in failed (HTTP ${res.status})`);
      }
      try {
        if (remember) localStorage.setItem(EMAIL_KEY, email.trim());
        else localStorage.removeItem(EMAIL_KEY);
      } catch {
        // Private windows can refuse storage. The sign-in itself still works.
      }
      window.location.href = `/app/${json.company.slug}/dashboard`;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
      setBusy(false);
    }
  }

  return (
    <div
      data-nv-theme={nvTheme}
      className="norvik-shell relative flex min-h-screen flex-col justify-between overflow-hidden px-5 py-6 transition-colors duration-300 sm:px-8"
    >
      {/* Ambient Radial Glow */}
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

      {/* Center Auth Card */}
      <div className="relative mx-auto my-8 w-full max-w-md">
        <div className="nv-glass rounded-[14px] p-8 shadow-2xl">
          <div className="mb-7 flex flex-col items-center text-center">
            <img
              src={nvTheme === "dark" ? "/ruhvion-logo-dark.png" : "/ruhvion-logo-light.png"}
              alt="Ruhvion CRM"
              className="h-28 w-auto object-contain"
            />
            <span className="nv-mono mt-4 text-[11px] uppercase tracking-wider" style={{ color: "var(--nv-acc)" }}>
              [ workspace access ]
            </span>
            <h1 className="nv-display mt-2 text-2xl font-bold tracking-tight" style={{ color: "var(--nv-ink)" }}>
              Sign in to Ruhvion CRM
            </h1>
            <p className="mt-1.5 text-xs" style={{ color: "var(--nv-muted)" }}>
              Your email automatically opens your assigned company workspace.
            </p>
          </div>

          <form onSubmit={submit} className="space-y-4">
            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-300">
                {error}
              </div>
            )}

            <div>
              <label className="nv-mono mb-1.5 block text-[11px] uppercase tracking-wider" style={{ color: "var(--nv-muted)" }}>
                Work Email <span style={{ color: "var(--nv-acc)" }}>*</span>
              </label>
              <input
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full rounded-xl px-4 py-3 text-sm outline-none transition focus:ring-2 focus:ring-[#f45d22]/50"
                style={{
                  background: "var(--nv-nbox)",
                  border: "1px solid var(--nv-line-2)",
                  color: "var(--nv-ink)",
                }}
              />
            </div>

            <div>
              <label className="nv-mono mb-1.5 block text-[11px] uppercase tracking-wider" style={{ color: "var(--nv-muted)" }}>
                Password <span style={{ color: "var(--nv-acc)" }}>*</span>
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl px-4 py-3 pr-12 text-sm outline-none transition focus:ring-2 focus:ring-[#f45d22]/50"
                  style={{
                    background: "var(--nv-nbox)",
                    border: "1px solid var(--nv-line-2)",
                    color: "var(--nv-ink)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((shown) => !shown)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  title={showPassword ? "Hide password" : "Show password"}
                  className="absolute inset-y-0 right-1 flex w-10 items-center justify-center rounded-xl transition hover:text-[var(--nv-acc)]"
                  style={{ color: "var(--nv-muted)" }}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 py-1 text-sm" style={{ color: "var(--nv-ink)" }}>
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-[#f45d22]" />
              Remember me on this device for 30 days
            </label>

            <button
              type="submit"
              disabled={busy}
              className="group mt-2 flex h-[50px] w-full items-center justify-between rounded-full pl-6 pr-2 text-sm font-semibold transition hover:opacity-90 disabled:opacity-60"
              style={{ background: "var(--nv-acc)", color: "var(--nv-acc-ink)" }}
            >
              <span>{busy ? "Signing In..." : "Sign In to Workspace"}</span>
              <span
                className="flex h-9 w-9 items-center justify-center rounded-full transition-transform group-hover:rotate-45"
                style={{ background: "var(--nv-bg)", color: "var(--nv-ink)" }}
              >
                <ArrowUpRight className="h-4 w-4" />
              </span>
            </button>
          </form>

          <p className="mt-6 text-center text-xs" style={{ color: "var(--nv-muted)" }}>
            New company?{" "}
            <Link href="/signup" className="font-semibold hover:underline" style={{ color: "var(--nv-acc)" }}>
              Create your workspace
            </Link>
          </p>
        </div>
      </div>

      {/* Bottom Note */}
      <div className="relative text-center text-[11px]" style={{ color: "var(--nv-dim)" }}>
        © {new Date().getFullYear()} RUHVION CRM
      </div>
    </div>
  );
}
