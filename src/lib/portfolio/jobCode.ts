import { isOverallQuote } from "../clientPo";

/*
 * The number of a job, such as L10-E45-SI5-B1-ES1-Q1-PO26/1. It grows with every step. Lead, enquiry and site inspection
 * have numbers of their own. BOR, estimation, quotation and PO count from 1 inside the job and go up when they are revised.
 * It is worked out from the job's recorded steps, so it needs no field of its own.
 */

export interface CodeStep {
  index: number;
  stage: string;
  entityId: string;
  entityRef: string | null;
  status: string;
  version: number | null;
  subject: string | null;
  poDate: string | null;
  recordedAt: Date;
}

export interface Revision {
  /** The part of the job's number that this made, such as Q2. */
  code: string;
  stage: string;
  index: number;
}

export interface JobNumber {
  code: string;
  revisions: Revision[];
}

const LIVE_PO = ["RECEIVED", "TO_VERIFY"];
const DECIDED = ["APPROVED", "MANAGER_APPROVED", "SUBMITTED", "SENT", "CONFIRMED", "FINALIZED"];

export const INSPECTION_REF = /^SI-(\d+)$/;

/** LEAD-0010 becomes 10 and INQ-26-0818 becomes 818. */
const lastNumber = (ref: string | null) => {
  const digits = ref?.match(/(\d+)\D*$/)?.[1];
  return digits ? Number(digits) : null;
};

/** Counts the versions of one kind of document in a job. Documents that were made together are one version. */
function countVersions(steps: CodeStep[]): { no: number; index: number }[] {
  const last = new Map<string, { status: string; version: number }>();
  const made: { no: number; index: number }[] = [];
  let no = 0;
  let batch = 0;
  // A document that was sent back already counts as the next version, so the one that replaces it doesn't count again.
  let sentBack = false;
  const bump = (index: number, atLeast: number) => {
    no = Math.max(no + 1, atLeast);
    made.push({ no, index });
  };
  for (const s of steps) {
    if (s.status === "REMOVED") continue;
    const before = last.get(s.entityId);
    const version = s.version ?? before?.version ?? 1;
    if (!before) {
      if (s.recordedAt.getTime() !== batch && !sentBack) bump(s.index, version);
      else if (version > no) bump(s.index, version);
      batch = s.recordedAt.getTime();
      sentBack = false;
    } else if ((s.status === "REVISED" && before.status !== "REVISED") || version > before.version) {
      bump(s.index, 1);
      sentBack = true;
    } else if (DECIDED.includes(s.status)) {
      sentBack = false;
    }
    last.set(s.entityId, { status: s.status, version });
  }
  return made;
}

/** Each new PO in the job, with the year of its date. A PO that was only sent back for a correction stays the same one. */
function countPos(steps: CodeStep[]): { code: string; index: number }[] {
  const made: { code: string; index: number }[] = [];
  let replaced = true;
  for (const s of steps) {
    if (s.status === "REVISED") replaced = true;
    if (!LIVE_PO.includes(s.status) || !replaced) continue;
    replaced = false;
    const year = (s.poDate ?? s.recordedAt.toISOString()).slice(2, 4);
    made.push({ code: `PO${year}/${made.length + 1}`, index: s.index });
  }
  return made;
}

export function jobNumber(steps: CodeStep[]): JobNumber {
  const of = (stage: string) => steps.filter((s) => s.stage === stage);
  const latest = (list: CodeStep[]) => [...new Map(list.map((s) => [s.entityId, s])).values()];
  const isLive = (s: CodeStep) => s.status !== "REMOVED" && s.status !== "CANCELLED";
  const parts: string[] = [];
  const revisions: Revision[] = [];

  // Lead and enquiry stay in the number when they are deleted, so the job keeps its name.
  const lead = lastNumber(of("LEAD").at(-1)?.entityRef ?? null);
  const enquiry = lastNumber(of("ENQUIRY").at(-1)?.entityRef ?? null);
  if (lead !== null) parts.push(`L${lead}`);
  if (enquiry !== null) parts.push(`E${enquiry}`);
  const visit = latest(of("INSPECTION")).filter((s) => isLive(s) && INSPECTION_REF.test(s.entityRef ?? "")).at(-1);
  if (visit) parts.push(`SI${lastNumber(visit.entityRef)}`);

  const add = (stage: string, prefix: string, list: CodeStep[], live: boolean) => {
    const versions = countVersions(list);
    revisions.push(...versions.map((v) => ({ code: `${prefix}${v.no}`, stage, index: v.index })));
    if (live && versions.length) parts.push(`${prefix}${versions.at(-1)!.no}`);
  };
  add("BOR", "B", of("BOR"), latest(of("BOR")).some(isLive));
  add("ESTIMATION", "ES", of("ESTIMATION"), latest(of("ESTIMATION")).some(isLive));

  // Suppliers' copies of an overall quotation don't count. Older jobs have only quotations per supplier.
  const all = of("QUOTATION");
  const overall = new Set(all.filter(isOverallQuote).map((s) => s.entityId));
  const isClients = (s: CodeStep) => overall.size === 0 || overall.has(s.entityId);
  const quotes = all.filter(isClients);
  const pos = of("PURCHASE_ORDER");
  // A quotation is revised by taking its PO step back, which is recorded on the PO.
  const quoteSteps = [...quotes, ...pos.filter((s) => s.status === "REVISED" && isClients(s)).map((s) => ({ ...s, version: null }))].sort((a, b) => a.index - b.index);
  if (parts.length) add("QUOTATION", "Q", quoteSteps, latest(quotes).some(isLive));
  // A quotation made without a lead or an enquiry starts the number with its own.
  else if (quotes.length) parts.push(`Q${lastNumber(quotes[0].entityRef) ?? 1}`);

  const orders = countPos(pos);
  revisions.push(...orders.map((o) => ({ ...o, stage: "PURCHASE_ORDER" })));
  if (orders.length && latest(pos).some((s) => LIVE_PO.includes(s.status))) parts.push(orders.at(-1)!.code);

  return { code: parts.join("-"), revisions: revisions.sort((a, b) => a.index - b.index) };
}

/**
 * Finds jobs by their number. The lead and enquiry parts name one job, so a number from before a revision still finds it.
 * Anything else counts as the beginning of a number. Null when the text is not a job number.
 */
export function matchJobNumber<T extends { code: string }>(query: string, jobs: T[]): T[] | null {
  const typed = query.trim().replace(/^#/, "").toUpperCase();
  if (!/^(L|E|SI|B|ES|Q|PO)\d+(-|\/|$)/.test(typed)) return null;
  const own = typed.split("-").filter((part) => /^[LE]\d+$/.test(part));
  const exact = own.length ? jobs.filter((j) => own.every((part) => j.code.split("-").includes(part))) : [];
  return exact.length ? exact : jobs.filter((j) => j.code.startsWith(typed) || j.code.split("-").includes(typed));
}
