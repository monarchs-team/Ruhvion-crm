/** Whole amount in words, as printed on quotations and receipts. */
export function amountToWords(amount: number, currencyLabel = "DIRHAMS"): string {
  const n = Math.floor(Math.abs(amount || 0));
  if (n === 0) return `ZERO ${currencyLabel} ONLY`;
  const ones = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN", "ELEVEN", "TWELVE", "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN", "SEVENTEEN", "EIGHTEEN", "NINETEEN"];
  const tens = ["", "", "TWENTY", "THIRTY", "FORTY", "FIFTY", "SIXTY", "SEVENTY", "EIGHTY", "NINETY"];
  const below1000 = (x: number): string => {
    if (x === 0) return "";
    if (x < 20) return ones[x];
    if (x < 100) return `${tens[Math.floor(x / 10)]}${x % 10 ? " " + ones[x % 10] : ""}`;
    return `${ones[Math.floor(x / 100)]} HUNDRED${x % 100 ? " " + below1000(x % 100) : ""}`;
  };
  const scales = ["", "THOUSAND", "MILLION", "BILLION"];
  let rem = n;
  let idx = 0;
  const parts: string[] = [];
  while (rem > 0) {
    const chunk = rem % 1000;
    if (chunk > 0) parts.unshift(`${below1000(chunk)}${scales[idx] ? " " + scales[idx] : ""}`);
    rem = Math.floor(rem / 1000);
    idx++;
  }
  return `${parts.join(" ")} ${currencyLabel} ONLY`;
}
