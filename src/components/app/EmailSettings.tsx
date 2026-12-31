"use client";

import { useCallback, useEffect, useState } from "react";
import { cn, formatDate } from "@/lib/utils";
import { inboxChanged } from "@/lib/useInbox";
import { Badge, Button, Card, Field, Input, Select, TableRecordsSkeleton } from "@/components/ui/primitives";
import { FormDraft } from "@/components/app/FormDraft";

type Api = (url: string, init?: RequestInit) => Promise<any>;
interface Account { fromName: string; address: string; host: string; port: number; username: string; verifiedAt: string | null }
interface Message { id: string; kind: string; reference: string; toAddress: string; subject: string; status: "WAITING" | "SENDING" | "SENT" | "FAILED"; error: string | null; createdByName: string; createdAt: string; sentAt: string | null }

const URL = "/api/v1/email";
const PROVIDERS = [
  { id: "gmail", label: "Gmail or Google Workspace", host: "smtp.gmail.com", port: 465, help: "Google needs an app password: Google Account, Security, 2-Step Verification, App passwords." },
  { id: "zoho", label: "Zoho Mail", host: "smtp.zoho.com", port: 465, help: "Use an app password from Zoho Accounts, Security. Some regions use smtp.zoho.in or smtp.zoho.eu." },
  { id: "outlook", label: "Microsoft 365", host: "smtp.office365.com", port: 587, help: "The Microsoft 365 administrator has to allow SMTP sign-in (authenticated SMTP) for this mailbox." },
  { id: "other", label: "Another provider", host: "", port: 465, help: "Your hosting company gives you the outgoing mail server, often mail.yourcompany.com." },
];
const STATUS: Record<Message["status"], [badge: string, label: string]> = { WAITING: ["PENDING", "Not sent"], SENDING: ["IN_PROGRESS", "Sending"], SENT: ["PAID", "Sent"], FAILED: ["REJECTED", "Failed"] };
const muted = "text-sm text-stone-600 dark:text-zinc-400";

/** The address the company's emails come from, and what happened to each email. */
export function EmailSettings({ apiFetch, companyName }: { apiFetch: Api; companyName: string }) {
  const [data, setData] = useState<{ account: Account | null; messages: Message[] } | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await apiFetch(URL));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The email settings could not be loaded");
    }
  }, [apiFetch]);
  useEffect(() => { load(); }, [load]);

  if (!data) return error ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : <TableRecordsSkeleton rows={4} columns={3} />;
  const { account, messages } = data;

  return (
    <div className="space-y-5">
      <Card className="space-y-4 p-5">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-stone-100">Company email</h2>
          <p className={muted}>Quotations, invoices, receipts and engineer assignments are sent from this address.</p>
        </div>
        {account && !editing ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-900 dark:text-stone-100"><span className="font-semibold">{account.fromName}</span>, {account.address}<span className={cn("block", muted)}>{account.host}, checked on {formatDate(account.verifiedAt)}</span></p>
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>Change</Button>
          </div>
        ) : (
          <AccountForm account={account} companyName={companyName} apiFetch={apiFetch} onCancel={account ? () => setEditing(false) : undefined} onSaved={() => { setEditing(false); load(); }} />
        )}
      </Card>

      <section className="space-y-3">
        <h2 className="text-base font-bold text-slate-900 dark:text-stone-100">Emails</h2>
        {messages.length === 0 && <p className={muted}>No emails yet.</p>}
        {messages.length > 0 && <Card className="divide-y divide-stone-200/80 dark:divide-zinc-800">{messages.map((m) => <MessageRow key={m.id} message={m} canSend={Boolean(account)} apiFetch={apiFetch} onDone={load} />)}</Card>}
      </section>
    </div>
  );
}

function AccountForm({ account, companyName, apiFetch, onSaved, onCancel }: { account: Account | null; companyName: string; apiFetch: Api; onSaved: () => void; onCancel?: () => void }) {
  const [provider, setProvider] = useState(() => (account ? (PROVIDERS.find((p) => p.host === account.host) ?? PROVIDERS[3]) : PROVIDERS[0]));
  const [form, setForm] = useState({ fromName: account?.fromName ?? companyName, address: account?.address ?? "", host: account?.host ?? PROVIDERS[0].host, port: account?.port ?? PROVIDERS[0].port, username: account?.username ?? "", password: "" });
  const [ownSignIn, setOwnSignIn] = useState(Boolean(account && account.username !== account.address));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await apiFetch(URL, { method: "POST", body: JSON.stringify({ action: "save_account", ...form, username: ownSignIn ? form.username : form.address }) });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Try again.");
      setBusy(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={save} autoComplete="off">
      <Field label="Email provider">
        <Select value={provider.id} onChange={(e) => { const next = PROVIDERS.find((p) => p.id === e.target.value)!; setProvider(next); setForm({ ...form, host: next.host, port: next.port }); }}>
          {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </Select>
      </Field>
      <p className={muted}>{provider.help}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name that clients see" required><Input required value={form.fromName} onChange={(e) => setForm({ ...form, fromName: e.target.value })} /></Field>
        <Field label="Email address" required><Input required type="email" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
        <Field label="Mail server" required><Input required value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} placeholder="mail.yourcompany.com" /></Field>
        <Field label="Port"><Select value={form.port} onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}>{[465, 587, 25, 2525].map((p) => <option key={p} value={p}>{p}</option>)}</Select></Field>
        {ownSignIn && <Field label="Sign-in name" required><Input required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></Field>}
        <Field label={provider.id === "other" || provider.id === "outlook" ? "Password" : "App password"} required={!account}><Input type="password" autoComplete="new-password" required={!account} placeholder={account ? "Leave empty to keep the saved one" : ""} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-800 dark:text-stone-200"><input type="checkbox" checked={ownSignIn} onChange={(e) => setOwnSignIn(e.target.checked)} /> The sign-in name is not the email address</label>
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      <FormDraft
        id="email-account"
        value={{ ...form, provider: provider.id, ownSignIn }}
        onChange={({ provider: kept, ownSignIn: own, ...rest }) => { setProvider(PROVIDERS.find((p) => p.id === kept) ?? provider); setOwnSignIn(own); setForm({ password: "", ...rest }); }}
      />
      <div className="flex justify-end gap-2">
        {onCancel && <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>}
        <Button type="submit" disabled={busy}>{busy ? "Signing in..." : "Check and save"}</Button>
      </div>
    </form>
  );
}

function MessageRow({ message: m, canSend, apiFetch, onDone }: { message: Message; canSend: boolean; apiFetch: Api; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [badge, label] = STATUS[m.status];

  async function resend() {
    setBusy(true);
    setError("");
    try {
      await apiFetch(URL, { method: "POST", body: JSON.stringify({ action: "resend", id: m.id }) });
      inboxChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The email could not be sent");
    }
    await onDone();
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-slate-900 dark:text-stone-100">{m.subject}</p>
        <p className="break-words text-xs text-stone-500 dark:text-zinc-400">{m.toAddress} · {formatDate(m.sentAt ?? m.createdAt)}, by {m.createdByName}</p>
        {(error || m.error) && <p className="mt-1 text-xs text-rose-700 dark:text-rose-300">{error || m.error}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Badge status={badge} label={label} />
        {(m.status === "WAITING" || m.status === "FAILED") && canSend && <Button size="sm" variant="secondary" disabled={busy} onClick={resend}>{busy ? "Sending..." : "Send now"}</Button>}
      </div>
    </div>
  );
}
