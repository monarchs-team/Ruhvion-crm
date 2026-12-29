"use client";

import { useCallback, useEffect, useState } from "react";
import { useTenantApi } from "@/lib/useTenantApi";
import type { AlertItem } from "@/lib/alerts";

export type InboxAlert = Omit<AlertItem, "date"> & { date: string; isRead: boolean };

const CHANGED = "ruhvion:inbox-changed";
const REFRESH_MS = 5 * 60_000;

/** Call after a decision or a read mark, so the bell and the counts follow. */
export const inboxChanged = () => window.dispatchEvent(new Event(CHANGED));

/** This person's alerts and the number of approvals waiting for them. */
export function useInbox(companySlug: string, refreshKey?: string) {
  const { apiFetch } = useTenantApi(companySlug);
  const [inbox, setInbox] = useState<{ alerts: InboxAlert[]; approvals: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setInbox(await apiFetch("/api/v1/alerts"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Alerts could not be loaded");
    }
  }, [apiFetch]);

  useEffect(() => {
    load();
    const timer = setInterval(() => document.visibilityState === "visible" && load(), REFRESH_MS);
    window.addEventListener("focus", load);
    window.addEventListener(CHANGED, load);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", load);
      window.removeEventListener(CHANGED, load);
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
