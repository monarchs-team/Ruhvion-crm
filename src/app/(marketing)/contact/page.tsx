"use client";

import { useState } from "react";
import { ArrowUpRight, CheckCircle2 } from "lucide-react";

export default function ContactPage() {
  const [form, setForm] = useState({ name: "", email: "", companyName: "", phone: "", message: "" });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/public/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not submit message");
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send");
    } finally {
      setBusy(false);
    }
  }

  const inputStyle = {
    background: "var(--nv-nbox)",
    border: "1px solid var(--nv-line-2)",
    color: "var(--nv-ink)",
  };

  return (
    <div className="mx-auto max-w-2xl px-5 py-16 sm:px-8 lg:py-20">
      <span className="nv-mono text-xs uppercase tracking-wider" style={{ color: "var(--nv-acc)" }}>
        [ contact sales ]
      </span>
      <h1
        className="nv-display mt-3 font-bold leading-[1.06] tracking-tight"
        style={{ fontSize: "clamp(2rem, 3.4vw, 3.2rem)", color: "var(--nv-ink)" }}
      >
        Let&apos;s onboard{" "}
        <span style={{ color: "var(--nv-acc)" }}>your company</span>
      </h1>
      <p className="mt-2.5 text-sm leading-relaxed" style={{ color: "var(--nv-muted)" }}>
        Questions about multi-branch rollout, data migration, or enterprise plans? Send us a message.
      </p>

      {done ? (
        <div className="nv-glass mt-8 rounded-[14px] p-8 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10" style={{ color: "var(--nv-acc)" }} />
          <h2 className="nv-display mt-3 text-xl font-bold" style={{ color: "var(--nv-ink)" }}>
            Message received!
          </h2>
          <p className="mt-1.5 text-sm" style={{ color: "var(--nv-muted)" }}>
            Thank you for reaching out. Our team will contact you shortly.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="nv-glass mt-8 space-y-4 rounded-[14px] p-7">
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-300">
              {error}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>
                Your Name <span style={{ color: "var(--nv-acc)" }}>*</span>
              </label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Full name"
                className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--nv-acc)]"
                style={inputStyle}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>
                Work Email <span style={{ color: "var(--nv-acc)" }}>*</span>
              </label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="you@company.com"
                className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--nv-acc)]"
                style={inputStyle}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>
                Company Name
              </label>
              <input
                value={form.companyName}
                onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                placeholder="Company LLC"
                className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--nv-acc)]"
                style={inputStyle}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>
                Phone
              </label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+971 ..."
                className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--nv-acc)]"
                style={inputStyle}
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium" style={{ color: "var(--nv-muted)" }}>
              Message <span style={{ color: "var(--nv-acc)" }}>*</span>
            </label>
            <textarea
              rows={4}
              required
              value={form.message}
              onChange={(e) => setForm({ ...form, message: e.target.value })}
              placeholder="Tell us about your team size and workflows..."
              className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--nv-acc)]"
              style={inputStyle}
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="group flex h-[50px] w-full items-center justify-between rounded-full pl-6 pr-2 text-sm font-semibold transition hover:opacity-90 disabled:opacity-60"
            style={{ background: "var(--nv-acc)", color: "var(--nv-acc-ink)" }}
          >
            <span>{busy ? "Sending..." : "Send Inquiry"}</span>
            <span
              className="flex h-9 w-9 items-center justify-center rounded-full transition-transform group-hover:rotate-45"
              style={{ background: "var(--nv-bg)", color: "var(--nv-ink)" }}
            >
              <ArrowUpRight className="h-4 w-4" />
            </span>
          </button>
        </form>
      )}
    </div>
  );
}
