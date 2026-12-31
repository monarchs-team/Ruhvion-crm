"use client";

import { useEffect, useRef, useState } from "react";
import { Languages, Mic, Square } from "lucide-react";
import { addSpeech, isPhone, microphoneProblem, readTranslation, speechProblem, translateUrl, voiceLanguageName, VOICE_LANGUAGES } from "@/lib/voice";
import type { SiteFile } from "@/lib/siteWork";
import { uploadSiteFiles } from "@/components/app/DailyReportForm";
import { Button, Field, Select, Textarea } from "@/components/ui/primitives";

async function translateHere(text: string, from: string): Promise<string> {
  const res = await fetch(translateUrl(text, from), { signal: AbortSignal.timeout(8000) });
  const result = res.ok ? readTranslation(await res.json()) : "";
  if (!result) throw new Error("No translation");
  return result;
}

type Change = (change: (before: string) => string) => void;

const LAST_LANGUAGE = "ruhvion:voice-language";

/**
 * Speaking instead of typing: the words appear while the person speaks and are then put into English. On a computer the
 * sound is kept as well. The browser itself turns speech into text, so no paid service or key is needed.
 */
export function VoicePanel({ language, onLanguage, original, onOriginal, english, onEnglish, onSound, englishLabel, required, rows = 3, apiFetch }: {
  language: string;
  onLanguage: (code: string) => void;
  /** The words as they were spoken, in any language. */
  original: string;
  onOriginal: Change;
  english: string;
  onEnglish: Change;
  onSound: (file: SiteFile) => void;
  englishLabel: string;
  required?: boolean;
  rows?: number;
  apiFetch: (url: string, init?: RequestInit) => Promise<any>;
}) {
  const [listening, setListening] = useState(false);
  const [hearing, setHearing] = useState("");
  const [translating, setTranslating] = useState(false);
  const [saving, setSaving] = useState(0);
  const [problem, setProblem] = useState("");
  const active = useRef(false);
  const speech = useRef<any>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const spoken = useRef("");
  /** The last English text made here, so translating again replaces it and nothing that was typed. */
  const made = useRef("");

  // Most people always speak the same language, so the last one is chosen again.
  useEffect(() => {
    const last = localStorage.getItem(LAST_LANGUAGE);
    if (last && last !== language && language === "en" && !original && VOICE_LANGUAGES.some((l) => l.code === last)) onLanguage(last);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the form opens
  }, []);

  useEffect(() => () => {
    active.current = false;
    speech.current?.abort();
    recorder.current?.stream.getTracks().forEach((t) => t.stop());
    recorder.current = null;
  }, []);

  async function translate(text: string, again: boolean) {
    if (!text.trim()) return;
    setTranslating(true);
    try {
      const res = await apiFetch("/api/v1/translate", { method: "POST", body: JSON.stringify({ text, sourceLang: language }) });
      // The translation service often refuses an online server that many share, but not the person's own browser.
      const result = res.offlineFallback ? await translateHere(text, language) : String(res.translatedText || "");
      const last = made.current.trim();
      onEnglish((before) => (again && last && before.trim() === last ? result : addSpeech(before, result)));
      made.current = again ? result : addSpeech(made.current, result);
    } catch {
      setProblem("The translation can't be reached now. Your words are kept. Try Translate again, or write the English text yourself.");
    } finally {
      setTranslating(false);
    }
  }

  /** Everything that was said since the start, once the browser has written the last words. */
  function finish() {
    const text = spoken.current;
    spoken.current = "";
    setHearing("");
    if (text && language !== "en") void translate(text, false);
  }

  function stop() {
    active.current = false;
    setListening(false);
    if (speech.current) speech.current.stop();
    if (recorder.current?.state === "recording") recorder.current.stop();
  }

  function listen(Recognition: any) {
    const engine = new Recognition();
    speech.current = engine;
    engine.lang = VOICE_LANGUAGES.find((l) => l.code === language)?.speechLocale ?? "en-US";
    engine.continuous = !isPhone(navigator.userAgent);
    engine.interimResults = true;
    let failed = false;
    engine.onresult = (event: any) => {
      let now = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const words = event.results[i][0]?.transcript || "";
        if (!event.results[i].isFinal) now += words;
        else {
          spoken.current = addSpeech(spoken.current, words);
          onOriginal((before) => addSpeech(before, words));
          if (language === "en") {
            made.current = addSpeech(made.current, words);
            onEnglish((before) => addSpeech(before, words));
          }
        }
      }
      setHearing(now);
    };
    engine.onerror = (event: any) => {
      const text = speechProblem(event.error);
      if (!text) return;
      failed = true;
      setProblem(recorder.current?.state === "recording" ? `${text} The sound is still being recorded.` : text);
    };
    engine.onend = () => {
      // Browsers stop listening after a pause. The person has not pressed Stop, so it goes on.
      if (active.current && !failed) {
        try {
          return engine.start();
        } catch {
          // Ends below.
        }
      }
      speech.current = null;
      if (recorder.current?.state !== "recording") {
        active.current = false;
        setListening(false);
      }
      finish();
    };
    engine.start();
  }

  async function start() {
    setProblem("");
    const Recognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!window.isSecureContext || !navigator.mediaDevices) return setProblem("The microphone works only on a secure address: https, or localhost on this PC.");
    active.current = true;
    setListening(true);
    if (!Recognition || !isPhone(navigator.userAgent)) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const parts: Blob[] = [];
        const tape = new MediaRecorder(stream);
        tape.ondataavailable = (e) => e.data.size > 0 && parts.push(e.data);
        tape.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          if (recorder.current !== tape) return;
          recorder.current = null;
          const type = tape.mimeType.split(";")[0] || "audio/webm";
          const file = new File(parts, type.includes("mp4") ? "voice-note.m4a" : type.includes("ogg") ? "voice-note.ogg" : "voice-note.webm", { type });
          if (file.size) void uploadSiteFiles([file], { kind: "voice", onCount: (n) => setSaving((x) => x + n), onFile: onSound, onError: setProblem });
        };
        tape.start();
        recorder.current = tape;
      } catch (e) {
        active.current = false;
        setListening(false);
        return setProblem(microphoneProblem(e instanceof Error ? e.name : ""));
      }
    }
    if (Recognition) listen(Recognition);
    else setProblem("The sound is being recorded, but this browser can't turn speech into text. Google Chrome and Microsoft Edge can.");
  }

  return (
    <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 dark:border-emerald-900 dark:bg-emerald-950/20">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-40 flex-1">
          <Field label="Language you speak">
            <Select value={language} disabled={listening} onChange={(e) => { localStorage.setItem(LAST_LANGUAGE, e.target.value); onLanguage(e.target.value); }}>
              {VOICE_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
            </Select>
          </Field>
        </div>
        <Button type="button" variant={listening ? "danger" : "secondary"} onClick={() => (listening ? stop() : start())}>
          {listening ? <><Square className="h-3.5 w-3.5" /> Stop</> : <><Mic className="h-3.5 w-3.5" /> Speak</>}
        </Button>
      </div>
      <p role="status" className="min-h-4 text-xs text-slate-600 dark:text-stone-300">
        {listening ? hearing || "Listening. Speak now, and press Stop when you are done." : translating ? "Translating into English..." : saving > 0 ? "Saving the sound..." : ""}
      </p>
      {problem && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{problem}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`Transcript, as spoken in ${voiceLanguageName(language)}`}>
          <Textarea rows={rows} value={original} onChange={(e) => onOriginal(() => e.target.value)} placeholder="Your words appear here when you speak. You can also type." />
        </Field>
        <Field label={englishLabel} required={required}>
          <Textarea required={required} rows={rows} value={english} onChange={(e) => onEnglish(() => e.target.value)} placeholder="The English text appears here. You can change it." />
        </Field>
      </div>
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="secondary" disabled={translating || listening || !original.trim()} onClick={() => translate(original, true)}>
          <Languages className="h-3.5 w-3.5" /> {translating ? "Translating..." : language === "en" ? "Copy the transcript" : "Translate into English"}
        </Button>
      </div>
    </div>
  );
}

/** What was said at a site inspection: the words as they were spoken, and the English text. */
export function SpokenNotes({ report }: { report: { voiceNoteLang?: string | null; voiceTranscriptNative?: string | null; voiceTranscriptEn?: string | null; voiceNotesTranscript?: string | null } }) {
  const english = report.voiceTranscriptEn || report.voiceNotesTranscript;
  const spoken = report.voiceTranscriptNative !== english && report.voiceTranscriptNative;
  if (!english && !spoken) return null;
  return (
    <dl className="grid gap-3 border-t border-slate-100 pt-2 text-xs sm:grid-cols-2 dark:border-zinc-800">
      {spoken && <div><dt className="text-slate-500">Transcript, as spoken in {voiceLanguageName(report.voiceNoteLang)}</dt><dd className="mt-0.5 whitespace-pre-wrap text-slate-700">{spoken}</dd></div>}
      {english && <div><dt className="text-slate-500">Spoken notes, in English</dt><dd className="mt-0.5 whitespace-pre-wrap text-slate-700">{english}</dd></div>}
    </dl>
  );
}
