import Link from "next/link";
import { ArrowUpRight, Check } from "lucide-react";

const groups = [
  {
    num: "01",
    title: "CRM & Sales Pipeline",
    items: [
      "New Lead & Existing Client Enquiries",
      "Unified Follow-ups, Reminders & Callbacks",
      "Site Inspections & Verification",
      "Versioned Estimations (Purchase/Labour/Overhead)",
      "Distinct BOQ & POQ Management",
      "3-Template Quotations (Overview, Full, Detailed)",
    ],
  },
  {
    num: "02",
    title: "Projects & Operations",
    items: [
      "One-Click Quote to Project + Work Order",
      "Projects, Jobcards & AMC Types",
      "Schedule Phases & Invoice Milestones",
      "Drawings & Document Preview Links",
      "Live Project Costing (BOQ vs Actual)",
      "Tasks & Team Assignments",
    ],
  },
  {
    num: "03",
    title: "Finance & Accounting",
    items: [
      "Standard, Advance, Milestone & Credit Note Invoices",
      "Cash, Bank, Card & Credit Settlement Receipts",
      "Client Credit Limits & Old Balances",
      "Unified PDC Cheques Register (Issued & Received)",
      "Direct Project & Overhead Expenses",
      "Bank & Default Cash/Petty Cash Accounts",
    ],
  },
  {
    num: "04",
    title: "Procurement & Inventory",
    items: [
      "Suppliers & Subcontractors Directory",
      "Material & Subcontract Purchase Orders",
      "Optional Retention % Tracking on POs",
      "Vendor Bills with VAT & Payment Tracking",
      "Item Master & Reorder Alerts",
      "Stock Movements (GRN / Issue / Return)",
    ],
  },
  {
    num: "05",
    title: "Workforce Management",
    items: [
      "Compliant Employee Profiles",
      "Supervisor Flag & Allowances Structure",
      "Daily & Project Labour Attendance Costing",
      "Leave Requests & Approval Workflow",
      "Monthly Payroll Generation",
      "Vehicle Fleet, Registration & Driver Log",
    ],
  },
  {
    num: "06",
    title: "Reports, Analytics & Controls",
    items: [
      "Project Cost Variance & Margin Report",
      "Sales VAT & Purchase VAT Reports",
      "Client & Vendor Statement of Account (SOA)",
      "Daybook Ledger & Activity Audit Log",
      "CSV/Excel Export & Print Views",
      "Role-Based Permissions & Profile Controls",
    ],
  },
];

export default function FeaturesPage() {
  return (
    <div className="mx-auto max-w-[1840px] px-5 py-16 sm:px-8 lg:px-12 lg:py-20">
      <div className="max-w-3xl">
        <span className="nv-mono text-xs uppercase tracking-wider" style={{ color: "var(--nv-acc)" }}>
          [ platform features ]
        </span>
        <h1
          className="nv-display mt-3 font-bold leading-[1.06] tracking-tight"
          style={{ fontSize: "clamp(2rem, 3.6vw, 3.6rem)", color: "var(--nv-ink)" }}
        >
          Everything required to run{" "}
          <span style={{ color: "var(--nv-acc)" }}>contracting, trading &amp; service companies</span>.
        </h1>
        <p className="mt-4 text-sm leading-relaxed sm:text-base" style={{ color: "var(--nv-muted)" }}>
          Designed for operational clarity — consolidating disconnected spreadsheets and legacy tools
          into 8 purposeful panels.
        </p>
      </div>

      <div className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {groups.map((g) => (
          <div key={g.title} className="nv-glass rounded-[14px] p-6 transition">
            <div className="flex items-center justify-between border-b pb-4" style={{ borderColor: "var(--nv-line)" }}>
              <h2 className="nv-display text-lg font-bold" style={{ color: "var(--nv-ink)" }}>
                {g.title}
              </h2>
              <span
                className="nv-mono flex h-8 w-8 items-center justify-center rounded-[4px] text-xs font-semibold"
                style={{ background: "var(--nv-nbox)", color: "var(--nv-acc)" }}
              >
                {g.num}
              </span>
            </div>
            <ul className="mt-4 space-y-2.5 text-sm" style={{ color: "var(--nv-muted)" }}>
              {g.items.map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--nv-acc)" }} />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="mt-14 text-center">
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
