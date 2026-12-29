import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { getEnv } from "@/lib/env";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // about half a minute from a phone

export const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/csv",
  "text/plain",
  "message/rfc822",
  "audio/webm",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/ogg",
  "audio/mp4",
  "audio/x-m4a",
  "video/mp4",
  "video/quicktime",
  "application/acad",
  "image/vnd.dwg",
  "application/octet-stream", // fallback for .dwg files from browsers
]);

const ALLOWED_EXTENSIONS = new Set([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".csv",
  ".txt",
  ".eml",
  ".webm",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".mp4",
  ".mov",
  ".dwg",
]);

export interface StoredObject {
  key: string;
  provider: "r2" | "local";
  contentType: string;
  size: number;
  sha256: string;
}

export interface StorageAdapter {
  readonly providerName: "r2" | "local";
  putObject(key: string, body: Buffer, contentType: string): Promise<StoredObject>;
  getObject(key: string): Promise<{ body: Buffer; contentType: string } | null>;
  deleteObject(key: string): Promise<void>;
}

/**
 * Validate uploaded file against allowlist, size limit, and magic bytes.
 */
export function validateUploadFile(filename: string, mimeType: string, bytes: Buffer): string {
  if (bytes.byteLength === 0) {
    throw new Error("Empty files are not allowed");
  }
  const ext = path.extname(filename).toLowerCase();
  const isVideo = ext === ".mp4" || ext === ".mov";
  if (bytes.byteLength > (isVideo ? MAX_VIDEO_BYTES : MAX_UPLOAD_BYTES)) {
    throw new Error(isVideo ? "The video exceeds 50 MB. Send a shorter one." : "File exceeds maximum allowed size of 10 MB");
  }

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported file extension: ${ext || "none"}`);
  }

  const normalizedMime = mimeType.toLowerCase().split(";")[0].trim();
  if (normalizedMime === "image/svg+xml") {
    throw new Error("SVG uploads are blocked to prevent stored XSS");
  }
  if (normalizedMime && !ALLOWED_MIME_TYPES.has(normalizedMime)) {
    throw new Error(`Unsupported MIME type: ${normalizedMime}`);
  }

  // Magic-byte verification for common binary formats
  if (isVideo && bytes.subarray(4, 8).toString("latin1") !== "ftyp") {
    throw new Error("Invalid video file signature");
  }
  if (ext === ".pdf" && !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
    throw new Error("Invalid PDF file signature");
  }
  if (ext === ".png" && !bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
    throw new Error("Invalid PNG file signature");
  }
  if ((ext === ".jpg" || ext === ".jpeg") && !(bytes[0] === 0xff && bytes[1] === 0xd8)) {
    throw new Error("Invalid JPEG file signature");
  }

  return normalizedMime || "application/octet-stream";
}

export function buildSafeObjectKey(companyId: string, originalName: string): string {
  const safeCompany = companyId.replace(/[^a-zA-Z0-9_-]/g, "");
  const ext = path.extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, "");
  const base = path
    .basename(originalName, path.extname(originalName))
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 48) || "file";
  const rand = crypto.randomBytes(12).toString("hex");
  return `${safeCompany}/${Date.now()}-${rand}-${base}${ext}`;
}

export function assertSafeObjectKey(key: string): string {
  if (!key || key.includes("..") || key.startsWith("/") || key.includes("\\")) {
    throw new Error("Invalid object key");
  }
  if (!/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+$/.test(key)) {
    throw new Error("Malformed object key");
  }
  return key;
}

class LocalDiskStorageAdapter implements StorageAdapter {
  readonly providerName = "local" as const;
  private readonly rootDir = path.resolve(process.env.VERCEL ? "/tmp" : process.cwd(), "storage");

  private resolvePath(key: string): string {
    const safeKey = assertSafeObjectKey(key);
    const full = path.resolve(this.rootDir, safeKey);
    if (!full.startsWith(this.rootDir + path.sep)) {
      throw new Error("Path traversal blocked");
    }
    return full;
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<StoredObject> {
    const filePath = this.resolvePath(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, body);
    await fs.writeFile(`${filePath}.meta.json`, JSON.stringify({ contentType, size: body.byteLength }));
    const sha256 = crypto.createHash("sha256").update(body).digest("hex");
    return { key, provider: "local", contentType, size: body.byteLength, sha256 };
  }

  async getObject(key: string): Promise<{ body: Buffer; contentType: string } | null> {
    const filePath = this.resolvePath(key);
    try {
      const body = await fs.readFile(filePath);
      let contentType = "application/octet-stream";
      try {
        const meta = JSON.parse(await fs.readFile(`${filePath}.meta.json`, "utf8"));
        if (typeof meta.contentType === "string") contentType = meta.contentType;
      } catch {
        // default octet-stream
      }
      return { body, contentType };
    } catch {
      return null;
    }
  }

  async deleteObject(key: string): Promise<void> {
    const filePath = this.resolvePath(key);
    await fs.rm(filePath, { force: true });
    await fs.rm(`${filePath}.meta.json`, { force: true });
  }
}

/**
 * Dependency-free AWS SigV4 client for Cloudflare R2 S3-compatible API.
 */
class CloudflareR2StorageAdapter implements StorageAdapter {
  readonly providerName = "r2" as const;
  private readonly host: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly bucket: string;
  private readonly fallback = new LocalDiskStorageAdapter();

  constructor(accountId: string, accessKeyId: string, secretAccessKey: string, bucket: string) {
    this.host = `${accountId}.r2.cloudflarestorage.com`;
    this.accessKeyId = accessKeyId;
    this.secretAccessKey = secretAccessKey;
    this.bucket = bucket;
  }

  private signRequest(method: string, key: string, payloadHash: string, extraHeaders: Record<string, string> = {}) {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const canonicalUri = `/${encodeURIComponent(this.bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;
    const headers: Record<string, string> = {
      host: this.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      ...extraHeaders,
    };
    const sortedKeys = Object.keys(headers).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join("");
    const signedHeaders = sortedKeys.join(";");
    const canonicalRequest = [method, canonicalUri, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
    const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      crypto.createHash("sha256").update(canonicalRequest).digest("hex"),
    ].join("\n");

    const hmac = (k: Buffer | string, d: string) => crypto.createHmac("sha256", k).update(d).digest();
    const kDate = hmac(`AWS4${this.secretAccessKey}`, dateStamp);
    const kRegion = hmac(kDate, "auto");
    const kService = hmac(kRegion, "s3");
    const kSigning = hmac(kService, "aws4_request");
    const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex");

    headers.Authorization = `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    return { url: `https://${this.host}${canonicalUri}`, headers };
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<StoredObject> {
    const safeKey = assertSafeObjectKey(key);
    const sha256 = crypto.createHash("sha256").update(body).digest("hex");
    try {
      const { url, headers } = this.signRequest("PUT", safeKey, sha256, { "content-type": contentType });
      const res = await fetch(url, {
        method: "PUT",
        headers,
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`R2 PUT failed (${res.status})`);
      return { key: safeKey, provider: "r2", contentType, size: body.byteLength, sha256 };
    } catch {
      // Resilience: failover to local disk so uploads never vanish if R2 is unreachable
      return this.fallback.putObject(safeKey, body, contentType);
    }
  }

  async getObject(key: string): Promise<{ body: Buffer; contentType: string } | null> {
    const safeKey = assertSafeObjectKey(key);
    try {
      const emptyHash = crypto.createHash("sha256").update("").digest("hex");
      const { url, headers } = this.signRequest("GET", safeKey, emptyHash);
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
      if (res.status === 404) return this.fallback.getObject(safeKey);
      if (!res.ok) throw new Error(`R2 GET failed (${res.status})`);
      const arr = await res.arrayBuffer();
      return {
        body: Buffer.from(arr),
        contentType: res.headers.get("content-type") || "application/octet-stream",
      };
    } catch {
      return this.fallback.getObject(safeKey);
    }
  }

  async deleteObject(key: string): Promise<void> {
    const safeKey = assertSafeObjectKey(key);
    await this.fallback.deleteObject(safeKey);
    try {
      const emptyHash = crypto.createHash("sha256").update("").digest("hex");
      const { url, headers } = this.signRequest("DELETE", safeKey, emptyHash);
      await fetch(url, { method: "DELETE", headers, signal: AbortSignal.timeout(5000) });
    } catch {
      // ignore transient error
    }
  }
}

let singletonStorage: StorageAdapter | null = null;

export function getHybridStorage(): StorageAdapter {
  if (singletonStorage) return singletonStorage;
  const env = getEnv();
  const hasR2 = Boolean(
    env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET,
  );
  if (env.STORAGE_PROVIDER !== "local" && hasR2) {
    singletonStorage = new CloudflareR2StorageAdapter(
      env.R2_ACCOUNT_ID!,
      env.R2_ACCESS_KEY_ID!,
      env.R2_SECRET_ACCESS_KEY!,
      env.R2_BUCKET!,
    );
  } else {
    singletonStorage = new LocalDiskStorageAdapter();
  }
  return singletonStorage;
}
