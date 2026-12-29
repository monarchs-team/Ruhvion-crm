"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FileText, Printer } from "lucide-react";
import type { HandoverDocument } from "@/app/api/v1/projects/documents/route";
import { formatMoney } from "@/lib/utils";
import { Modal, Skeleton } from "@/components/ui/primitives";

/** The documents of one work order. The server leaves out everything with prices for people who may not see them. */
export function HandoverDocuments({ workOrderId, base, apiFetch, onClose }: { workOrderId: string | null; base: string; apiFetch: (url: string) => Promise<any>; onClose: () => void }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setData(null);
    setError("");
    if (!workOrderId) return;
    let current = true;
    apiFetch(`/api/v1/projects/documents?workOrderId=${encodeURIComponent(workOrderId)}`)
      .then((d) => current && setData(d))
      .catch((e) => current && setError(e instanceof Error ? e.message : "The documents could not be loaded"));
    return () => {
      current = false;
    };
  }, [workOrderId, apiFetch]);

  const list = (title: string, note: string, documents: HandoverDocument[]) => (
    <section>
      <h4 className="text-sm font-bold text-slate-900 dark:text-stone-100">{title}</h4>
      <p className="text-xs text-stone-500 dark:text-zinc-400">{note}</p>
      <ul className="mt-2 divide-y divide-stone-200/80 dark:divide-zinc-800">
        {documents.map((d, i) => {
          const Icon = d.path?.includes("/work-order/") ? Printer : FileText;
          const label = <><Icon className="h-3.5 w-3.5 shrink-0" /> <span className="min-w-0 break-words">{d.name}</span></>;
          const linkClass = "inline-flex min-w-0 items-center gap-2 text-sm font-semibold text-brand-700 hover:underline dark:text-emerald-400";
          return (
            <li key={`${d.name}-${i}`} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                {d.path ? (
                  <Link href={`${base}${d.path}`} className={linkClass} onClick={() => d.path?.includes("#") && onClose()}>{label}</Link>
                ) : d.url ? (
                  <a href={d.url} target="_blank" rel="noreferrer" className={linkClass}>{label}</a>
                ) : (
                  <span className="inline-flex min-w-0 items-center gap-2 text-sm text-stone-500 dark:text-zinc-400">{label}</span>
                )}
                {d.detail && <p className="text-xs text-stone-500 dark:text-zinc-400">{d.detail}</p>}
              </div>
              {d.amount !== undefined && <span className="shrink-0 text-sm font-bold tabular-nums text-slate-900 dark:text-stone-100">{formatMoney(d.amount, data.company.currency)}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <Modal open={Boolean(workOrderId)} onClose={onClose} title={data ? `Documents for ${data.workOrder.iwoNo}` : "Documents"} maxWidth="max-w-xl">
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {!data && !error && <Skeleton className="h-40 w-full" />}
      {data && (
        <div className="space-y-6">
          {data.full && list("With prices", "For the Accountant and management. Engineers don't see these.", data.commercial)}
          {data.budget.length > 0 && (
            <section>
              <h4 className="text-sm font-bold text-slate-900 dark:text-stone-100">Cost budget from the estimation</h4>
              <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
                {data.budget.map((b: { label: string; amount: number }) => (
                  <div key={b.label} className="flex justify-between gap-3">
                    <dt className="text-stone-500 dark:text-zinc-400">{b.label}</dt>
                    <dd className="font-semibold tabular-nums text-slate-900 dark:text-stone-100">{formatMoney(b.amount, "")}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {list("Without prices", data.full ? "This is the set the engineers get." : "Everything you need for the site.", data.site)}
        </div>
      )}
    </Modal>
  );
}
