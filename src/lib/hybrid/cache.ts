import { getEnv } from "@/lib/env";

export interface CacheAdapter {
  readonly providerName: "cloudflare-kv" | "memory";
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
  increment(key: string, ttlSeconds: number): Promise<number>;
}

interface MemoryEntry {
  raw: string;
  expiresAt: number;
}

class MemoryCacheAdapter implements CacheAdapter {
  readonly providerName = "memory" as const;
  private store = new Map<string, MemoryEntry>();

  private prune() {
    if (this.store.size <= 5000) return;
    const now = Date.now();
    for (const [k, v] of this.store.entries()) {
      if (v.expiresAt <= now) this.store.delete(k);
    }
  }

  async get<T>(key: string): Promise<T | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return null;
    }
    try {
      return JSON.parse(entry.raw) as T;
    } catch {
      return null;
    }
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    this.prune();
    this.store.set(key, {
      raw: JSON.stringify(value),
      expiresAt: Date.now() + Math.max(1, ttlSeconds) * 1000,
    });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async increment(key: string, ttlSeconds: number): Promise<number> {
    const current = (await this.get<number>(key)) ?? 0;
    const next = current + 1;
    await this.set(key, next, ttlSeconds);
    return next;
  }
}

class CloudflareKvAdapter implements CacheAdapter {
  readonly providerName = "cloudflare-kv" as const;
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  private readonly fallback = new MemoryCacheAdapter();

  constructor(accountId: string, namespaceId: string, apiToken: string) {
    this.baseUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/storage/kv/namespaces/${encodeURIComponent(namespaceId)}`;
    this.headers = {
      Authorization: `Bearer ${apiToken}`,
    };
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const res = await fetch(`${this.baseUrl}/values/${encodeURIComponent(key)}`, {
        headers: this.headers,
        signal: AbortSignal.timeout(1500),
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`KV GET ${res.status}`);
      return (await res.json()) as T;
    } catch {
      return this.fallback.get<T>(key);
    }
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.fallback.set(key, value, ttlSeconds);
    try {
      const ttl = Math.max(60, ttlSeconds);
      await fetch(`${this.baseUrl}/values/${encodeURIComponent(key)}?expiration_ttl=${ttl}`, {
        method: "PUT",
        headers: { ...this.headers, "Content-Type": "application/json" },
        body: JSON.stringify(value),
        signal: AbortSignal.timeout(2000),
      });
    } catch {
      // Resilience: local memory cache already updated; never crash on edge KV timeout
    }
  }

  async delete(key: string): Promise<void> {
    await this.fallback.delete(key);
    try {
      await fetch(`${this.baseUrl}/values/${encodeURIComponent(key)}`, {
        method: "DELETE",
        headers: this.headers,
        signal: AbortSignal.timeout(1500),
      });
    } catch {
      // ignore transient network failure
    }
  }

  async increment(key: string, ttlSeconds: number): Promise<number> {
    const next = await this.fallback.increment(key, ttlSeconds);
    void this.set(key, next, ttlSeconds);
    return next;
  }
}

/** One cache for the whole server. Next.js can load this file once per route, and each copy would keep its own entries. */
const shared = globalThis as unknown as { crmCache?: CacheAdapter };

/**
 * Hybrid Cache Factory:
 * Uses Cloudflare KV when configured (or CACHE_PROVIDER=cloudflare-kv)
 * with automatic local LRU memory failover so no single vendor outage halts the CRM.
 */
export function getHybridCache(): CacheAdapter {
  if (shared.crmCache) return shared.crmCache;
  const env = getEnv();
  const hasKv = Boolean(env.CF_ACCOUNT_ID && env.CF_KV_NAMESPACE_ID && env.CF_API_TOKEN);

  if (env.CACHE_PROVIDER !== "memory" && hasKv) {
    shared.crmCache = new CloudflareKvAdapter(
      env.CF_ACCOUNT_ID!,
      env.CF_KV_NAMESPACE_ID!,
      env.CF_API_TOKEN!,
    );
  } else {
    shared.crmCache = new MemoryCacheAdapter();
  }
  return shared.crmCache;
}
