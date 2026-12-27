import Link from "next/link";
import { ArrowUpRight, Building2, Factory, Globe2, Wrench } from "lucide-react";

const solutions = [
  {
    num: "01",
    icon: Factory,
    title: "Steel Fabrication & MEP Contracting",
    desc: "Manage site inspections, multi-head estimations, BOQ/POQ baselines, drawings, subcontractor POs, and milestone invoicing inside one pipeline.",
  },
  {
    num: "02",
    icon: Wrench,
    title: "Facility Management & AMC Services",
    desc: "Track property maintenance clients, short jobcard tickets, recurring AMC reminders, technician assignments, and service catalogs.",
  },
  {
    num: "03",
    icon: Building2,
    title: "General Contracting & Fit-Out",
    desc: "Control project budgets, materials issued from store, vendor bills, site labour cost, retention terms, and real-time margin variance.",
  },
  {
    num: "04",
    icon: Globe2,
    title: "Multi-Company & Multi-Branch Groups",
    desc: "Run UAE, KSA, India, and international entities with independent workspaces, currencies, tax rates, and dedicated company access.",
  },
];

export default function SolutionsPage() {
  return (
    <div className="mx-auto max-w-[1840px] px-5 py-16 sm:px-8 lg:px-12 lg:py-20">
      <div className="max-w-3xl">
        <span className="nv-mono text-xs uppercase tracking-wider" style={{ color: "var(--nv-acc)" }}>
          [ solutions ]
        </span>
        <h1
          className="nv-display mt-3 font-bold leading-[1.06] tracking-tight"
          style={{ fontSize: "clamp(2rem, 3.6vw, 3.6rem)", color: "var(--nv-ink)" }}
        >
          Built for real-world operations,{" "}
          <span style={{ color: "var(--nv-acc)" }}>not just contact lists</span>.
        </h1>
      </div>

      <div className="mt-12 grid gap-6 md:grid-cols-2">
        {solutions.map((s) => (
          <div key={s.title} className="nv-glass rounded-[14px] p-7 transition">
            <div className="flex items-center justify-between">
              <span
                className="inline-flex h-11 w-11 items-center justify-center rounded-[10px]"
                style={{ background: "var(--nv-acc-soft)", color: "var(--nv-acc)" }}
              >
                <s.icon className="h-6 w-6" />
              </span>
              <span
                className="nv-mono flex h-9 w-9 items-center justify-center rounded-[4px] text-xs font-semibold"
                style={{ background: "var(--nv-nbox)", color: "var(--nv-muted)" }}
              >
                {s.num}
              </span>
            </div>
            <h2 className="nv-display mt-5 text-xl font-bold" style={{ color: "var(--nv-ink)" }}>
              {s.title}
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed" style={{ color: "var(--nv-muted)" }}>
              {s.desc}
            </p>
          </div>
        ))}
      </div>

      <div className="mt-14">
        <Link
          href="/signup"
          className="group inline-flex h-[54px] items-center gap-3 rounded-full pl-6 pr-2.5 text-sm font-semibold transition hover:opacity-90"
          style={{ background: "var(--nv-acc)", color: "var(--nv-acc-ink)" }}
        >
          Launch Your Company Workspace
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
