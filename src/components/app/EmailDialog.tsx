"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Send } from "lucide-react";
import { usePermissions } from "@/components/app/PermissionsContext";
import { FilePicker } from "@/components/app/ExpenseHelpers";
import { Button, Field, Input, Modal, TableRecordsSkeleton, Textarea } from "@/components/ui/primitives";
import { FormDraft } from "@/components/app/FormDraft";
import type { EmailType } from "@/lib/printDoc";
import { useTenantApi } from "@/lib/useTenantApi";
import { formatDate } from "@/lib/utils";

interface Draft { reference: string; to: string; subject: string; message: string; problem: string | null; from: string | null; sent: { toAddress: string; sentAt: string }[] }

const TITLES: Record<EmailType, string> = { quotation: "Email quotation", invoice: "Email invoice", receipt: "Email receipt" };

/** Shows the email before it goes out: who gets it, what it says, and the document that comes with it. */
export function EmailDialog({ type, id, onClose, onSent, extra }: { type: EmailType; id: string; onClose: () => void; onSent: (message: string) => void; extra?: React.ReactNode }) {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { apiFetch } = useTenantApi(companySlug);
  const { can } = usePermissions();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [form, setForm] = useState({ to: "", cc: "", subject: "", message: "" });
  const [files, setFiles] = useState<{ name: string; url: string }[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let open = true;
    apiFetch(`/api/v1/email?type=${type}&id=${encodeURIComponent(id)}`)
      .then((d: Draft) => {
        if (!open) return;
        setDraft(d);
        setForm({ to: d.to, cc: "", subject: d.subject, message: d.message });
      })
      .catch((e) => open && setError(e instanceof Error ? e.message : "The email could not be prepared"));
    return () => { open = false; };
  }, [apiFetch, type, id]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { to, warning } = await apiFetch("/api/v1/email", { method: "POST", body: JSON.stringify({ action: "send", type, id, ...form, attachments: files }) });
      onSent(`${draft?.reference} was emailed${warning ? `. ${warning}` : ` to ${to}.`}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The email could not be sent");
      setBusy(false);
    }
  }

  const blocked = draft && (draft.problem ?? (draft.from ? null : "The company's email is not set up yet."));
  // Inside a table or another dialog this window would be cut off, so it hangs on the page itself.
  return createPortal(
    <Modal open onClose={busy ? () => {} : onClose} title={draft ? `${TITLES[type]} ${draft.reference}` : TITLES[type]}>
      {!draft && !error && <TableRecordsSkeleton rows={4} columns={1} />}
      {draft && (
        <form className="space-y-4" onSubmit={send}>
          {blocked && (
            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              {blocked} {!draft.problem && (can("settings", "edit") ? <Link className="font-semibold underline" href={`/app/${companySlug}/settings#email`}>Open Settings, Email</Link> : "Ask an Admin to do this.")}
            </p>
          )}
          {draft.sent.length > 0 && <p className="text-sm text-stone-600 dark:text-zinc-400">Already emailed to {draft.sent.map((s) => `${s.toAddress} on ${formatDate(s.sentAt)}`).join("; ")}.</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="To" required><Input required type="text" inputMode="email" autoComplete="off" placeholder="client@company.com" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></Field>
            <Field label="Copy to"><Input type="text" inputMode="email" autoComplete="off" value={form.cc} onChange={(e) => setForm({ ...form, cc: e.target.value })} /></Field>
          </div>
          <Field label="Subject" required><Input required value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field>
          <Field label="Message" required><Textarea required rows={9} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} /></Field>
          <p className="text-sm text-stone-600 dark:text-zinc-400">
            The full {type} appears below your message. <Link className="font-semibold text-brand-700 hover:underline dark:text-emerald-400" href={`/app/${companySlug}/print/${type}/${encodeURIComponent(id)}`} target="_blank">See it</Link>
          </p>
          {files.map((f, i) => <FilePicker key={f.url} name={f.name} url={f.url} onChange={() => setFiles(files.filter((_, x) => x !== i))} />)}
          {files.length < 5 && <FilePicker label="Attach a file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.dwg" onChange={(file) => file && setFiles([...files, file])} />}
          {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          <FormDraft id={`email-${type}-${id}`} value={{ ...form, files }} onChange={({ files: kept, ...rest }) => { setForm(rest); setFiles(kept || []); }} />
          <div className="flex flex-wrap items-center justify-end gap-2">
            {extra}
            <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || Boolean(blocked)}><Send className="h-4 w-4" /> {busy ? "Sending..." : "Send email"}</Button>
          </div>
        </form>
      )}
      {!draft && error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    </Modal>,
    document.body,
  );
}
