/**
 * The last `count` calendar months, oldest first, this month included. Counts from the 1st: stepping back from the
 * 29th to the 31st lands in a shorter month's next one, so a month would show twice and another not at all.
 */
export function lastMonths(count: number, now = new Date()) {
  return Array.from({ length: count }, (_, i) => {
    const first = new Date(now.getFullYear(), now.getMonth() - (count - 1 - i), 1);
    const year = first.getFullYear();
    const month = first.getMonth();
    return { key: `${year}-${String(month + 1).padStart(2, "0")}`, label: first.toLocaleDateString("en-US", { month: "short" }), year, month };
  });
}
