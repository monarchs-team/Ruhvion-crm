"use client";

import { useCallback, useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { AlertBanner, Button, Card, EmptyState, Input } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";

interface Deleted { id: string; kindName: string; label: string; extraRows: number; deletedByName: string; deletedAt: string }
interface Archived { id: string; kind: string; kindName: string; label: string; detail: string | null }

/** Deleted and archived records, with a button to bring each one back. */
export function DeletedRecords({ apiFetch }: { apiFetch: (url: string, init?: RequestInit) => Promise<any> }) {
  const [data, setData] = useState<{ deleted: Deleted[]; archived: Archived[] } | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => setData(await apiFetch("/api/v1/deleted")), [apiFetch]);
  useEffect(() => {
    load().catch((e) => setFeedback({ type: "error", text: e.message }));
  }, [load]);

  async function restore(id: string, label: string, archive?: string) {
    setBusy(id);
    setFeedback(null);
    try {
      await apiFetch("/api/v1/deleted", { method: "POST", body: JSON.stringify({ id, archive }) });
      await load();
      setFeedback({ type: "success", text: `${label} is back.` });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "It could not be restored" });
    } finally {
      setBusy(null);
    }
  }

  const matches = (...text: (string | null)[]) => text.some((t) => t?.toLowerCase().includes(search.trim().toLowerCase()));
  const deleted = data?.deleted.filter((d) => matches(d.label, d.kindName, d.deletedByName)) ?? [];
  const archived = data?.archived.filter((a) => matches(a.label, a.kindName, a.detail)) ?? [];
  const row = (key: string, title: string, detail: string, onRestore: () => void) => (
    <div key={key} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
      <div className="min-w-0">
        <p className="break-words font-semibold text-slate-900">{title}</p>
        <p className="mt-0.5 text-slate-500">{detail}</p>
      </div>
      <Button size="sm" variant="secondary" disabled={busy !== null} aria-label={`Restore ${title}`} onClick={onRestore}>
        <RotateCcw className="h-3.5 w-3.5" /> {busy === key ? "Restoring" : "Restore"}
      </Button>
    </div>
  );

  return (
    <div className="space-y-4">
      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />
      {data && (
        <>
          <Input className="max-w-sm" placeholder="Search by number, name or person" aria-label="Search deleted records" value={search} onChange={(e) => setSearch(e.target.value)} />
          <section className="space-y-2">
            <h2 className="text-sm font-bold text-slate-900">Deleted</h2>
            {deleted.length === 0 ? <EmptyState title={search ? "Nothing found" : "Nothing was deleted"} /> : (
              <Card className="divide-y divide-stone-200/80 dark:divide-zinc-800">
                {deleted.map((d) => row(d.id, d.label, `Deleted by ${d.deletedByName} on ${formatDate(d.deletedAt)}${d.extraRows ? `, with ${d.extraRows} linked ${d.extraRows === 1 ? "entry" : "entries"}` : ""}`, () => restore(d.id, d.label)))}
              </Card>
            )}
          </section>
          {archived.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-bold text-slate-900">Archived</h2>
              <Card className="divide-y divide-stone-200/80 dark:divide-zinc-800">
                {archived.map((a) => row(a.id, a.label, [a.kindName.replace(/^./, (c) => c.toUpperCase()), a.detail].filter(Boolean).join(" · "), () => restore(a.id, a.label, a.kind)))}
              </Card>
            </section>
          )}
        </>
      )}
    </div>
  );
}
