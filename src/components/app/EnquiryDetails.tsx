"use client";

import { ExternalLink, Eye } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";

type OpenDoc = (name: string, source: string, details?: string, url?: string) => void;

function files(enq: any): { name: string; label?: string; url?: string }[] {
  let fromLead: any = [];
  try {
    fromLead = JSON.parse(enq.leadAttachments || "[]");
  } catch {}
  const all = [
    ...String(enq.attachmentNames || "").split(",").map((name) => ({ name: name.trim() })).filter((f) => f.name),
    ...(Array.isArray(fromLead) ? fromLead : []).filter((f) => f?.name).map((f) => ({ name: String(f.name), url: f.url as string | undefined })),
    ...(enq.drawings || []).map((d: any) => ({ name: String(d.url || d.label), label: `${d.label} (${d.version})`, url: d.url as string | undefined })),
  ];
  return all.filter((f, i) => all.findIndex((x) => x.name === f.name) === i);
}

/** Everything the enquiry holds, for the people who visit the site and write its report. An enquiry has no prices. */
export function EnquiryDetails({ enquiry: enq, openDoc, folded = false }: { enquiry: any; openDoc: OpenDoc; folded?: boolean }) {
  if (!enq) return null;
  const contact = (name?: string, phone?: string, email?: string) => [name, phone, email].filter(Boolean).join(" · ");
  const facts: [string, React.ReactNode][] = [
    ["Company", enq.companyName],
    ["Client", enq.client?.name],
    ["Project", enq.projectTitle],
    ["Enquiry date", enq.enquiryDate && formatDate(enq.enquiryDate)],
    ["Contact person", contact(enq.pocName, enq.pocMobile, enq.pocEmail)],
    ["Person on site", contact(enq.sitePersonName, enq.siteContactNo, enq.siteEmail)],
    ["Region", enq.location],
    ["Site address", enq.address],
    ["Map", enq.mapUrl && <a key="map" href={enq.mapUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline">Open map <ExternalLink className="h-3 w-3" /></a>],
    ["Inspection date", enq.inspectionDate && formatDate(enq.inspectionDate)],
    ["Deadline", enq.deadlineDate && formatDate(enq.deadlineDate)],
    ["Reference / drawing no.", enq.referenceDrawingNo],
    ["Lead source", enq.leadSource],
    ["Entered by", enq.loggedByName],
    ["Remarks", enq.remarks],
  ];
  const docs = files(enq);
  const questions = enq.clarifications || [];
  return (
    <details open={!folded} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
      <summary className="cursor-pointer font-semibold text-slate-900">Enquiry details: {enq.inquiryNo}</summary>
      <div className="mt-3 space-y-3">
        <div>
          <p className="text-slate-500">Scope of works</p>
          <p className="mt-0.5 whitespace-pre-wrap text-sm text-slate-900">{enq.scopeOfWorks || "Not filled in"}</p>
        </div>
        <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          {facts.filter(([, value]) => value).map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-slate-500">{label}</dt>
              <dd className="break-words font-medium text-slate-900">{value}</dd>
            </div>
          ))}
        </dl>
        {docs.length > 0 && (
          <div>
            <p className="text-slate-500">Drawings and documents</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {docs.map((f) => (
                <button key={f.name} type="button" onClick={() => openDoc(f.name, `Enquiry ${enq.inquiryNo}`, enq.scopeOfWorks || undefined, f.url)} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-700 hover:border-brand-300">
                  <Eye className="h-3.5 w-3.5 shrink-0 text-brand-600" /> <span className="truncate">{f.label || f.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {questions.length > 0 && (
          <div>
            <p className="text-slate-500">Questions to the client</p>
            <ul className="mt-1 space-y-1.5">
              {questions.map((c: any) => (
                <li key={c.id} className="text-slate-900">
                  <span className="font-medium">{c.question}</span> {c.status === "RESOLVED" ? <span>Answer: {c.answer}</span> : <Badge status="PENDING" label="No answer yet" />}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}
