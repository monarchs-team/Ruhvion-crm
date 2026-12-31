"use client";

import { useState } from "react";
import { Camera, Paperclip } from "lucide-react";
import { SiteFiles } from "@/components/app/SiteWork";
import { FileButton, uploadSiteFiles } from "@/components/app/DailyReportForm";
import type { SiteFile } from "@/lib/siteWork";

/** Photos, videos and documents of a site visit. */
export function VisitFiles({ files, onChange }: { files: SiteFile[]; onChange: (change: (files: SiteFile[]) => SiteFile[]) => void }) {
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState("");
  const add = (chosen: File[], kind?: SiteFile["kind"]) => {
    setError("");
    return uploadSiteFiles(chosen, { kind, onCount: (n) => setUploading((x) => x + n), onFile: (file) => onChange((now) => [...now, file]), onError: setError });
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <FileButton icon={Camera} label="Take a photo" accept="image/jpeg,image/png" capture onFiles={(f) => add(f, "photo")} />
        <FileButton icon={Paperclip} label="Add photos, videos, files" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,.pdf,.docx,.xlsx,.dwg" multiple onFiles={(f) => add(f)} />
      </div>
      {uploading > 0 && <p className="text-sm text-stone-600 dark:text-zinc-400" role="status">Uploading {uploading} {uploading === 1 ? "file" : "files"}...</p>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <SiteFiles files={files} onRemove={(url) => onChange((now) => now.filter((f) => f.url !== url))} />
    </div>
  );
}
