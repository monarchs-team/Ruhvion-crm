import Link from "next/link";
import { ArrowUpRight, Check } from "lucide-react";

const tiers = [
  {
    name: "Starter",
    price: "$49",
    desc: "For small service teams getting started with structured sales & projects.",
    features: [
      "Up to 5 users",
      "CRM & Sales Pipeline",
      "Quotations & Work Orders",
      "Basic Invoicing & Expenses",
      "Default Cash & Petty Cash",
    ],
    featured: false,
  },
  {
    name: "Growth",
    price: "$129",
    desc: "Full quote-to-cash, procurement, inventory & HR suite for growing companies.",
    features: [
      "Up to 25 users",
      "All 8 integrated modules",
      "BOQ/POQ & Cost Variance",
      "Procurement, POs & Inventory",
      "Payroll, Attendance & Fleet",
      "VAT & SOA Reports",
    ],
    featured: true,
  },
  {
    name: "Enterprise",
    price: "Custom",
    desc: "Multi-branch groups with dedicated onboarding & migration support.",
    features: [
      "Unlimited users & branches",
      "Multi-company switching",
      "Custom RBAC & approval tiers",
      "Legacy data migration",
      "Priority SLA & support",
    ],
    featured: false,
  },
];

export default function PricingPage() {
  return (
    <div className="mx-auto max-w-[1840px] px-5 py-16 sm:px-8 lg:px-12 lg:py-20">
      <div className="mx-auto max-w-2xl text-center">
        <span className="nv-mono text-xs uppercase tracking-wider" style={{ color: "var(--nv-acc)" }}>
          [ pricing ]
        </span>
        <h1
          className="nv-display mt-3 font-bold leading-[1.06] tracking-tight"
          style={{ fontSize: "clamp(2rem, 3.6vw, 3.6rem)", color: "var(--nv-ink)" }}
        >
          Simple per-company{" "}
          <span style={{ color: "var(--nv-acc)" }}>SaaS pricing</span>
        </h1>
        <p className="mt-3 text-sm leading-relaxed" style={{ color: "var(--nv-muted)" }}>
          Every workspace starts with private company separation, tax configuration, and automatic
          document numbering.
        </p>
      </div>

      <div className="mt-12 grid gap-6 md:grid-cols-3">
        {tiers.map((t) => (
          <div
            key={t.name}
            className="nv-glass flex flex-col justify-between rounded-[14px] p-7 transition"
            style={
              t.featured
                ? {
                    borderColor: "var(--nv-acc)",
                    boxShadow: "0 0 36px var(--nv-acc-soft), inset 0 1px 0 var(--nv-acc)",
                  }
                : undefined
            }
          >
            <div>
              <div className="flex items-center justify-between">
                <h2 className="nv-display text-xl font-bold" style={{ color: "var(--nv-ink)" }}>
                  {t.name}
                </h2>
                {t.featured && (
                  <span
                    className="nv-mono rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase"
                    style={{ background: "var(--nv-acc-soft)", color: "var(--nv-acc)" }}
                  >
                    Popular
                  </span>
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed" style={{ color: "var(--nv-muted)" }}>
                {t.desc}
              </p>
              <div className="mt-6 flex items-baseline gap-1.5">
                <span className="nv-display text-4xl font-bold" style={{ color: "var(--nv-ink)" }}>
                  {t.price}
                </span>
                {t.price !== "Custom" && (
                  <span className="text-xs" style={{ color: "var(--nv-dim)" }}>
                    /company/mo
                  </span>
                )}
              </div>

              <ul className="mt-6 space-y-2.5 text-sm" style={{ color: "var(--nv-muted)" }}>
                {t.features.map((f) => (
                  <li key={f} className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--nv-acc)" }} />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>

            <Link
              href={t.price === "Custom" ? "/contact" : "/signup"}
              className="group mt-8 flex h-12 w-full items-center justify-between rounded-full pl-5 pr-2 text-sm font-semibold transition hover:opacity-90"
              style={
                t.featured
                  ? { background: "var(--nv-acc)", color: "var(--nv-acc-ink)" }
                  : {
                      background: "var(--nv-nbox)",
                      border: "1px solid var(--nv-line-2)",
                      color: "var(--nv-ink)",
                    }
              }
            >
              <span>{t.price === "Custom" ? "Contact Sales" : "Start Free Trial"}</span>
              <span
                className="flex h-8 w-8 items-center justify-center rounded-full transition-transform group-hover:rotate-45"
                style={
                  t.featured
                    ? { background: "var(--nv-bg)", color: "var(--nv-ink)" }
                    : { background: "var(--nv-acc)", color: "var(--nv-acc-ink)" }
                }
              >
                <ArrowUpRight className="h-4 w-4" />
              </span>
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}
