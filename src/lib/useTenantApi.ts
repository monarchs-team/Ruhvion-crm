"use client";

import { useCallback } from "react";
import { trackSave } from "@/lib/drafts";
import { jobCodesChanged } from "@/lib/useJobCodes";

/** A refused request, with whatever the server sent along with the message. */
export class ApiError extends Error {
  constructor(message: string, readonly data: Record<string, any>) {
    super(message);
  }
}

const GET_CACHE_TTL_MS = 15_000;
const getCache = new Map<string, { data: any; expiresAt: number }>();
const inflightGets = new Map<string, Promise<any>>();

export function invalidateTenantApiCache() {
  getCache.clear();
}

export function useTenantApi(companySlug: string) {
  const apiFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const method = (init?.method || "GET").toUpperCase();
      const cacheKey = `${companySlug}:${url}`;

      if (method !== "GET") {
        getCache.clear();
      } else if (init?.cache !== "no-store") {
        const hit = getCache.get(cacheKey);
        if (hit && hit.expiresAt > Date.now()) {
          return hit.data;
        }
        const pending = inflightGets.get(cacheKey);
        if (pending) return pending;
      }

      const request = async () => {
        const res = await fetch(url, {
          cache: "no-store",
          ...init,
          headers: {
            "Content-Type": "application/json",
            "x-company-slug": companySlug,
            ...(init?.headers || {}),
          },
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new ApiError(json.error || `Request failed (${res.status})`, json);
        }
        if (method === "GET") {
          getCache.set(cacheKey, { data: json, expiresAt: Date.now() + GET_CACHE_TTL_MS });
        }
        return json;
      };
      const run = method === "GET" ? request() : trackSave(request);

      if (method === "GET") {
        inflightGets.set(cacheKey, run);
        try {
          return await run;
        } finally {
          inflightGets.delete(cacheKey);
        }
      }

      const saved = await run;
      jobCodesChanged(companySlug);
      return saved;
    },
    [companySlug],
  );
  return { apiFetch };
}
