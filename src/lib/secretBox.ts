import crypto from "crypto";
import { getEnv } from "./env";

const key = () => crypto.createHash("sha256").update(`secret-box:${getEnv().JWT_SECRET}`).digest();

/** Encrypts a password that the CRM has to use again, so it can't be read from the database or a backup of it. */
export function seal(text: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString("base64")).join(".");
}

/** Throws when the text was changed, or when the server's secret is not the one it was sealed with. */
export function unseal(sealed: string): string {
  const [iv, tag, body] = sealed.split(".").map((s) => Buffer.from(s, "base64"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}
