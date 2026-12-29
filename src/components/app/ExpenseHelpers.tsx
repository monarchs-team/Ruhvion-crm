"use client";

import { useState } from "react";
import { FileText, Paperclip } from "lucide-react";
import { CATEGORY_LABELS, type CostCategory } from "@/lib/projectMoney";
import { Button, Textarea } from "@/components/ui/primitives";

type Api = (url: string, init?: RequestInit) => Promise<any>;

/** One stored file to add or remove: the bill behind an expense, or a file for an email. */
export function FilePicker({ name, url, label = "Attach the bill", accept = "image/jpeg,image/png,image/webp,.pdf", onChange }: { label?: string; accept?: string; name?: string | null; url?: string | null; onChange: (file: { name: string; url: string } | null) => void }) {
  const [state, setState] = useState<{ busy: boolean; error: string }>({ busy: false, error: "" });

  async function upload(file: File) {
    setState({ busy: true, error: "" });
    const body = new FormData();
    body.append("file", file);
    try {
      const res = await fetch("/api/v1/files", { method: "POST", body });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "The file could not be uploaded");
      onChange({ name: file.name, url: json.url });
      setState({ busy: false, error: "" });
    } catch (e) {
      setState({ busy: false, error: e instanceof Error ? e.message : "The file could not be uploaded" });
    }
  }

  return (
    <div className="space-y-1">
      {url ? (
        <p className="flex items-center gap-3 text-sm">
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-2 font-semibold text-brand-700 hover:underline dark:text-emerald-400"><FileText className="h-4 w-4 shrink-0" /><span className="truncate">{name || "File"}</span></a>
          <button type="button" className="text-xs font-semibold text-rose-700 hover:underline dark:text-rose-300" onClick={() => onChange(null)}>Remove</button>
        </p>
      ) : (
        <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border border-stone-300 px-4 text-sm font-semibold focus-within:ring-2 focus-within:ring-brand-500 hover:bg-stone-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
          <Paperclip className="h-4 w-4" /> {state.busy ? "Uploading..." : label}
          <input type="file" className="sr-only" disabled={state.busy} accept={accept} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) upload(file); }} />
        </label>
      )}
      {state.error && <p role="alert" className="text-xs text-rose-700">{state.error}</p>}
    </div>
  );
}

/** Shown when a cost was refused: what is missing, and a request to the Manager for exactly that. */
export function AskBudget({ over, apiFetch, onAsked }: { over: { error: string; projectId: string; category: CostCategory; amount: number }; apiFetch: Api; onAsked: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function ask() {
    setBusy(true);
    setError("");
    try {
      await apiFetch("/api/v1/finance/projects", { method: "PATCH", body: JSON.stringify({ action: "ask_budget", projectId: over.projectId, category: over.category, amount: over.amount, reason }) });
      onAsked();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request could not be sent");
      setBusy(false);
    }
  }

  return (
    <div role="alert" className="space-y-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-900 dark:bg-rose-950/40 dark:text-rose-200" onChange={(e) => e.stopPropagation()}>
      <p>{over.error}</p>
      <Textarea aria-label="Why is more budget needed?" rows={2} placeholder={`Why is more ${CATEGORY_LABELS[over.category].toLowerCase()} budget needed?`} value={reason} onChange={(e) => setReason(e.target.value)} />
      {error && <p className="font-semibold">{error}</p>}
      <Button type="button" size="sm" disabled={busy || reason.trim().length < 3} onClick={ask}>{busy ? "Sending..." : "Ask the Manager"}</Button>
    </div>
  );
}
