/*
 * status of a BOR: DRAFT (made by the CRM from the site report, not filled in yet), REVISED (reopened), READY (filled in
 * and saved, waits to be verified) or FINALIZED (verified, so it is in Pre-Estimation).
 */

type BorState = { status: string; lines?: { description?: string | null; notes?: string | null }[] | null };

/** What can be done with a BOR next. A BOR that was filled in before READY existed is known by its item details. */
export function borStep(bor: BorState): "FILL" | "VERIFY" | "REVISE" {
  if (bor.status === "FINALIZED") return "REVISE";
  if (bor.status === "READY") return "VERIFY";
  return bor.status === "DRAFT" && (bor.lines || []).some((l) => l.description || l.notes) ? "VERIFY" : "FILL";
}

export const emptyBorLine = () => ({ itemName: "", description: "", unit: "", qty: "", unitPrice: 0, notes: "" });

/**
 * A saved item as the form shows it. The CRM makes the first item of a new BOR from the site report with unit NOS and
 * quantity 1. Nobody chose those, so they start empty.
 */
export function borFormLine<T extends { description?: string | null; notes?: string | null; unit?: string | null; qty?: unknown }>(status: string, line: T) {
  if (status === "DRAFT" && !line.description && !line.notes && line.unit === "NOS" && Number(line.qty) === 1) return { ...line, description: "", unit: "", qty: "" };
  return { ...line, description: line.description || "PURCHASE", qty: Number(line.qty ?? 1) };
}

/** Duration is kept as text, such as "5 DAYS". While one half is still missing, the other is kept alone. */
export function durationOf(notes: string | null | undefined): { value: string; unit: string } {
  const parts = String(notes || "").trim().split(/\s+/).filter(Boolean);
  return {
    value: parts.find((p) => !Number.isNaN(Number(p))) ?? "",
    unit: parts.map((p) => p.toUpperCase()).find((p) => ["HRS", "DAYS", "MONS"].includes(p)) ?? "",
  };
}

export const writeDuration = (value: string, unit: string) => [value, unit].filter(Boolean).join(" ");

/** The first thing an item still needs. Left out is allowed for other callers, empty is not. */
export function borLineMissing(line: { description?: unknown; unit?: unknown; qty?: unknown }): string | null {
  if (line.description === "") return "a category";
  if (line.unit === "") return "a unit";
  if (line.qty === "" || line.qty === null) return "a quantity";
  return null;
}
