/*
 * The date of a site visit or inspection is agreed in both directions: the office plans it, the person who goes accepts it
 * or asks for another date, and the office answers in the same way. dateStatus is PROPOSED or AGREED, and dateWith says
 * who has to answer. Records from before this rule have neither and count as agreed.
 */

export type DateSide = "VISITOR" | "OFFICE";

export type DateStep = {
  at: string;
  by: string;
  side: DateSide;
  action: "PLANNED" | "ACCEPTED" | "ASKED";
  date: string;
  reason?: string;
};

export interface VisitDate {
  scheduledAt: Date | string;
  dateStatus: string | null;
  dateWith: string | null;
  dateLog?: unknown;
}

const other = (side: DateSide): DateSide => (side === "VISITOR" ? "OFFICE" : "VISITOR");
const isoDay = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

export const dateSteps = (v: { dateLog?: unknown }): DateStep[] => (Array.isArray(v.dateLog) ? (v.dateLog as DateStep[]) : []);

/** Null when the date is agreed, or who still has to answer. */
export const dateWaitsFor = (v: Pick<VisitDate, "dateStatus" | "dateWith">): DateSide | null => (v.dateStatus === "PROPOSED" ? (v.dateWith === "OFFICE" ? "OFFICE" : "VISITOR") : null);

const step = (v: { dateLog?: unknown }, side: DateSide, by: string, action: DateStep["action"], date: Date, reason?: string) => [
  ...dateSteps(v),
  { at: new Date().toISOString(), by, side, action, date: isoDay(date), ...(reason ? { reason } : {}) },
];

/** What to save when one side plans or asks for a date. The other side answers it. */
export function proposeDate(v: { dateLog?: unknown }, side: DateSide, by: string, date: Date, reason?: string) {
  return { scheduledAt: date, dateStatus: "PROPOSED", dateWith: other(side), dateLog: step(v, side, by, dateSteps(v).length ? "ASKED" : "PLANNED", date, reason) };
}

/** Accepts the date, or asks for another one with a reason. The office may also accept for somebody without a sign-in. */
export function answerDate(v: VisitDate, side: DateSide, by: string, answer: { accept: boolean; date?: string; reason?: string }): { data: Record<string, unknown> } | { error: string } {
  const waitsFor = dateWaitsFor(v);
  if (answer.accept) {
    if (!waitsFor) return { error: "This date is already agreed" };
    if (side === "VISITOR" && waitsFor === "OFFICE") return { error: "The office still has to answer your date" };
    return { data: { dateStatus: "AGREED", dateWith: null, dateLog: step(v, side, by, "ACCEPTED", new Date(v.scheduledAt)) } };
  }
  const date = new Date(answer.date || "");
  if (Number.isNaN(date.getTime())) return { error: "Choose the date you want" };
  if (isoDay(date) === isoDay(v.scheduledAt)) return { error: "Choose another date than the planned one" };
  if ((answer.reason || "").trim().length < 3) return { error: "Write why you need another date" };
  return { data: proposeDate(v, side, by, date, answer.reason!.trim()) };
}
