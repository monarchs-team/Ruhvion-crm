/**
 * The scope of work of a job. It is typed once, in the lead, and every later step starts with it.
 * Each step can change it, and the change goes on to the steps after it. Earlier records keep their own text.
 */
const TITLE_LENGTH = 70;
const GREETING = /^(dear|hi|hello|good\s+(morning|afternoon|evening|day)|greetings|respected|to whom)\b/i;

/** The text, or "" when nothing useful is written yet. */
export function scopeText(text?: string | null): string {
  const value = String(text ?? "").trim();
  return /^TBD\b/i.test(value) ? "" : value;
}

/** A project title from the scope: its first line, cut at a word when it is long. */
export function shortTitle(scope?: string | null): string {
  const lines = scopeText(scope).split(/\r?\n/).map((l) => l.replace(/^\s*(?:\d+[.)]\s+|[-*•]\s*)/, "").replace(/\s+/g, " ").trim()).filter(Boolean);
  const first = lines.find((l) => !GREETING.test(l)) ?? lines[0] ?? "";
  const sentence = first.split(/[.;]\s/)[0].replace(/[.,;:\s]+$/, "");
  if (sentence.length <= TITLE_LENGTH) return sentence;
  const cut = sentence.slice(0, TITLE_LENGTH);
  return `${(cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut).replace(/[.,;:\s-]+$/, "")}…`;
}

/** A title that still comes from the old scope follows the new one. A title that somebody wrote stays. */
export function followTitle(title: string | null | undefined, oldScope: string | null | undefined, newScope: string | null | undefined): string {
  const current = String(title ?? "").trim();
  const isOwn = current && current !== shortTitle(oldScope) && current !== scopeText(oldScope);
  return isOwn ? current : shortTitle(newScope) || current;
}

type InspectionScope = { status?: string | null; findings?: string | null; clientConfirmedScope?: string | null };

/** What was agreed after the site inspection. A report that is changed after the confirmation is newer. */
export function inspectionScope(inspection?: InspectionScope | null): string {
  const { status, findings, clientConfirmedScope } = inspection ?? {};
  return status === "VERIFIED" ? latestScope(clientConfirmedScope, findings) : latestScope(findings, clientConfirmedScope);
}

/** The first text that is really filled in. Pass the latest step first. */
export function latestScope(...scopes: (string | null | undefined)[]): string {
  return scopes.map(scopeText).find(Boolean) ?? "";
}

// A BOR and an estimation keep their scope in their notes, in the same way as the estimation keeps its sheets there.
const SCOPE_TAG = /\n?<!--SCOPE:([\s\S]*?)-->/g;

export function readScope(notes?: string | null): string {
  const found = [...String(notes ?? "").matchAll(SCOPE_TAG)].pop();
  if (!found) return "";
  try {
    return scopeText(JSON.parse(found[1]));
  } catch {
    return "";
  }
}

export function withoutScope(notes?: string | null): string {
  return String(notes ?? "").replace(SCOPE_TAG, "").trim();
}

export function withScope(notes: string | null | undefined, scope: string | null | undefined): string | null {
  const text = scopeText(scope);
  const tag = text ? `<!--SCOPE:${JSON.stringify(text).replace(/>/g, "\\u003e")}-->` : "";
  return [withoutScope(notes), tag].filter(Boolean).join("\n") || null;
}

/** An estimation's title without the sheet number in front. Several sheets have no single title. */
export function estimationTitle(summary?: string | null): string {
  const text = String(summary ?? "").trim();
  return text.includes(" | ") ? "" : text.replace(/^EST-\d+(?::\s*|$)/, "").trim();
}

/** The scope in a quotation: the job's own, followed by the company's standard text if they wrote one. */
export function quotationScope(scope: string | null | undefined, standard: string | null | undefined, isOwnStandard: boolean): string {
  const text = scopeText(scope);
  const added = String(standard ?? "").trim();
  if (!text) return added;
  return isOwnStandard && added && !text.includes(added) ? `${text}\n\n${added}` : text;
}
