"use client";

import { useCallback } from "react";

/** A refused request, with whatever the server sent along with the message. */
export class ApiError extends Error {
  constructor(message: string, readonly data: Record<string, any>) {
    super(message);
  }
}

export function useTenantApi(companySlug: string) {
  const apiFetch = useCallback(
    async (url: string, init?: RequestInit) => {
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
      return json;
    },
    [companySlug],
  );
  return { apiFetch };
}
