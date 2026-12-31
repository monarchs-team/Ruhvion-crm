import { isDay, type Activity } from "./schedule";

/** How the project engineer gets one material. */
export const SUPPLY_LABELS = { STOCK: "In stock", BUY: "To buy", CLIENT: "From the client" } as const;
export type Supply = keyof typeof SUPPLY_LABELS;

export interface CheckedMaterial { name: string; qty: number; unit: string; supply: Supply | "" }

interface BorItem { category: string | null; itemName: string; unit: string; qty: number; duration: string | null }

export const isLabour = (item: { category: string | null }) => /labour|labor|manpower/i.test(item.category || "");

export const materialsOf = (items: BorItem[]): CheckedMaterial[] => items.filter((i) => !isLabour(i)).map((i) => ({ name: i.itemName, qty: i.qty, unit: i.unit, supply: "" }));

/** The first plan of the work: the lines of the work order, or one line for the whole job. */
export function firstPlan(workLines: string | null | undefined, name: string, start: string, due: string): Activity[] {
  const from = isDay(start) ? start : new Date().toISOString().slice(0, 10);
  const to = isDay(due) && due >= from ? due : from;
  let lines: { description?: string; completionDate?: string }[] = [];
  try {
    const read: unknown = JSON.parse(workLines || "[]");
    if (Array.isArray(read)) lines = read.filter((l) => typeof l?.description === "string" && l.description.trim().length > 1);
  } catch {
    // Lines written as plain text have no dates to take over.
  }
  const named = lines.length ? lines : [{ description: name }];
  return named.map((l, i) => {
    const finish = l.completionDate && isDay(l.completionDate) && l.completionDate >= from ? l.completionDate : to;
    return { code: `A-${String(i + 1).padStart(2, "0")}`, phase: "", name: (l.description || "").trim().slice(0, 300), startDate: from, finishDate: finish };
  });
}

/** What the engineer confirmed, as text that stays readable wherever it is shown. */
export function initiationText(check: { materials: { name: string; qty: number; unit: string; supply: Supply }[]; otherMaterials?: string; labour: string[] }): string {
  return [
    "Materials:",
    ...(check.materials.length ? check.materials.map((m) => `- ${m.name}, ${m.qty} ${m.unit}: ${SUPPLY_LABELS[m.supply]}`) : ["- No list in the BOR"]),
    ...(check.otherMaterials ? [`- Also: ${check.otherMaterials}`] : []),
    "Labour:",
    ...(check.labour.length ? check.labour.map((l) => `- ${l}`) : ["- No people asked for yet"]),
  ].join("\n");
}
