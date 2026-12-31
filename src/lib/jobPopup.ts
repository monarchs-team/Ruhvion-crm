"use client";

import { useSyncExternalStore } from "react";

export interface JobPopupRequest {
  /** The portfolio's id, or a job number such as L10-E45-Q1. */
  id?: string;
  code?: string;
  /** Shown while the job is loading. */
  name?: string;
  onLoaded?: (code: string) => void;
  onClosed?: () => void;
}

const listeners = new Set<() => void>();
let current: JobPopupRequest | null = null;

const show = (next: JobPopupRequest | null) => {
  current = next;
  listeners.forEach((tell) => tell());
};

/** Opens a job's portfolio over the page that is open, which stays as it is. */
export const openJob = (request: JobPopupRequest) => show(request);

export function closeJob() {
  const { onClosed } = current ?? {};
  show(null);
  onClosed?.();
}

export const useJobPopup = (): JobPopupRequest | null =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => current,
    () => null,
  );
