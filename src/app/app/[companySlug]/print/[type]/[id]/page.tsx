"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Printer } from "lucide-react";
import { AlertBanner, Button, PageRecordsSkeleton } from "@/components/ui/primitives";
import { isPrintType, type PrintBlock, type PrintDoc } from "@/lib/printDoc";
import { useTenantApi } from "@/lib/useTenantApi";
import { cn } from "@/lib/utils";

/** Any document as a printed A4 page. The browser's print window can also save it as a PDF. */
export default function PrintPage() {
  const params = useParams<{ companySlug: string; type: string; id: string }>();
  const { apiFetch } = useTenantApi(params.companySlug);
  const [doc, setDoc] = useState<PrintDoc | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isPrintType(params.type)) return setError("Document not found");
    apiFetch(`/api/v1/documents?type=${params.type}&id=${params.id}`)
      .then(setDoc)
      .catch((e) => setError(e instanceof Error ? e.message : "The document could not be loaded"));
  }, [apiFetch, params.type, params.id]);

  // The browser suggests the page title as the name of the PDF.
  useEffect(() => {
    if (!doc) return;
    const before = document.title;
    document.title = [doc.title, doc.number, doc.number ? "" : doc.date].filter(Boolean).join(" ").replace(/[\\/:*?"<>|]/g, "-");
    return () => { document.title = before; };
  }, [doc]);

  if (error) return <AlertBanner feedback={{ type: "error", text: error }} onClose={() => setError(null)} />;
  if (!doc) return <PageRecordsSkeleton kpiCount={0} tabsCount={0} rows={6} columns={4} />;
  const { company } = doc;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="no-print flex items-center justify-between gap-3">
        <p className="text-sm text-stone-600 dark:text-zinc-400">To save a PDF, choose &quot;Save as PDF&quot; as the printer.</p>
        <Button size="sm" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" /> Print</Button>
      </div>

      {/* Paper is white in the dark theme too, so these colors don't follow the theme. */}
      <article className="rounded-2xl border border-[#e2e8f0] bg-[#ffffff] p-6 text-sm text-[#0f172a] sm:p-10 print:rounded-none print:border-0 print:p-0">
        {company.headerImageUrl && <img src={company.headerImageUrl} alt="" className="mb-6 max-h-32 w-full object-contain" />}
        <header className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-[#0f172a] pb-4">
          <div className="min-w-0">
            <p className="text-lg font-bold">{company.name}</p>
            {company.address && <p className="whitespace-pre-line">{company.address}</p>}
            {company.contact && <p>{company.contact}</p>}
            {company.trn && <p>TRN {company.trn}</p>}
          </div>
          <div className="sm:text-right">
            <h1 className="text-2xl font-bold">{doc.title}</h1>
            {doc.number && <p className="font-mono text-base font-bold">{doc.number}</p>}
            <p>{doc.date}</p>
          </div>
        </header>
        {doc.notice && <p className="mt-4 border-2 border-[#b91c1c] px-3 py-1.5 text-center font-bold uppercase text-[#b91c1c]">{doc.notice}</p>}
        {doc.blocks.map((block, i) => <Block key={i} block={block} />)}
        <footer className="mt-16 grid gap-8 break-inside-avoid" style={{ gridTemplateColumns: `repeat(${doc.signatures.length}, minmax(0, 16rem))` }}>
          {doc.signatures.map((label) => <p key={label} className="border-t border-[#94a3b8] pt-2 text-[#64748b]">{label}</p>)}
        </footer>
        {company.footerImageUrl && <img src={company.footerImageUrl} alt="" className="mt-8 max-h-24 w-full object-contain" />}
      </article>
    </div>
  );
}

function Block({ block: b }: { block: PrintBlock }) {
  if (b.kind === "facts") {
    return (
      <dl className="mt-5 grid gap-x-8 gap-y-2 sm:grid-cols-2 print:grid-cols-2">
        {b.facts.map(([label, value]) => (
          <div key={label} className="flex gap-3">
            <dt className="w-32 shrink-0 text-[#64748b]">{label}</dt>
            <dd className="min-w-0 break-words font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
    );
  }
  if (b.kind === "text") {
    return (
      <section className="mt-6">
        <h2 className="break-after-avoid font-bold">{b.heading}</h2>
        <p className="mt-1 whitespace-pre-wrap break-words">{b.text}</p>
      </section>
    );
  }
  if (b.kind === "photos") {
    return (
      <section className="mt-6">
        <h2 className="break-after-avoid font-bold">{b.heading}</h2>
        <div className="mt-2 grid grid-cols-2 gap-3">
          {b.photos.map((p) => <figure key={p.url} className="break-inside-avoid"><img src={p.url} alt={p.name} className="max-h-80 w-full object-contain" /><figcaption className="mt-1 break-words text-xs text-[#64748b]">{p.name}</figcaption></figure>)}
        </div>
      </section>
    );
  }
  const side = (i: number) => (b.columns[i].number ? "text-right tabular-nums whitespace-nowrap" : "");
  return (
    <section className="mt-6">
      {b.heading && <h2 className="break-after-avoid font-bold">{b.heading}</h2>}
      <div className="mt-2 overflow-x-auto print:overflow-visible">
        <table className="w-full border-collapse text-left">
          <thead><tr className="border-y border-[#0f172a]">{b.columns.map((c, i) => <th key={c.label} className={cn("py-2 pr-3 last:pr-0", side(i))}>{c.label}</th>)}</tr></thead>
          <tbody>
            {b.rows.map((row, r) => (
              <tr key={r} className={cn("break-inside-avoid border-b border-[#e2e8f0] align-top", row.includes("Total") && "font-bold")}>
                {row.map((value, i) => <td key={i} className={cn("py-2 pr-3 last:pr-0", side(i))}><span className="whitespace-pre-wrap">{value}</span></td>)}
              </tr>
            ))}
            {b.totals?.map(([label, value], i) => (
              <tr key={label} className={cn("break-inside-avoid", (label.startsWith("Total") || i === b.totals!.length - 1) && "font-bold")}>
                <td colSpan={b.columns.length - 1} className="py-1.5 pr-3 text-right">{label}</td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
