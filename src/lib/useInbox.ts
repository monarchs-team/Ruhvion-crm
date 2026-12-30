"use client";

import { useCallback, useEffect, useState } from "react";
import { useTenantApi } from "@/lib/useTenantApi";
import type { AlertItem } from "@/lib/alerts";

export type InboxAlert = Omit<AlertItem, "date"> & { date: string; isRead: boolean };

const CHANGED = "ruhvion:inbox-changed";
const REFRESH_MS = 5 * 60_000;
const MIN_REVALIDATE_MS = 60_000;
let lastInboxFetchAt = 0;

/** Call after a decision or a read mark, so the bell and the counts follow. */
export const inboxChanged = () => {
  lastInboxFetchAt = 0;
  window.dispatchEvent(new Event(CHANGED));
};

/** This person's alerts and the number of approvals waiting for them. */
export function useInbox(companySlug: string, refreshKey?: string) {
  const { apiFetch } = useTenantApi(companySlug);
  const [inbox, setInbox] = useState<{ alerts: InboxAlert[]; approvals: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (force = false) => {
    if (!force && Date.now() - lastInboxFetchAt < MIN_REVALIDATE_MS) return;
    lastInboxFetchAt = Date.now();
    try {
      setInbox(await apiFetch("/api/v1/alerts"));
      setError(null);
    } catch (e) {
      lastInboxFetchAt = 0;
      setError(e instanceof Error ? e.message : "Alerts could not be loaded");
    }
  }, [apiFetch]);

  useEffect(() => {
    load(false);
    const onFocus = () => {
      if (document.visibilityState === "visible") load(false);
    };
    const onChanged = () => load(true);
    const timer = setInterval(() => document.visibilityState === "visible" && load(false), REFRESH_MS);
    window.addEventListener("focus", onFocus);
    window.addEventListener(CHANGED, onChanged);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(CHANGED, onChanged);
    };
  }, [load, refreshKey]);

  const markRead = useCallback(
    async (keys: string[]) => {
      if (keys.length === 0) return;
      await apiFetch("/api/v1/alerts", { method: "POST", body: JSON.stringify({ keys }) });
      inboxChanged();
    },
    [apiFetch],
  );

  return { inbox, error, markRead };
}
