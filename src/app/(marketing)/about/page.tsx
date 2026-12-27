import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-10 px-5 py-16 sm:px-8 lg:px-12 lg:py-20">
      <div>
        <span className="nv-mono text-xs uppercase tracking-wider" style={{ color: "var(--nv-acc)" }}>
          [ about ruhvion crm ]
        </span>
        <h1
          className="nv-display mt-3 font-bold leading-[1.06] tracking-tight"
          style={{ fontSize: "clamp(2rem, 3.6vw, 3.6rem)", color: "var(--nv-ink)" }}
        >
          Modern business software built from{" "}
          <span style={{ color: "var(--nv-acc)" }}>real operational workflows</span>.
        </h1>
      </div>

      <div className="space-y-4 text-sm leading-relaxed sm:text-base" style={{ color: "var(--nv-muted)" }}>
        <p>
          Too many growing companies are forced to juggle spreadsheets, disconnected invoicing apps,
          outdated legacy ERPs, and chat threads just to track one project from enquiry to payment.
        </p>
        <p>
          Ruhvion CRM replaces fragmented tools with a unified multi-company business suite covering
          CRM &amp; Sales, Site Inspections, Estimations, BOQ/POQ, Projects, Finance, Procurement,
          Inventory, Workforce, and Analytics — with clear role control from day one.
        </p>
      </div>

      <div className="grid gap-5 sm:grid-cols-3">
        {[
          { k: "8", v: "Unified operational panels" },
          { k: "100%", v: "Dedicated company workspaces" },
          { k: "0", v: "Day-1 setup blockers" },
        ].map((stat) => (
          <div key={stat.v} className="nv-glass rounded-[14px] p-6">
            <p className="nv-display text-3xl font-bold" style={{ color: "var(--nv-acc)" }}>
              {stat.k}
            </p>
            <p className="mt-1.5 text-xs font-medium" style={{ color: "var(--nv-muted)" }}>
              {stat.v}
            </p>
          </div>
        ))}
      </div>

      <div>
        <Link
          href="/signup"
          className="group inline-flex h-[54px] items-center gap-3 rounded-full pl-6 pr-2.5 text-sm font-semibold transition hover:opacity-90"
          style={{ background: "var(--nv-acc)", color: "var(--nv-acc-ink)" }}
        >
          Create Your Workspace
          <span
            className="flex h-[38px] w-[38px] items-center justify-center rounded-full transition-transform group-hover:rotate-45"
            style={{ background: "var(--nv-bg)", color: "var(--nv-ink)" }}
          >
            <ArrowUpRight className="h-4 w-4" />
          </span>
        </Link>
      </div>
    </div>
  );
}
