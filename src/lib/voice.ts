export const VOICE_LANGUAGES = [
  { code: "en", speechLocale: "en-US", label: "English" },
  { code: "ta", speechLocale: "ta-IN", label: "Tamil (தமிழ்)" },
  { code: "ml", speechLocale: "ml-IN", label: "Malayalam (മലയാളം)" },
  { code: "te", speechLocale: "te-IN", label: "Telugu (తెలుగు)" },
  { code: "hi", speechLocale: "hi-IN", label: "Hindi (हिन्दी)" },
  { code: "ar", speechLocale: "ar-AE", label: "Arabic (العربية)" },
  { code: "ur", speechLocale: "ur-PK", label: "Urdu (اردو)" },
];

/** Adds what was just said to what is already in the box. */
export const addSpeech = (before: string, said: string) => [before.trimEnd(), said.trim()].filter(Boolean).join(" ");

/** Why the browser could not turn speech into text. Empty when it only heard nothing or was stopped. */
export function speechProblem(code: string): string {
  if (code === "no-speech" || code === "aborted") return "";
  if (code === "not-allowed") return "The browser blocks the microphone. Click the lock beside the web address, allow the microphone, then try again.";
  if (code === "audio-capture") return "No microphone was found, or another program is using it.";
  if (code === "language-not-supported") return "This browser can't write this language. Choose another language, or type the text.";
  // Browsers built into other programs have the button, but not the service behind it.
  return "This browser can't turn speech into text. Open the CRM in Google Chrome or Microsoft Edge with internet, or type the text.";
}

/** Why the microphone did not open. */
export function microphoneProblem(name: string): string {
  if (name === "NotAllowedError" || name === "SecurityError") return speechProblem("not-allowed");
  if (name === "NotFoundError" || name === "NotReadableError") return speechProblem("audio-capture");
  return "The microphone can't be used in this browser. Type the text instead.";
}

/** On a phone only one part of the page can use the microphone, so there the sound is not recorded beside the text. */
export const isPhone = (userAgent: string) => /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);

export const translateUrl = (text: string, from: string) => `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(from)}&tl=en&dt=t&q=${encodeURIComponent(text)}`;

/** The English text in the answer of the translation service. Empty when there is none. */
export function readTranslation(answer: unknown): string {
  const parts = Array.isArray(answer) && Array.isArray(answer[0]) ? (answer[0] as unknown[][]) : [];
  return parts.map((c) => (typeof c?.[0] === "string" ? c[0] : "")).join("").trim();
}

/** The visit description with the words as they were spoken under it. English that is already in the description is not repeated. */
export function withTranscript(description: string, language: string, spoken: string): string {
  const words = spoken.trim();
  if (!words || (language === "en" && description.includes(words))) return description;
  return `${description.trimEnd()}\n\n[Transcript, ${VOICE_LANGUAGES.find((l) => l.code === language)?.label ?? "English"}]\n${words}`;
}

/** Takes a saved description apart again. The older form began with "Spoken in". */
export function splitTranscript(saved: string | null | undefined): { description: string; language: string; languageName: string; spoken: string } {
  const text = saved || "";
  const found = /\n\n(?:\[Transcript, ([^\]\n]+)\]\n|Spoken in ([^:\n]+): )([\s\S]+)$/.exec(text);
  if (!found) return { description: text, language: "en", languageName: "English", spoken: "" };
  const languageName = found[1] || found[2];
  return { description: text.slice(0, found.index), language: VOICE_LANGUAGES.find((l) => l.label === languageName)?.code ?? "en", languageName, spoken: found[3] };
}

export const voiceLanguageName = (code: string | null | undefined) => VOICE_LANGUAGES.find((l) => l.code === code)?.label ?? "English";
