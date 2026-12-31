import crypto from "crypto";
import type { CrmPanelId } from "@/lib/permissions";

export type StageId =
  | "LEAD"
  | "ENQUIRY"
  | "INSPECTION"
  | "REPORT"
  | "BOR"
  | "ESTIMATION"
  | "QUOTATION"
  | "PURCHASE_ORDER"
  | "WORK_ORDER"
  | "SITE_VISIT"
  | "PROJECT";

/** Every panel a deal passes through, in order. `panel` decides who may read the details of that step. */
export const STAGES: { id: StageId; label: string; panel: CrmPanelId | "projects" }[] = [
  { id: "LEAD", label: "Lead", panel: "leads" },
  { id: "ENQUIRY", label: "Enquiry", panel: "enquiries" },
  { id: "INSPECTION", label: "Site inspection", panel: "inspections" },
  { id: "REPORT", label: "Report", panel: "report_creation" },
  { id: "BOR", label: "BOR", panel: "bor" },
  { id: "ESTIMATION", label: "Estimation", panel: "estimations" },
  { id: "QUOTATION", label: "Quotation", panel: "quotations" },
  { id: "PURCHASE_ORDER", label: "Purchase order", panel: "purchase_orders" },
  { id: "WORK_ORDER", label: "Work order", panel: "projects" },
  { id: "SITE_VISIT", label: "Site visit", panel: "projects" },
  { id: "PROJECT", label: "Project", panel: "projects" },
];

export const GENESIS_PREV_HASH = "0".repeat(64);

export type SnapshotValue = string | number | boolean | null;
export type Snapshot = Record<string, SnapshotValue>;

export interface BlockContent {
  portfolioId: string;
  blockIndex: number;
  stage: string;
  event: string;
  entityType: string;
  entityId: string;
  entityRef: string | null;
  actorName: string;
  snapshot: Snapshot;
  recordedAt: Date;
  prevHash: string;
}

export interface StoredBlock extends BlockContent {
  contentHash: string;
  hash: string;
}

function sha256(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/** Key order is not kept by the database's JSON column, so keys are sorted before hashing. */
export function hashSnapshot(snapshot: Snapshot): string {
  return sha256(JSON.stringify(Object.keys(snapshot).sort().map((k) => [k, snapshot[k]])));
}

export function hashBlock(block: BlockContent): string {
  return sha256(
    JSON.stringify([
      "ruhvion-portfolio-v1",
      block.portfolioId,
      block.blockIndex,
      block.stage,
      block.event,
      block.entityType,
      block.entityId,
      block.entityRef,
      block.actorName,
      block.recordedAt.toISOString(),
      hashSnapshot(block.snapshot),
      block.prevHash,
    ]),
  );
}

/** The short form people read out and type: the first eight characters of the full hash. */
export function shortHash(hash: string): string {
  return `#${hash.slice(0, 4)}-${hash.slice(4, 8)}`.toUpperCase();
}

/** Turns "#7F3A-91C2" or a pasted full hash into a searchable prefix, or null when the text is not a hash. */
export function parseHashQuery(query: string): string | null {
  const cleaned = query.trim().replace(/^#/, "").replace(/[-\s]/g, "").toLowerCase();
  return /^[0-9a-f]{4,64}$/.test(cleaned) ? cleaned : null;
}

export interface ChainCheck {
  ok: boolean;
  /** Index of the first block that does not match, or null when the chain is intact. */
  brokenAt: number | null;
}

/** Recomputes every hash. Also catches removed blocks, by comparing with the head the portfolio remembers. */
export function verifyChain(blocks: StoredBlock[], head: { headHash: string; blockCount: number }): ChainCheck {
  let prev = GENESIS_PREV_HASH;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.blockIndex !== i || b.prevHash !== prev || b.contentHash !== hashSnapshot(b.snapshot) || b.hash !== hashBlock(b)) {
      return { ok: false, brokenAt: i };
    }
    prev = b.hash;
  }
  if (blocks.length !== head.blockCount || prev !== head.headHash) {
    return { ok: false, brokenAt: blocks.length };
  }
  return { ok: true, brokenAt: null };
}

export function humanize(value: string): string {
  const text = value.replace(/_/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Reading order for snapshot fields. The database's JSON column does not keep the order they were written in. */
const FIELD_ORDER = [
  "status", "name", "company", "client", "quotation", "workOrder", "poNumber", "clientPo", "poDate", "value", "contact", "mobile", "email", "location", "site",
  "siteAddress", "projectTitle", "subject", "projectEngineer", "siteEngineer", "technicalEngineer", "assignedTo", "inspector", "visitor", "scheduled",
  "visited", "readyToStart", "findings", "transcript", "spokenNotesInEnglish", "measurements", "siteConditions", "requirements", "revision", "version", "items", "purchase", "labour", "overhead",
  "other", "costTotal", "proposedQuote", "subtotal", "discount", "tax", "grandTotal", "total", "quotedValue", "budget", "progress", "starts", "ends", "due",
  "scope", "exclusions", "paymentTerm",
];

export function orderFields(snapshot: Snapshot): Snapshot {
  const rank = (key: string) => (FIELD_ORDER.includes(key) ? FIELD_ORDER.indexOf(key) : FIELD_ORDER.length);
  return Object.fromEntries(Object.entries(snapshot).sort(([a], [b]) => rank(a) - rank(b)));
}
