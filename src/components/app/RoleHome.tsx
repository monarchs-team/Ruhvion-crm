"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, MapPin, Phone } from "lucide-react";
import { useTenantApi } from "@/lib/useTenantApi";
import type { HomeItem, HomeSection, RoleHomeData } from "@/lib/roleHome";
import { AlertBanner, Card, KpiTile, PageRecordsSkeleton } from "@/components/ui/primitives";
import { cn, formatMoney } from "@/lib/utils";

const SHOWN = 6;
const TONE_TEXT = { red: "text-rose-700 dark:text-rose-300", amber: "text-amber-800 dark:text-amber-300", info: "text-stone-600 dark:text-zinc-400" };

/** The start page of a General Manager, Project Engineer, HR or Site Inspector: what waits for them, then their own work. */
export function RoleHome({ companySlug }: { companySlug: string }) {
  const { apiFetch } = useTenantApi(companySlug);
  const [data, setData] = useState<RoleHomeData | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await apiFetch("/api/v1/home"));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your page could not be loaded");
    }
  }, [apiFetch]);

  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);

  if (!data) return error ? <AlertBanner feedback={{ type: "error", text: error }} onClose={() => setError("")} /> : <PageRecordsSkeleton kpiCount={4} rows={5} columns={2} />;

  const base = `/app/${companySlug}`;
  const hour = new Date().getHours();
  // Sections with something in them come first, in the order the role needs them.
  const sections = [...data.sections.filter((s) => s.items.length > 0), ...data.sections.filter((s) => s.items.length === 0)];
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-stone-100">
          {hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}, {data.name.split(" ")[0]}
        </h1>
        <p className="mt-1 text-sm text-stone-600 dark:text-zinc-400">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
      </div>
      {error && <AlertBanner feedback={{ type: "error", text: error }} onClose={() => setError("")} />}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {data.stats.map((s) => (
          <Link key={s.label} href={base + s.path} className="block">
            <KpiTile label={s.label} value={String(s.value)} tone={s.tone} className="h-full" />
          </Link>
        ))}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {sections.map((s) => <Section key={s.title} section={s} base={base} currency={data.currency} />)}
      </div>
    </div>
  );
}

function Section({ section, base, currency }: { section: HomeSection; base: string; currency: string }) {
  const [all, setAll] = useState(false);
  const { items } = section;
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-stone-100">{section.title}{items.length > 0 && <span className="ml-2 font-semibold tabular-nums text-stone-500 dark:text-zinc-400">{items.length}</span>}</h2>
        <Link href={base + section.path} aria-label={`Open: ${section.title}`} className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-brand-700 hover:underline dark:text-emerald-400">Open <ArrowRight className="h-3.5 w-3.5" /></Link>
      </div>
      {items.length === 0 ? (
        <p className="border-t border-stone-200/80 px-4 py-4 text-sm text-stone-600 dark:border-zinc-800 dark:text-zinc-400">{section.empty}</p>
      ) : (
        <ul className="divide-y divide-stone-200/80 border-t border-stone-200/80 dark:divide-zinc-800 dark:border-zinc-800">
          {(all ? items : items.slice(0, SHOWN)).map((i) => <Row key={i.key} item={i} base={base} currency={currency} />)}
        </ul>
      )}
      {items.length > SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="w-full border-t border-stone-200/80 px-4 py-3 text-sm font-semibold text-brand-700 hover:bg-stone-50 dark:border-zinc-800 dark:text-emerald-400 dark:hover:bg-zinc-800/60">
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </Card>
  );
}

function Row({ item, base, currency }: { item: HomeItem; base: string; currency: string }) {
  const action = "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-stone-200 px-3 text-xs font-semibold text-slate-800 hover:border-brand-500 dark:border-zinc-700 dark:text-stone-200";
  return (
    <li>
      <Link href={base + item.path} className="flex items-start justify-between gap-3 px-4 py-3 transition hover:bg-stone-50 dark:hover:bg-zinc-800/60">
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-slate-900 dark:text-stone-100">{item.title}</span>
          {item.detail && <span className={cn("mt-0.5 line-clamp-2 block text-xs", TONE_TEXT[item.tone ?? "info"])}>{item.detail}</span>}
        </span>
        {item.amount ? <span className="shrink-0 text-sm font-bold tabular-nums text-slate-900 dark:text-stone-100">{formatMoney(item.amount, currency)}</span> : null}
      </Link>
      {(item.phone || item.address) && (
        <div className="flex flex-wrap gap-2 px-4 pb-3">
          {item.phone && <a href={`tel:${item.phone.replace(/[^\d+]/g, "")}`} className={action}><Phone className="h-3.5 w-3.5" /> Call</a>}
          {item.address && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.address)}`} target="_blank" rel="noreferrer" className={action}><MapPin className="h-3.5 w-3.5" /> Map</a>}
        </div>
      )}
    </li>
  );
}
