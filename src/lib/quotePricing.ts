/** true: automatic quotations use the approved selling price. false: they show the cost lines, and profit is added by hand. */
export const QUOTE_AT_APPROVED_PRICE = true;

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * An estimation's lines hold what the work costs. The client must be quoted the price that was approved, so every
 * line is raised by the same share. Cents lost in rounding go on a line of one piece; without such a line the rates
 * are rounded up, so the total never ends below the approved price.
 */
export function sellingRates(lines: { qty: number; unitRate: number }[], approvedPrice: number): number[] {
  const totalOf = (rates: number[]) => cents(lines.reduce((sum, l, i) => sum + cents(l.qty * rates[i]), 0));
  const costs = lines.map((l) => l.unitRate);
  const cost = totalOf(costs);
  if (!QUOTE_AT_APPROVED_PRICE || cost <= 0 || approvedPrice <= cost) return costs;
  const exact = costs.map((rate) => (rate * approvedPrice) / cost);
  const single = lines.findIndex((l) => l.qty === 1 && l.unitRate > 0);
  if (single < 0) return exact.map((rate) => Math.ceil(Math.round(rate * 1e4) / 100) / 100);
  const rates = exact.map(cents);
  rates[single] = cents(rates[single] + approvedPrice - totalOf(rates));
  return rates;
}
