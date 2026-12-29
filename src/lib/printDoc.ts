import { formatDate } from "./utils";

export const PRINT_TYPES = ["site-report", "quotation", "purchase-order", "invoice", "receipt", "expense", "daily-report", "schedule", "project-profit", "daybook"] as const;
export type PrintType = (typeof PRINT_TYPES)[number];
export const isPrintType = (value: string): value is PrintType => (PRINT_TYPES as readonly string[]).includes(value);

/** Documents that go to clients. The others stay inside the company. */
export const EMAIL_TYPES = ["quotation", "invoice", "receipt"] as const;
export type EmailType = (typeof EMAIL_TYPES)[number];
export const isEmailType = (value: string): value is EmailType => (EMAIL_TYPES as readonly string[]).includes(value);

export type PrintBlock =
  | { kind: "facts"; facts: [string, string][] }
  | { kind: "text"; heading: string; text: string }
  | { kind: "table"; heading?: string; columns: { label: string; number?: boolean }[]; rows: string[][]; totals?: [string, string][] }
  | { kind: "photos"; heading: string; photos: { name: string; url: string }[] };

/** One document, ready to show: the printed page and the email are both made from this. */
export interface PrintDoc {
  title: string;
  number: string;
  date: string;
  /** Printed large across the top when the document no longer counts or is not final. */
  notice?: string;
  company: { name: string; trn: string | null; address: string | null; contact: string; headerImageUrl: string | null; footerImageUrl: string | null };
  blocks: PrintBlock[];
  signatures: string[];
}

/** Leaves out lines without a value. */
export function facts(...list: [string, string | number | null | undefined][]): PrintBlock {
  return { kind: "facts", facts: list.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => [k, String(v)]) };
}

export const textBlocks = (...list: [string, string | null | undefined][]): PrintBlock[] =>
  list.flatMap(([heading, text]) => (text?.trim() ? [{ kind: "text" as const, heading, text: text.trim() }] : []));

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const lines = (s: string) => escape(s).replace(/\r?\n/g, "<br>");

/** An email in plain, inline-styled HTML, because mail programs drop everything else. */
export function emailHtml(message: string, doc?: PrintDoc): string {
  const cell = "padding:8px 10px 8px 0;border-bottom:1px solid #e2e8f0;vertical-align:top;";
  const block = (b: PrintBlock): string => {
    if (b.kind === "facts") return `<table style="margin-top:16px;border-collapse:collapse;">${b.facts.map(([k, v]) => `<tr><td style="padding:3px 20px 3px 0;color:#64748b;vertical-align:top;">${escape(k)}</td><td style="padding:3px 0;"><strong>${lines(v)}</strong></td></tr>`).join("")}</table>`;
    if (b.kind === "text") return `<p style="margin:20px 0 0;"><strong>${escape(b.heading)}</strong><br>${lines(b.text)}</p>`;
    if (b.kind === "photos") return "";
    const align = (i: number) => (b.columns[i].number ? "text-align:right;white-space:nowrap;" : "text-align:left;");
    return `${b.heading ? `<p style="margin:20px 0 0;"><strong>${escape(b.heading)}</strong></p>` : ""}<table style="margin-top:12px;width:100%;border-collapse:collapse;"><tr>${b.columns.map((c, i) => `<th style="${cell}border-bottom:1px solid #0f172a;${align(i)}">${escape(c.label)}</th>`).join("")}</tr>${b.rows.map((r) => `<tr>${r.map((v, i) => `<td style="${cell}${align(i)}">${lines(v)}</td>`).join("")}</tr>`).join("")}${(b.totals ?? []).map(([k, v]) => `<tr><td colspan="${b.columns.length - 1}" style="padding:6px 10px 6px 0;text-align:right;">${escape(k)}</td><td style="padding:6px 10px 6px 0;text-align:right;white-space:nowrap;"><strong>${escape(v)}</strong></td></tr>`).join("")}</table>`;
  };
  const body = doc
    ? `<div style="margin-top:28px;border:1px solid #e2e8f0;padding:24px;"><p style="margin:0;font-size:16px;"><strong>${escape(doc.company.name)}</strong></p>${doc.company.trn ? `<p style="margin:0;color:#64748b;">TRN ${escape(doc.company.trn)}</p>` : ""}<p style="margin:12px 0 0;font-size:20px;"><strong>${escape(doc.title)} ${escape(doc.number)}</strong></p><p style="margin:0;color:#64748b;">${escape(doc.date)}</p>${doc.blocks.map(block).join("")}</div>`
    : "";
  return `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#ffffff;color:#0f172a;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;"><div style="max-width:720px;"><p style="margin:0;">${lines(message)}</p>${body}</div></body></html>`;
}

export const printDate = (d: Date | string | null | undefined) => (d ? formatDate(d) : null);
