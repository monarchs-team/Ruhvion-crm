"use client";

import { useEffect, useSyncExternalStore } from "react";

interface JobCodes {
  canOpen: boolean;
  codes: Record<string, string>;
}

const NONE: JobCodes = { canOpen: false, codes: {} };
const FRESH_MS = 30_000;
const listeners = new Set<() => void>();
let current = NONE;
let company = "";
let loadedAt = 0;
let request = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const publish = (next: JobCodes) => {
  current = next;
  listeners.forEach((tell) => tell());
};

async function load(companySlug: string) {
  const mine = ++request;
  loadedAt = Date.now();
  if (company !== companySlug) publish(NONE);
  company = companySlug;
  try {
    const res = await fetch("/api/v1/portfolio/codes", { cache: "no-store", headers: { "x-company-slug": companySlug } });
    if (res.ok && mine === request) publish(await res.json());
  } catch {
    // The panels work without the job numbers, and the next change asks for them again.
    loadedAt = 0;
  }
}

/** After a change a job can be a step further, so its number is read again. */
export function jobCodesChanged(companySlug: string) {
  if (listeners.size === 0) {
    loadedAt = 0;
    return;
  }
  clearTimeout(timer);
  timer = setTimeout(() => load(companySlug), 300);
}

/** The job number of each record by the record's id. One request serves the whole page. */
export function useJobCodes(companySlug: string): JobCodes {
  useEffect(() => {
    if (company !== companySlug || Date.now() - loadedAt > FRESH_MS) load(companySlug);
  }, [companySlug]);
  return useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => current,
    () => NONE,
  );
}
