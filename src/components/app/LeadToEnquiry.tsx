"use client";

import { useState } from "react";
import { Eye, X } from "lucide-react";
import { Button, Field, Input, Modal } from "@/components/ui/primitives";
import { FormDraft } from "@/components/app/FormDraft";
import type { LeadFile } from "@/lib/leadFiles";
import { leadFiles } from "@/lib/leadFiles";

/** The last step of a lead: it becomes an enquiry with the client's files or without them. */
export function LeadToEnquiry({ lead, onClose, onUpload, onPreview, onMove }: {
  lead: { id: string; leadNo: string; attachmentDocs?: string | null; attachmentNames?: string | null };
  onClose: () => void;
  onUpload: (files: FileList) => Promise<LeadFile[]>;
  onPreview: (file: LeadFile) => void;
  /** Resolves to true once the enquiry exists. */
  onMove: (withFiles: boolean, added: LeadFile[]) => Promise<boolean>;
}) {
  const [added, setAdded] = useState<LeadFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState("");
  const already = leadFiles(lead);
  const total = already.length + added.length;

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    const count = list.length;
    setError("");
    setUploading(true);
    try {
      const stored = await onUpload(list);
      setAdded((now) => [...now, ...stored]);
      if (stored.length < count) setError("Some files could not be uploaded. Try them again, or go on without them.");
    } finally {
      setUploading(false);
    }
  }

  async function move(withFiles: boolean) {
    setError("");
    setMoving(true);
    const done = await onMove(withFiles, withFiles ? added : []);
    setMoving(false);
    if (!done) setError("The lead could not be moved. The message is at the top of the page.");
  }

  return (
    <Modal open onClose={onClose} title={`Confirm ${lead.leadNo} as an enquiry`} maxWidth="max-w-lg">
      <div className="space-y-4 text-sm">
        <Field label="Client's files: drawings, photos, documents">
          <Input type="file" multiple disabled={uploading || moving} accept=".pdf,.dwg,.doc,.docx,.xls,.xlsx,.csv,.jpg,.jpeg,.png" onChange={(e) => { const input = e.target; upload(input.files).finally(() => { input.value = ""; }); }} />
        </Field>
        {uploading && <p role="status" className="text-stone-600 dark:text-zinc-400">Uploading...</p>}
        {total > 0 ? (
          <ul className="space-y-1.5">
            {already.map((f, i) => <FileRow key={`lead-${i}`} file={f} note="from the lead" onPreview={onPreview} />)}
            {added.map((f, i) => <FileRow key={f.url} file={f} onPreview={onPreview} onRemove={() => setAdded((now) => now.filter((_, x) => x !== i))} />)}
          </ul>
        ) : !uploading && <p className="text-stone-600 dark:text-zinc-400">This lead has no files. Add them here, or go on without.</p>}
        {error && <p role="alert" className="text-rose-700 dark:text-rose-300">{error}</p>}
        <FormDraft id={`lead-enquiry-${lead.id}`} value={added} onChange={setAdded} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" disabled={uploading || moving} onClick={() => move(false)}>Without attachment</Button>
          <Button type="button" data-draft-send disabled={uploading || moving || total === 0} onClick={() => move(true)}>{moving ? "Saving" : total > 1 ? `With ${total} attachments` : "With attachment"}</Button>
        </div>
      </div>
    </Modal>
  );
}

function FileRow({ file, note, onPreview, onRemove }: { file: LeadFile; note?: string; onPreview: (file: LeadFile) => void; onRemove?: () => void }) {
  return (
    <li className="flex items-center gap-2 rounded-lg border border-stone-200 px-2.5 py-1.5 dark:border-zinc-700">
      <button type="button" onClick={() => onPreview(file)} className="inline-flex min-w-0 items-center gap-1.5 text-brand-700 hover:underline dark:text-brand-400"><Eye className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{file.name}</span></button>
      {note && <span className="text-xs text-stone-500 dark:text-zinc-400">{note}</span>}
      {onRemove && <button type="button" aria-label={`Remove ${file.name}`} onClick={onRemove} className="ml-auto rounded p-1 text-stone-500 hover:text-rose-600"><X className="h-3.5 w-3.5" /></button>}
    </li>
  );
}
