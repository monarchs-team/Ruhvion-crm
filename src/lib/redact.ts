/** Amounts and commercial terms that people without price access must not receive. */
const PRICE_FIELDS = new Set([
  "subtotal", "discountAmount", "taxAmount", "grandTotal", "totalAmount", "paidAmount",
  "baseAmount", "unitPrice", "unitCost", "unitRate", "lineTotal", "totalCost", "defaultRate",
  "purchaseTotal", "labourTotal", "overheadTotal", "miscTotal", "purchaseAmt", "labourAmt", "otherAmt",
  "profitMarkupPct", "provisionRatePct", "commissionPct", "estimatedProfit", "internalProvision",
  "commercialFloor", "proposedQuoteValue", "negotiableBuffer", "negotiationMode", "negotiationValue",
  "quoteValue", "quotedValue", "boqBudget", "contract", "budget", "marginPct", "byCategory", "actual", "variance", "billed", "collected",
  "creditLimit", "oldBalance", "currentExposure",
  "paymentTerm", "paymentTerms", "terms", "termsConditions", "optionalOfferLines",
  "clientPoUrl", "termsFileUrl", "quotationDocUrl",
]);

/** Lists that exist only to compare or add up amounts. */
const PRICE_LISTS = new Set(["vendorQuotes", "supplierOffers", "expenses", "purchaseBills", "stockMovements", "invoices"]);

const COST_FIELDS = new Set(["boqBudget", "budget", "actual", "variance", "marginPct", "byCategory"]);

/** The same projects without budget, cost and margin. The quoted value stays. */
export function hideCosts<T extends object>(projects: T[]): T[] {
  return projects.map((p) => Object.fromEntries(Object.entries(p).map(([key, v]) => [key, COST_FIELDS.has(key) ? null : v])) as T);
}

/** The same record with every amount blanked, at any depth. Field names stay, so screens keep working. */
export function hidePrices<T>(value: T): T {
  return blank(JSON.parse(JSON.stringify(value ?? null))) as T;
}

function blank(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(blank);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, PRICE_FIELDS.has(key) ? null : PRICE_LISTS.has(key) ? [] : blank(v)]),
  );
}

/** Money fields as they are named inside a portfolio step. */
const PORTFOLIO_PRICE_FIELDS = new Set([
  "total", "purchase", "labour", "overhead", "other", "costTotal", "proposedQuote",
  "subtotal", "discount", "tax", "grandTotal", "value", "quotedValue", "budget", "paymentTerm",
]);

const PORTFOLIO_COST_FIELDS = new Set(["purchase", "labour", "overhead", "other", "costTotal", "budget"]);

export const isPortfolioCostField = (key: string): boolean => PORTFOLIO_COST_FIELDS.has(key);

export function isPortfolioPriceField(key: string): boolean {
  return PORTFOLIO_PRICE_FIELDS.has(key);
}
