/*
 * Unfinished forms, kept in this browser under the person who typed them. A draft is never a record: it is not sent to
 * the server and nobody else sees it.
 */

export interface StoredDraft {
  /** What the form held when it was opened. */
  base: unknown;
  value: unknown;
  savedAt: number;
}

const PREFIX = "ruhvion:draft:";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Passwords, codes and bank details are never written to the browser. */
const SECRET = /password|passcode|secret|token|iban|swift|accountn(o|umber)|cardn(o|umber)|cvv/i;

/** The same value without secrets, at any depth. */
export function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !SECRET.test(key)).map(([key, v]) => [key, withoutSecrets(v)]));
}

/** True when something was typed that a draft leaves out. */
export function hasSecrets(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, v]) => (!Array.isArray(value) && SECRET.test(key) ? Boolean(v) : hasSecrets(v)));
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Puts what the person changed in the draft onto the form as it is now, so newer data in other fields stays. */
export function applyDraft(current: unknown, draft: Pick<StoredDraft, "base" | "value">): unknown {
  if (!isRecord(current) || !isRecord(draft.value)) return draft.value;
  const base = isRecord(draft.base) ? draft.base : {};
  const next: Record<string, unknown> = { ...current };
  for (const key of new Set([...Object.keys(draft.value), ...Object.keys(base)])) {
    if (!same(draft.value[key], base[key])) next[key] = draft.value[key];
  }
  return next;
}

export const draftKey = (owner: string, id: string) => `${PREFIX}${owner}:${id}`;

export function readDraft(key: string): StoredDraft | null {
  try {
    const draft = JSON.parse(localStorage.getItem(key) || "null");
    return draft && typeof draft.savedAt === "number" && Date.now() - draft.savedAt < MAX_AGE_MS ? draft : null;
  } catch {
    return null;
  }
}

/** False when the browser has no room for it. */
export function writeDraft(key: string, draft: StoredDraft): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function removeDraft(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {}
}

/** Drafts nobody came back to for 30 days. */
export function removeOldDrafts() {
  try {
    for (const key of Object.keys(localStorage).filter((k) => k.startsWith(PREFIX))) if (!readDraft(key)) localStorage.removeItem(key);
  } catch {}
}

/* Forms that were sent and wait for the server's answer. A saved form drops its draft, a refused one keeps it. */
const waiting = new Map<string, () => void>();
let running = 0;

export const draftSent = (key: string, onSaved: () => void) => void waiting.set(key, onSaved);
export const draftNotSent = (key: string) => void waiting.delete(key);
export const isDraftSent = (key: string) => waiting.has(key);
export const isSaving = () => running > 0;

/** Wraps a request that saves something, so the forms behind it know how it ended. */
export async function trackSave<T>(save: () => Promise<T>): Promise<T> {
  running += 1;
  try {
    const result = await save();
    const saved = [...waiting.values()];
    waiting.clear();
    saved.forEach((done) => done());
    return result;
  } catch (err) {
    waiting.clear();
    throw err;
  } finally {
    running -= 1;
  }
}
