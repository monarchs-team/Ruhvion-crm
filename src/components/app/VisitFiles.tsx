"use client";

import { useState } from "react";
import { Camera, FileText, Image as ImageIcon, Video } from "lucide-react";
import { SiteFiles } from "@/components/app/SiteWork";
import { FileButton, uploadSiteFiles } from "@/components/app/DailyReportForm";
import type { SiteFile } from "@/lib/siteWork";
import { formatDate } from "@/lib/utils";
import { splitTranscript } from "@/lib/voice";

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
        <FileButton icon={Video} label="Take a video" accept="video/mp4,video/quicktime" capture onFiles={(f) => add(f, "video")} />
        <FileButton icon={ImageIcon} label="Add photos and videos" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" multiple onFiles={(f) => add(f)} />
        <FileButton icon={FileText} label="Add documents" accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.dwg" multiple onFiles={(f) => add(f, "document")} />
      </div>
      {uploading > 0 && <p className="text-sm text-stone-600 dark:text-zinc-400" role="status">Uploading {uploading} {uploading === 1 ? "file" : "files"}...</p>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <SiteFiles files={files} onRemove={(url) => onChange((now) => now.filter((f) => f.url !== url))} />
    </div>
  );
}

/** What the engineer sent from the site. */
export function VisitReport({ visit }: { visit: any }) {
  const { description, languageName, spoken } = splitTranscript(visit.findings);
  const facts = [["Visited on", formatDate(visit.visitedAt)], ["Ready to start", visit.readyToStart ? "Yes" : "No, another visit is needed"], ["Scope of work", visit.scopeOfWorks], [spoken ? "Description, in English" : "Description", description], [`Transcript, as spoken in ${languageName}`, spoken], ["Measurements", visit.measurements], ["Site conditions", visit.siteConditions]];
  return (
    <div className="space-y-3 text-sm">
      <p className="text-stone-600 dark:text-zinc-400">{visit.visitNo}, sent by {visit.submittedBy || visit.visitorName}</p>
      <dl className="space-y-2">
        {facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt className="text-xs text-stone-500 dark:text-zinc-400">{label}</dt><dd className="whitespace-pre-wrap text-slate-900 dark:text-stone-100">{value}</dd></div>)}
      </dl>
      <SiteFiles files={visit.files || []} />
    </div>
  );
}
