import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  HYPERDRIVE_DATABASE_URL: z.string().optional(),
  JWT_SECRET: z
    .string()
    .min(32, "JWT_SECRET must be at least 32 characters long and must not use a hardcoded fallback"),
  APP_URL: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().url().optional()),

  // Hybrid Cache (Cloudflare KV + Memory)
  CACHE_PROVIDER: z.enum(["auto", "cloudflare-kv", "memory"]).default("auto"),
  CF_ACCOUNT_ID: z.string().optional(),
  CF_KV_NAMESPACE_ID: z.string().optional(),
  CF_API_TOKEN: z.string().optional(),

  // Hybrid Object Storage (Cloudflare R2 + Local Disk)
  STORAGE_PROVIDER: z.enum(["auto", "r2", "local"]).default("auto"),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET: z.string().optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

/**
 * Fail-fast typed configuration gate.
 * Aborts immediately if required secrets or database URLs are missing or malformed.
 */
export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`[ENV INVARIANT VIOLATION] Invalid runtime configuration: ${issues}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function getActiveDatabaseUrl(): string {
  const env = getEnv();
  const raw = env.HYPERDRIVE_DATABASE_URL?.trim() || env.DATABASE_URL;
  if (process.env.VERCEL && !raw.includes("connection_limit=")) {
    const sep = raw.includes("?") ? "&" : "?";
    return `${raw}${sep}connection_limit=1&pool_timeout=20`;
  }
  return raw;
}
