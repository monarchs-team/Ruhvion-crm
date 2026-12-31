"use client";

import { useState } from "react";
import { Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

const hasDecimals = (qty: unknown) => !Number.isInteger(Number(qty ?? 0) || 0);

/** Which quantity tables allow decimals. Off at first, and on by itself when a line already has one. */
export function useDecimalQty() {
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  return (table: string, lines: { qty?: unknown }[] | null | undefined) => {
    const used = (lines || []).some((l) => hasDecimals(l.qty));
    return { used, on: used || Boolean(chosen[table]), set: (on: boolean) => setChosen((c) => ({ ...c, [table]: on })) };
  };
}

export type DecimalQty = ReturnType<ReturnType<typeof useDecimalQty>>;

export function DecimalsBox({ decimals, className }: { decimals: DecimalQty; className?: string }) {
  return (
    <label
      className={cn("inline-flex w-max cursor-pointer items-center gap-1.5 text-[11px] font-semibold normal-case tracking-normal text-slate-600 dark:text-stone-300", className)}
      title={decimals.used ? "A line has a decimal quantity. Change it to a whole number first." : "Allow quantities such as 1.05"}
    >
      <input type="checkbox" className="accent-brand-600" checked={decimals.on} disabled={decimals.used} onChange={(e) => decimals.set(e.target.checked)} />
      Decimals in Qty
    </label>
  );
}

/** A quantity: whole numbers, or two decimals when the box above the table is ticked. */
export function QtyInput({ decimals, onKeyDown, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "step"> & { decimals: DecimalQty }) {
  return (
    <Input
      min={0}
      placeholder="Qty"
      {...props}
      type="number"
      inputMode={decimals.on ? "decimal" : "numeric"}
      step={decimals.on ? "0.01" : "1"}
      onKeyDown={(e) => {
        if (["e", "E", "+", "-"].includes(e.key) || (!decimals.on && [".", ","].includes(e.key))) return e.preventDefault();
        onKeyDown?.(e);
      }}
    />
  );
}
