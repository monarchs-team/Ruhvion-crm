import Link from "next/link";
import {
  ArrowUpRight,
  BarChart3,
  Briefcase,
  Building2,
  Landmark,
  Lock,
  Package,
  Settings2,
  TrendingUp,
  Users,
} from "lucide-react";

const gridTags = [
  "[crm]",
  "[leads]",
  "[inspections]",
  "[estimations]",
  "[boq/poq]",
  "[quotations]",
  "[projects]",
  "[finance]",
];

const problems = [
  {
    num: "01",
    title: "Enquiries lost in spreadsheets & chat",
    body: "Leads arrive by email, phone, and referrals, then stall between sales, site engineers, and estimators with zero audit trail.",
  },
  {
    num: "02",
    title: "Slow, inconsistent quotations",
    body: "Rebuilding Overview, Full, and Detailed quotes from scratch wastes hours and introduces pricing mismatches.",
  },
  {
    num: "03",
    title: "Blind project margins & cost variance",
    body: "Without live links from BOQ to purchase orders, expenses, and labour attendance, overruns only appear after invoicing.",
  },
  {
    num: "04",
    title: "Fragmented approvals & manual handoffs",
    body: "Disconnected tools scatter client documents, slow down management sign-offs, and hide company-wide accountability.",
  },
];

const solutions = [
  {
    num: "01",
    title: "Lead-to-Client Sync",
    body: "Capture leads, convert enquiries, and automatically link or create verified Client records without duplicate entries.",
  },
  {
    num: "02",
    title: "3-Template Quotations",
    body: "Generate Overview, Full Quote, or Detailed Quote formats from editable company templates in one click.",
  },
  {
    num: "03",
    title: "Live Project Costing",
    body: "Track materials, subcontractor POs, expenses, and workforce hours against estimated budgets in real time.",
  },
  {
    num: "04",
    title: "Role-Based Company Control",
    body: "Dedicated company workspaces with clear approval flows, document previews, and team-wide accountability.",
  },
];

const capabilities = [
  {
    num: "01",
    icon: TrendingUp,
    title: "CRM & Sales Pipeline",
    desc: "Leads, enquiries, site inspections, estimations, BOQ/POQ, 3-format quotations & client sync.",
  },
  {
    num: "02",
    icon: Briefcase,
    title: "Projects & Operations",
    desc: "Work orders, schedules, drawing attachments, task tracking & live budget variance.",
  },
  {
    num: "03",
    icon: Landmark,
    title: "Finance & Accounting",
    desc: "Tax invoices, milestone billing, receipts, PDC cheques, expenses & bank accounts.",
  },
  {
    num: "04",
    icon: Package,
    title: "Procurement & Inventory",
    desc: "Vendors, subcontractors, purchase orders, supplier bills, GRN & stock movements.",
  },
  {
    num: "05",
    icon: Users,
    title: "Workforce & Fleet",
    desc: "Employee directory, project attendance, leave approvals, payroll & vehicle tracking.",
  },
  {
    num: "06",
    icon: BarChart3,
    title: "Reports & Audit Trails",
    desc: "Cost variance, VAT summaries, client/vendor SOA, daybook & activity audit logs.",
  },
  {
    num: "07",
    icon: Building2,
    title: "Multi-Company SaaS",
    desc: "Dedicated company workspaces, custom company logos, tax codes & sequential numbering.",
  },
  {
    num: "08",
    icon: Settings2,
    title: "Roles & Profile Controls",
    desc: "Granular RBAC permissions, per-user profile & avatar settings across every role.",
  },
];

const pillars = [
  { value: "8", label: "Integrated operational modules" },
  { value: "3", label: "Quotation template formats" },
  { value: "100%", label: "Dedicated company workspaces" },
  { value: "0", label: "Duplicate data entry across teams" },
];

export function NorvikLanding() {
  return (
    <div className="relative overflow-hidden">
      {/* 1. HERO — Modular Wireframe Grid + Ruhvion CRM Editorial Wordmark */}
      <section className="relative min-h-[calc(100vh-76px)] border-b" style={{ borderColor: "var(--nv-line)" }}>
        <div
          className="pointer-events-none absolute -top-24 right-[-10%] h-[560px] w-[560px] rounded-full blur-[130px]"
          style={{ background: "var(--nv-glow)" }}
        />

        <div className="pointer-events-none absolute inset-0 mx-auto grid max-w-[1840px] grid-cols-2 opacity-40 sm:grid-cols-4 lg:grid-cols-8">
          {gridTags.map((tag) => (
            <div
              key={tag}
              className="relative flex flex-col justify-between border-r p-3"
              style={{ borderColor: "var(--nv-line)" }}
            >
              <span className="nv-mono text-[11px]" style={{ color: "var(--nv-dim)" }}>
                {tag}
              </span>
              <span className="nv-mono text-[10px]" style={{ color: "var(--nv-dim)" }}>
                +
              </span>
            </div>
          ))}
        </div>

        <div className="relative mx-auto flex min-h-[calc(100vh-76px)] max-w-[1840px] flex-col justify-between px-5 py-12 sm:px-8 lg:px-12 lg:py-16">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <span className="nv-mono text-xs uppercase tracking-wider" style={{ color: "var(--nv-muted)" }}>
              [ multi-tenant business operating system ]
            </span>
            <span className="nv-mono inline-flex items-center gap-2 text-xs" style={{ color: "var(--nv-acc)" }}>
              <Lock className="h-3.5 w-3.5" /> [ unified · multi-company ]
            </span>
          </div>

          <div className="my-10 grid items-center gap-10 lg:grid-cols-[1.35fr_0.65fr]">
            <div>
              <h1
                className="nv-mark font-bold uppercase leading-[0.92] tracking-[0.03em]"
                style={{
                  fontSize: "clamp(2.8rem, 7.2vw, 7rem)",
                  color: "var(--nv-ink)",
                }}
              >
                RUHVION <span style={{ color: "var(--nv-acc)" }}>CRM</span>
              </h1>
              <p
                className="nv-display mt-5 max-w-2xl font-semibold leading-[1.08] tracking-tight"
                style={{
                  fontSize: "clamp(1.65rem, 2.8vw, 2.75rem)",
                  color: "var(--nv-ink)",
                }}
              >
                Run your entire company from{" "}
                <span style={{ color: "var(--nv-acc)" }}>one unified system</span>.
              </p>
            </div>

            <div className="nv-glass rounded-[14px] p-6">
              <div className="flex items-start justify-between gap-3 border-b pb-4" style={{ borderColor: "var(--nv-line)" }}>
                <span className="nv-mono text-xs leading-relaxed" style={{ color: "var(--nv-acc)" }}>
                  [ built for business leaders ]
                </span>
                <span className="nv-mono text-[11px]" style={{ color: "var(--nv-dim)" }}>
                  MULTI-TENANT OS
                </span>
              </div>

              <div className="mt-4 space-y-3">
                <p className="nv-display text-base font-semibold leading-snug" style={{ color: "var(--nv-ink)" }}>
                  Turn operational complexity into predictable margin.
                </p>
                <div className="space-y-2.5 pt-1">
                  {[
                    {
                      code: "01",
                      title: "Adaptive Workflows",
                      desc: "Modular panels that evolve with how your teams win and deliver work.",
                    },
                    {
                      code: "02",
                      title: "Real-Time Margin Control",
                      desc: "Live clarity across pipeline, approvals, project costs, and cashflow.",
                    },
                    {
                      code: "03",
                      title: "Dedicated Company Workspaces",
                      desc: "Private company environments with role-based access and complete activity history.",
                    },
                  ].map((item) => (
                    <div
                      key={item.code}
                      className="flex items-start gap-3 rounded-lg p-2.5"
                      style={{ background: "var(--nv-nbox)", border: "1px solid var(--nv-line)" }}
                    >
                      <span className="nv-mono mt-0.5 text-[11px] font-semibold" style={{ color: "var(--nv-acc)" }}>
                        {item.code}
                      </span>
                      <div>
                        <p className="text-xs font-semibold" style={{ color: "var(--nv-ink)" }}>
                          {item.title}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-relaxed" style={{ color: "var(--nv-muted)" }}>
                          {item.desc}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col items-start justify-between gap-6 pt-4 md:flex-row md:items-end">
            <p className="max-w-md text-sm leading-relaxed sm:text-base" style={{ color: "var(--nv-muted)" }}>
              CRM &amp; Sales, Site Inspections, BOQ/POQ Estimations, 3-Template Quotations, Projects,
              Procurement, Finance, and Workforce — tailored for multi-company teams.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/signup"
                className="group inline-flex h-[54px] items-center gap-3 rounded-full pl-6 pr-2.5 text-sm font-semibold transition hover:opacity-90"
                style={{ background: "var(--nv-acc)", color: "var(--nv-acc-ink)" }}
              >
                Create Workspace
                <span
                  className="flex h-[38px] w-[38px] items-center justify-center rounded-full transition-transform group-hover:rotate-45"
                  style={{ background: "var(--nv-bg)", color: "var(--nv-ink)" }}
                >
                  <ArrowUpRight className="h-4 w-4" />
                </span>
              </Link>

              <Link
                href="/signin"
                className="group inline-flex h-[54px] items-center gap-3 rounded-full border pl-6 pr-2.5 text-sm font-semibold transition hover:border-[var(--nv-acc)]"
                style={{
                  borderColor: "var(--nv-line-2)",
                  color: "var(--nv-ink)",
                }}
              >
                Sign In
                <span
                  className="flex h-[38px] w-[38px] items-center justify-center rounded-full transition-transform group-hover:rotate-45"
                  style={{ background: "var(--nv-acc)", color: "var(--nv-acc-ink)" }}
                >
                  <ArrowUpRight className="h-4 w-4" />
                </span>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 2. PROBLEMS */}
      <section className="border-b py-20 lg:py-24" style={{ borderColor: "var(--nv-line)" }}>
        <div className="mx-auto max-w-[1840px] px-5 sm:px-8 lg:px-12">
          <div
            className="mb-12 flex items-center justify-between border-b pb-4"
            style={{ borderColor: "var(--nv-line)" }}
          >
            <span className="nv-mono text-xs" style={{ color: "var(--nv-muted)" }}>
              [ sound familiar? ]
            </span>
            <span className="nv-mono text-xs" style={{ color: "var(--nv-dim)" }}>
              [ RUHVION CRM ]
            </span>
          </div>

          <div className="grid gap-12 lg:grid-cols-[0.9fr_1.4fr] lg:items-start">
            <div className="space-y-8">
              <h2
                className="nv-display font-bold leading-[1.06] tracking-tight"
                style={{ fontSize: "clamp(2.1rem, 3.4vw, 3.6rem)", color: "var(--nv-ink)" }}
              >
                You’re winning work,{" "}
                <span style={{ color: "var(--nv-acc)" }}>but losing visibility?</span>
              </h2>

              <div className="relative inline-block p-4" style={{ border: "1px dashed var(--nv-sel)" }}>
                <span
                  className="nv-mono absolute -top-3 left-2 px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{ background: "var(--nv-sel)", color: "#070b12" }}
                >
                  system · bottleneck
                </span>
                <p className="max-w-xs text-xs leading-relaxed" style={{ color: "var(--nv-muted)" }}>
                  Fragmented tools force teams to re-type client details, lose inspection files, and
                  discover project cost overruns weeks too late.
                </p>
              </div>
            </div>

            <div>
              <p className="nv-mono mb-5 text-xs uppercase tracking-wider" style={{ color: "var(--nv-dim)" }}>
                4 operational bottlenecks that bring teams to Ruhvion CRM
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                {problems.map((p) => (
                  <div key={p.num} className="nv-glass rounded-[6px] p-6 transition">
                    <div className="flex items-center justify-between">
                      <span
                        className="nv-mono inline-flex h-8 w-8 items-center justify-center rounded-[4px] text-xs font-semibold"
                        style={{ background: "var(--nv-nbox)", color: "var(--nv-acc)" }}
                      >
                        {p.num}
                      </span>
                    </div>
                    <h3 className="nv-display mt-5 text-lg font-semibold" style={{ color: "var(--nv-ink)" }}>
                      {p.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed" style={{ color: "var(--nv-muted)" }}>
                      {p.body}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. SOLUTION */}
      <section className="border-b py-20 lg:py-24" style={{ borderColor: "var(--nv-line)" }}>
        <div className="mx-auto max-w-[1840px] px-5 sm:px-8 lg:px-12">
          <div className="grid gap-10 lg:grid-cols-[1.2fr_0.8fr] lg:items-end">
            <div>
              <span className="nv-mono text-xs" style={{ color: "var(--nv-acc)" }}>
                [ our answer ]
              </span>
              <h2
                className="nv-display mt-3 font-bold leading-[1.06] tracking-tight"
                style={{ fontSize: "clamp(2.1rem, 3.4vw, 3.8rem)", color: "var(--nv-ink)" }}
              >
                Operations{" "}
                <span style={{ color: "var(--nv-acc)" }}>without guesswork</span>
              </h2>
            </div>
            <p className="text-sm leading-relaxed sm:text-base" style={{ color: "var(--nv-muted)" }}>
              Every stage updates automatically from verified team actions — no manual status
              juggling, no duplicate data entry, and complete visibility across departments.
            </p>
          </div>

          <div
            className="relative my-10 h-px w-full"
            style={{
              background: "linear-gradient(90deg, var(--nv-acc), var(--nv-acc-soft), transparent)",
            }}
          >
            <span
              className="absolute -top-1 left-0 h-2.5 w-2.5 rounded-full"
              style={{ background: "var(--nv-acc)", boxShadow: "0 0 12px var(--nv-acc)" }}
            />
            <span
              className="absolute -top-1 left-[40%] h-2.5 w-2.5 rounded-full"
              style={{ background: "var(--nv-acc-hi)", boxShadow: "0 0 12px var(--nv-acc-hi)" }}
            />
          </div>

          <div className="grid border-t sm:grid-cols-2 lg:grid-cols-4" style={{ borderColor: "var(--nv-line)" }}>
            {solutions.map((s, idx) => (
              <div
                key={s.num}
                className={`py-7 lg:px-6 ${idx > 0 ? "lg:border-l" : "lg:pl-0"}`}
                style={{ borderColor: "var(--nv-line)" }}
              >
                <div className="flex items-center justify-between">
                  <h3 className="nv-display text-lg font-semibold" style={{ color: "var(--nv-ink)" }}>
                    {s.title}
                  </h3>
                  <span
                    className="nv-mono flex h-9 w-9 items-center justify-center rounded-[4px] text-xs font-semibold"
                    style={{
                      background: "var(--nv-nbox)",
                      border: "1px solid var(--nv-line)",
                      color: "var(--nv-acc)",
                    }}
                  >
                    {s.num}
                  </span>
                </div>
                <div className="my-4 h-px w-full" style={{ background: "var(--nv-line)" }} />
                <p className="text-sm leading-relaxed" style={{ color: "var(--nv-muted)" }}>
                  {s.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 4. CAPABILITIES */}
      <section className="border-b py-20 lg:py-24" style={{ borderColor: "var(--nv-line)" }}>
        <div className="mx-auto max-w-[1840px] px-5 sm:px-8 lg:px-12">
          <div className="mb-12 flex flex-col justify-between gap-6 md:flex-row md:items-end">
            <div>
              <span className="nv-mono text-xs" style={{ color: "var(--nv-acc)" }}>
                [ what it covers ]
              </span>
              <h2
                className="nv-display mt-3 font-bold leading-[1.06] tracking-tight"
                style={{ fontSize: "clamp(2.1rem, 3.4vw, 3.8rem)", color: "var(--nv-ink)" }}
              >
                Eight modules, one system
              </h2>
            </div>
            <p className="max-w-md text-sm leading-relaxed" style={{ color: "var(--nv-muted)" }}>
              Every department works inside one shared company workspace — from first sales enquiry
              to final tax invoice, procurement, and payroll.
            </p>
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {capabilities.map((c) => (
              <div key={c.num} className="nv-glass group rounded-[14px] p-6 transition">
                <div className="flex items-center justify-between">
                  <span
                    className="flex h-11 w-11 items-center justify-center rounded-[10px]"
                    style={{ background: "var(--nv-acc-soft)", color: "var(--nv-acc)" }}
                  >
                    <c.icon className="h-5 w-5" />
                  </span>
                  <span
                    className="nv-mono flex h-11 w-11 items-center justify-center rounded-[4px] text-xs font-semibold"
                    style={{
                      background: "var(--nv-nbox)",
                      border: "1px solid var(--nv-line)",
                      color: "var(--nv-muted)",
                    }}
                  >
                    {c.num}
                  </span>
                </div>
                <h3 className="nv-display mt-6 text-lg font-semibold" style={{ color: "var(--nv-ink)" }}>
                  {c.title}
                </h3>
                <p className="mt-2 text-xs leading-relaxed" style={{ color: "var(--nv-muted)" }}>
                  {c.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5. PILLARS */}
      <section className="border-b" style={{ borderColor: "var(--nv-line)" }}>
        <div className="mx-auto grid max-w-[1840px] sm:grid-cols-2 lg:grid-cols-4">
          {pillars.map((p, idx) => (
            <div
              key={p.label}
              className={`px-6 py-12 sm:px-8 lg:px-10 ${idx > 0 ? "border-t lg:border-l lg:border-t-0" : ""}`}
              style={{ borderColor: "var(--nv-line)" }}
            >
              <div
                className="nv-display tabular-nums font-bold leading-none tracking-tight"
                style={{ fontSize: "clamp(2.8rem, 4.8vw, 5.2rem)", color: "var(--nv-ink)" }}
              >
                {p.value}
              </div>
              <p className="mt-3 text-xs sm:text-sm" style={{ color: "var(--nv-muted)" }}>
                {p.label}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* 6. CLOSING CTA */}
      <section className="relative overflow-hidden py-20 lg:py-28">
        <div
          className="pointer-events-none absolute bottom-0 left-1/3 h-[420px] w-[420px] rounded-full blur-[130px]"
          style={{ background: "var(--nv-glow)" }}
        />
        <div className="relative mx-auto max-w-[1840px] px-5 sm:px-8 lg:px-12">
          <span className="nv-mono text-xs" style={{ color: "var(--nv-acc)" }}>
            [ next step ]
          </span>
          <h2
            className="nv-display mt-4 max-w-4xl font-bold leading-[1.04] tracking-tight"
            style={{ fontSize: "clamp(2.4rem, 4.6vw, 4.8rem)", color: "var(--nv-ink)" }}
          >
            Built like a system.{" "}
            <span style={{ color: "var(--nv-acc)" }}>Ready for your company.</span>
          </h2>

          <div className="mt-10 flex flex-col items-start justify-between gap-6 md:flex-row md:items-end">
            <p className="max-w-lg text-sm leading-relaxed sm:text-base" style={{ color: "var(--nv-muted)" }}>
              Launch your company workspace with ready-to-use accounting defaults, tax codes,
              document numbering, and team role controls in 60 seconds.
            </p>

            <Link
              href="/signup"
              className="group inline-flex h-[54px] shrink-0 items-center gap-3 rounded-full pl-6 pr-2.5 text-sm font-semibold transition hover:opacity-90"
              style={{ background: "var(--nv-acc)", color: "var(--nv-acc-ink)" }}
            >
              Register Your Company
              <span
                className="flex h-[38px] w-[38px] items-center justify-center rounded-full transition-transform group-hover:rotate-45"
                style={{ background: "var(--nv-bg)", color: "var(--nv-ink)" }}
              >
                <ArrowUpRight className="h-4 w-4" />
              </span>
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
