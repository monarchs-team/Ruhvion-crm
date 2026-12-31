"use client";

import { useState } from "react";
import { Button, Field, Modal, Textarea } from "@/components/ui/primitives";
import { FormDraft } from "@/components/app/FormDraft";

/** Asks why, before a step that somebody else will want to understand later. */
export function ReasonDialog({ id, title, label, hint, confirmLabel, onClose, onConfirm }: {
  id: string; title: string; label: string; hint?: string; confirmLabel: string; onClose: () => void; onConfirm: (reason: string) => Promise<unknown>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={title} maxWidth="max-w-lg" zIndexClass="z-[70]">
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await onConfirm(reason.trim());
          setBusy(false);
        }}
      >
        <Field label={label} required><Textarea required minLength={3} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {hint && <p className="text-sm text-stone-600 dark:text-zinc-400">{hint}</p>}
        <FormDraft id={`reason-${id}`} value={reason} onChange={setReason} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || reason.trim().length < 3}>{busy ? "Saving" : confirmLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}
