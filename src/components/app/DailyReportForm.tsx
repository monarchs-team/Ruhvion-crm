"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { Camera, Mic, Paperclip, Square } from "lucide-react";
import { cn } from "@/lib/utils";
import { addDays } from "@/lib/schedule";
import { REPORT_EDIT_DAYS, workedHours, type SiteFile } from "@/lib/siteWork";
import { SiteFiles, type Send, type SiteProject } from "@/components/app/SiteWork";
import { Button, Field, Input, ModalCloseContext, Select, Textarea } from "@/components/ui/primitives";
import { usePermissions } from "@/components/app/PermissionsContext";

interface Entry { employeeId: string; name: string; designation: string; status: string; timeIn: string; timeOut: string }
interface Draft { workDone: string; problems: string; progress: Record<string, number>; people: Entry[]; files: SiteFile[] }

const PHOTO_SIZE = 1600;
const DEFAULT_IN = "08:00";
const DEFAULT_OUT = "17:00";
const draftKey = (userId: string, projectId: string, date: string) => `ruhvion:daily-report:${userId}:${projectId}:${date}`;

function readDraft(key: string): Draft | null {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}

/** The report as it stands: what was typed on this phone, else what was sent, else everybody present all day. */
function openReport(userId: string, project: SiteProject, date: string, crew: { employeeId: string; name: string; designation: string }[]): Draft {
  const sent = project.reports.find((r) => r.date === date);
  const draft = readDraft(draftKey(userId, project.id, date));
  const base: Draft = draft ?? {
    workDone: sent?.workDone ?? "",
    problems: sent?.problems ?? "",
    progress: Object.fromEntries((sent?.activities ?? []).map((a) => [a.code, a.progressPct])),
    people: (sent?.people ?? []).map((x) => ({ employeeId: x.employeeId, name: x.name, designation: x.designation, status: x.status, timeIn: x.timeIn || DEFAULT_IN, timeOut: x.timeOut || DEFAULT_OUT })),
    files: sent?.files ?? [],
  };
  return {
    ...base,
    // HR may have changed who is on the project since.
    people: crew.map((c) => base.people.find((x) => x.employeeId === c.employeeId) ?? { employeeId: c.employeeId, name: c.name, designation: c.designation, status: sent ? "ABSENT" : "PRESENT", timeIn: DEFAULT_IN, timeOut: DEFAULT_OUT }),
  };
}

/** Phone photos are several megabytes each, so they are made smaller before they go over a site's connection. */
async function smallerPhoto(file: File): Promise<File> {
  try {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, PHOTO_SIZE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

async function upload(file: File, kind: SiteFile["kind"]): Promise<SiteFile> {
  const body = new FormData();
  body.append("file", kind === "photo" ? await smallerPhoto(file) : file);
  const res = await fetch("/api/v1/files", { method: "POST", body });
  const json = await res.json().catch(() => ({}));
  // Vercel refuses anything above 4.5 MB before the CRM sees it.
  if (res.status === 413) throw new Error(`${file.name}: too large for the online CRM, which takes about 4 MB. Send a shorter video or a smaller file.`);
  if (!res.ok) throw new Error(`${file.name}: ${json.error || "could not be uploaded"}`);
  return { name: file.name, url: json.url, kind };
}

const kindOf = (file: File): SiteFile["kind"] => (file.type.startsWith("image/") && !file.type.includes("dwg") ? "photo" : file.type.startsWith("video/") ? "video" : "document");

/** Uploads one file after the other, so a slow connection keeps what has arrived. */
export async function uploadSiteFiles(files: File[], on: { kind?: SiteFile["kind"]; onCount: (change: number) => void; onFile: (file: SiteFile) => void; onError: (text: string) => void }) {
  on.onCount(files.length);
  for (const file of files) {
    try {
      on.onFile(await upload(file, on.kind ?? kindOf(file)));
    } catch (e) {
      on.onError(e instanceof Error ? e.message : "A file could not be uploaded");
    } finally {
      on.onCount(-1);
    }
  }
}

export function DailyReportForm({ project, firstDate, today, crewOn, send }: { project: SiteProject; firstDate: string; today: string; crewOn: (date: string) => { employeeId: string; name: string; designation: string }[]; send: Send }) {
  const { userId } = usePermissions();
  const closeModal = useContext(ModalCloseContext);
  const [date, setDate] = useState(firstDate);
  const [draft, setDraft] = useState<Draft>(() => openReport(userId, project, firstDate, crewOn(firstDate)));
  const [touched, setTouched] = useState(() => Boolean(readDraft(draftKey(userId, project.id, firstDate))));
  const [clearing, setClearing] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const change = (patch: Partial<Draft> | ((d: Draft) => Partial<Draft>)) => {
    setTouched(true);
    setDraft((d) => ({ ...d, ...(typeof patch === "function" ? patch(d) : patch) }));
  };

  // A lost connection or a closed page doesn't lose what was typed.
  useEffect(() => {
    if (!touched) return;
    try {
      localStorage.setItem(draftKey(userId, project.id, date), JSON.stringify(draft));
    } catch {
      // Without storage the form still works.
    }
  }, [draft, touched, date, project.id, userId]);

  const openDate = (next: string) => {
    if (!next) return;
    setTouched(Boolean(readDraft(draftKey(userId, project.id, next))));
    setDate(next);
    setDraft(openReport(userId, project, next, crewOn(next)));
  };

  const clear = () => {
    localStorage.removeItem(draftKey(userId, project.id, date));
    setTouched(false);
    setClearing(false);
    setDraft(openReport(userId, project, date, crewOn(date)));
  };

  const add = async (files: File[], kind?: SiteFile["kind"]) => {
    setError("");
    await uploadSiteFiles(files, { kind, onCount: (n) => setUploading((x) => x + n), onFile: (stored) => change((d) => ({ files: [...d.files, stored] })), onError: setError });
  };

  const setPerson = (employeeId: string, patch: Partial<Entry>) => change((d) => ({ people: d.people.map((x) => (x.employeeId === employeeId ? { ...x, ...patch } : x)) }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setError("");
    try {
      await send(
        {
          action: "save_report",
          projectId: project.id,
          date,
          workDone: draft.workDone,
          problems: draft.problems,
          activities: Object.entries(draft.progress).map(([code, progressPct]) => ({ code, progressPct })),
          people: draft.people.map(({ employeeId, status, timeIn, timeOut }) => ({ employeeId, status, timeIn, timeOut })),
          files: draft.files,
        },
        "The daily report was sent to the Branch Admin, HR and the Accountant.",
      );
      localStorage.removeItem(draftKey(userId, project.id, date));
    } catch (err) {
      setError(err instanceof Error ? `${err.message}. Your report is still here.` : "Not sent. Your report is still here.");
      setSending(false);
    }
  }

  const running = project.activities.filter((a) => !a.finishedOn && (a.startDate <= date || a.code in draft.progress));
  return (
    <form className="space-y-6" onSubmit={submit}>
      <Field label="Day"><Input type="date" required max={today} min={project.can.correct ? undefined : addDays(today, -REPORT_EDIT_DAYS)} value={date} onChange={(e) => openDate(e.target.value)} /></Field>

      <Field label="What was done today?" required><Textarea required minLength={3} rows={4} value={draft.workDone} onChange={(e) => change({ workDone: e.target.value })} /></Field>

      {running.length > 0 && (
        <fieldset className="space-y-4">
          <legend className="text-sm font-bold text-slate-900 dark:text-stone-100">Progress</legend>
          {running.map((a) => {
            const value = draft.progress[a.code] ?? a.progressPct;
            return (
              <label key={a.code} className="block">
                <span className="flex justify-between gap-3 text-sm"><span className="text-slate-800 dark:text-stone-200">{a.name}</span><span className="font-bold tabular-nums">{value}%</span></span>
                <input type="range" min={0} max={100} step={5} value={value} className="mt-1 h-8 w-full accent-brand-600" onChange={(e) => change((d) => ({ progress: { ...d.progress, [a.code]: Number(e.target.value) } }))} />
              </label>
            );
          })}
          <p className="text-xs text-stone-500 dark:text-zinc-400">100% does not close an activity. Mark it finished under Activities.</p>
        </fieldset>
      )}

      <fieldset>
        <legend className="text-sm font-bold text-slate-900 dark:text-stone-100">People</legend>
        {draft.people.length === 0 && <p className="mt-1 text-sm text-stone-600 dark:text-zinc-400">HR has confirmed nobody for this day.</p>}
        <ul className="divide-y divide-stone-200/80 dark:divide-zinc-800">
          {draft.people.map((x) => {
            const works = x.status === "PRESENT" || x.status === "HALF_DAY";
            const time = workedHours(x.timeIn, x.timeOut);
            return (
              <li key={x.employeeId} className="space-y-2 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-stone-100">{x.name}</p>
                    <p className="text-xs text-stone-500 dark:text-zinc-400">{x.designation}</p>
                  </div>
                  <Select aria-label={`Attendance of ${x.name}`} className="w-32 shrink-0" value={x.status} onChange={(e) => setPerson(x.employeeId, { status: e.target.value })}>
                    <option value="PRESENT">Present</option>
                    <option value="HALF_DAY">Half day</option>
                    <option value="ABSENT">Absent</option>
                    <option value="LEAVE">On leave</option>
                  </Select>
                </div>
                {works && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <Input type="time" required aria-label={`Arrival of ${x.name}`} className="w-32" value={x.timeIn} onChange={(e) => setPerson(x.employeeId, { timeIn: e.target.value })} />
                    <span>to</span>
                    <Input type="time" required aria-label={`Departure of ${x.name}`} className="w-32" value={x.timeOut} onChange={(e) => setPerson(x.employeeId, { timeOut: e.target.value })} />
                    <span className="text-xs text-stone-500 dark:text-zinc-400">{time ? `${time.hours} h${time.overtime ? ` + ${time.overtime} h overtime` : ""}` : "Check the times"}</span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </fieldset>

      <Field label="Problems or delays (optional)"><Textarea rows={2} value={draft.problems} onChange={(e) => change({ problems: e.target.value })} /></Field>

      <div className="space-y-3">
        <p className="text-sm font-bold text-slate-900 dark:text-stone-100">Photos, video and voice</p>
        <div className="flex flex-wrap gap-2">
          <FileButton icon={Camera} label="Take a photo" accept="image/jpeg,image/png" capture onFiles={(files) => add(files, "photo")} />
          <FileButton icon={Paperclip} label="Add files" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,.pdf,.docx,.xlsx,.dwg" multiple onFiles={(files) => add(files)} />
          <VoiceButton onRecorded={(file) => add([file], "voice")} onError={setError} />
        </div>
        {uploading > 0 && <p className="text-sm text-stone-600 dark:text-zinc-400" role="status">Uploading {uploading} {uploading === 1 ? "file" : "files"}...</p>}
        <SiteFiles files={draft.files} onRemove={(url) => change((d) => ({ files: d.files.filter((f) => f.url !== url) }))} />
      </div>

      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200/70 pt-3 text-[11px] text-stone-500 dark:border-zinc-800 dark:text-zinc-400">
        <span role="status">{clearing ? "Clear everything you typed here?" : touched ? "Draft saved on this device" : "Saves as a draft by itself while you type"}</span>
        <span className="flex gap-1.5">
          <Button type="button" size="sm" variant="ghost" onClick={() => setClearing(!clearing)}>{clearing ? "Keep" : "Clear"}</Button>
          {clearing
            ? <Button type="button" size="sm" variant="danger" onClick={clear}>Yes, clear</Button>
            : <Button type="button" size="sm" variant="secondary" disabled={uploading > 0} onClick={() => { setTouched(true); setTimeout(() => closeModal?.(), 50); }}>Save as draft</Button>}
        </span>
      </div>
      <Button type="submit" className="w-full" disabled={sending || uploading > 0}>{sending ? "Sending..." : "Send report"}</Button>
    </form>
  );
}

const buttonClass = "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-stone-300 px-4 text-sm font-semibold text-slate-900 hover:bg-stone-100 focus-within:ring-2 focus-within:ring-brand-500 dark:border-zinc-700 dark:text-stone-100 dark:hover:bg-zinc-800";

export function FileButton({ icon: Icon, label, accept, capture, multiple, onFiles }: { icon: typeof Camera; label: string; accept: string; capture?: boolean; multiple?: boolean; onFiles: (files: File[]) => void }) {
  return (
    <label className={buttonClass}>
      <Icon className="h-4 w-4" /> {label}
      <input
        type="file"
        className="sr-only"
        accept={accept}
        multiple={multiple}
        {...(capture ? { capture: "environment" as const } : {})}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </label>
  );
}

function VoiceButton({ onRecorded, onError }: { onRecorded: (file: File) => void; onError: (message: string) => void }) {
  const recorder = useRef<MediaRecorder | null>(null);
  const [recording, setRecording] = useState(false);
  useEffect(() => () => recorder.current?.stream.getTracks().forEach((t) => t.stop()), []);

  async function toggle() {
    if (recording) return recorder.current?.stop();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const active = new MediaRecorder(stream);
      active.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      active.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        // iPhones record MP4 audio, other phones WebM.
        const type = active.mimeType.split(";")[0] || "audio/webm";
        const file = new File(chunks, type.includes("mp4") ? "voice-note.m4a" : type.includes("ogg") ? "voice-note.ogg" : "voice-note.webm", { type });
        if (file.size) onRecorded(file);
      };
      active.start();
      recorder.current = active;
      setRecording(true);
    } catch {
      onError("The microphone can't be used. Allow it in the browser, or write the note.");
    }
  }

  return (
    <button type="button" className={cn(buttonClass, recording && "border-rose-500 text-rose-700 dark:text-rose-300")} onClick={toggle}>
      {recording ? <><Square className="h-4 w-4" /> Stop recording</> : <><Mic className="h-4 w-4" /> Voice note</>}
    </button>
  );
}
