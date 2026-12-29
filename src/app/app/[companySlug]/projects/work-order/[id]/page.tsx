"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { useTenantApi } from "@/lib/useTenantApi";
import { AlertBanner, Button, PageRecordsSkeleton } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";

interface WorkLine { description?: string; qty?: string; uom?: string; duration?: string; completionDate?: string }

function workLines(json: string | null): WorkLine[] {
  try {
    const lines: unknown = JSON.parse(json || "[]");
    return Array.isArray(lines) ? lines.filter((l) => l?.description) : [];
  } catch {
    return [];
  }
}

/** The work order as a printed page: the full copy, or the copy without commercial terms for the engineers. */
export default function WorkOrderPrintPage() {
  const { companySlug, id } = useParams<{ companySlug: string; id: string }>();
  const copy = useSearchParams().get("copy") === "full" ? "full" : "engineer";
  const { apiFetch } = useTenantApi(companySlug);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    apiFetch(`/api/v1/projects/documents?workOrderId=${encodeURIComponent(id)}&copy=${copy}`)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "The work order could not be loaded"));
  }, [apiFetch, id, copy]);

  if (error) return <AlertBanner feedback={{ type: "error", text: error }} onClose={() => setError(null)} />;
  if (!data) return <PageRecordsSkeleton kpiCount={0} tabsCount={0} rows={6} columns={4} />;

  const w = data.workOrder;
  const lines = workLines(w.workLines);
  const facts: [string, string | null | undefined][] = [
    ["Client", w.clientName],
    ["Project", data.project ? `${data.project.projectCode}, ${data.project.name}` : w.projectDetails],
    ["Site", w.siteLocation],
    ["Client PO", [w.clientPoNumber, w.poDate && formatDate(w.poDate)].filter(Boolean).join(", ")],
    ["Work starts", w.commenceDate && formatDate(w.commenceDate)],
    ["Work ends", w.completionDate && formatDate(w.completionDate)],
    ["Project engineer", w.projectEngineer?.fullName || w.engineerName],
    ["Site engineer", w.siteEngineer?.fullName],
    ["Technical engineer", w.technicalEngineer?.fullName],
    ["Assigned to", w.assignedTo],
    ...(data.full ? ([["Payment terms", w.paymentTerm]] as [string, string | null][]) : []),
  ];
  const sections: [string, string | null][] = [["Scope of works", w.scopeOfWorks], ["Not included", w.exclusions], ...(data.full ? ([["Terms and conditions", w.terms]] as [string, string | null][]) : [])];

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link href={`/app/${companySlug}/projects#work_orders`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline dark:text-emerald-400"><ArrowLeft className="h-4 w-4" /> Work orders</Link>
        <div className="flex items-center gap-2">
          {data.showPrices && (
            <Link href={`/app/${companySlug}/projects/work-order/${id}?copy=${copy === "full" ? "engineer" : "full"}`} replace className="text-sm font-semibold text-brand-700 hover:underline dark:text-emerald-400">
              {copy === "full" ? "Show the engineer's copy" : "Show the full copy"}
            </Link>
          )}
          <Button size="sm" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" /> Print</Button>
        </div>
      </div>

      {/* Paper is white in the dark theme too, so these colors don't follow the theme. */}
      <article className="rounded-2xl border border-[#e2e8f0] bg-[#ffffff] p-6 text-sm text-[#0f172a] sm:p-10 print:rounded-none print:border-0 print:p-0">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b-2 border-[#0f172a] pb-4">
          <div>
            <p className="text-lg font-bold">{data.company.name}</p>
            <h1 className="text-2xl font-bold">Work order</h1>
          </div>
          <div className="text-right">
            <p className="font-mono text-lg font-bold">{w.iwoNo}</p>
            <p>{formatDate(w.createdAt)}</p>
            <p className="font-semibold">{data.full ? "Full copy" : "Engineer's copy, without prices"}</p>
          </div>
        </header>

        <dl className="mt-5 grid gap-x-8 gap-y-2 sm:grid-cols-2 print:grid-cols-2">
          {facts.filter(([, value]) => value).map(([label, value]) => (
            <div key={label} className="flex gap-3">
              <dt className="w-32 shrink-0 text-[#64748b]">{label}</dt>
              <dd className="font-semibold">{value}</dd>
            </div>
          ))}
        </dl>

        {lines.length > 0 && (
          <div className="mt-6 overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-y border-[#0f172a]">
                  <th className="py-2 pr-3">No.</th><th className="py-2 pr-3">Work</th><th className="py-2 pr-3 text-right">Quantity</th><th className="py-2 pr-3">Unit</th><th className="py-2 pr-3">Duration</th><th className="py-2 whitespace-nowrap">Finish by</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="border-b border-[#e2e8f0] align-top">
                    <td className="py-2 pr-3">{i + 1}</td>
                    <td className="py-2 pr-3">{l.description}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{l.qty}</td>
                    <td className="py-2 pr-3">{l.uom}</td>
                    <td className="py-2 pr-3">{l.duration}</td>
                    <td className="py-2 whitespace-nowrap">{l.completionDate ? formatDate(l.completionDate) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {sections.filter(([, value]) => value).map(([label, value]) => (
          <section key={label} className="mt-6">
            <h2 className="font-bold">{label}</h2>
            <p className="mt-1 whitespace-pre-wrap">{value}</p>
          </section>
        ))}

        <footer className="mt-14 grid grid-cols-3 gap-8 break-inside-avoid">
          {["Prepared by", "Approved by", "Received by"].map((label) => <p key={label} className="border-t border-[#94a3b8] pt-2 text-[#64748b]">{label}</p>)}
        </footer>
      </article>
    </div>
  );
}
