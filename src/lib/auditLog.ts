import { AsyncLocalStorage } from "node:async_hooks";
import { headers } from "next/headers";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { readDevice } from "./device";
import { getClientIp } from "./security";

/** Sign-ins and sign-outs. Everything else in the log is work on records. */
export const SIGN_IN_ACTIONS = ["LOGIN", "LOGOUT", "LOGIN_FAILED", "SWITCH_COMPANY"];

interface OpenRequest {
  who: { companyId: string; userId: string; sessionId: string } | null;
  logged: boolean;
}
const openRequest = new AsyncLocalStorage<OpenRequest>();

/** requireTenant says here who is making the request, for the log entry that follows. */
export function noteWho(who: NonNullable<OpenRequest["who"]>) {
  const request = openRequest.getStore();
  if (request) request.who = who;
}

async function whereFrom(sessionId?: string): Promise<Prisma.InputJsonObject> {
  try {
    const h = await headers();
    const agent = h.get("user-agent") || "";
    return { ...readDevice(agent), ip: getClientIp({ headers: h } as unknown as Request).replace(/^::ffff:/, "").slice(0, 60), agent: agent.slice(0, 300), ...(sessionId ? { sessionId } : {}) };
  } catch {
    return {}; // Outside a request, such as in a script.
  }
}

/** Writes who did what, and from which device. The work itself is already saved, so a failing log must not undo it. */
export async function logAudit(
  companyId: string,
  userId: string | null,
  action: string,
  entity: string,
  entityId: string | null,
  summary: string,
  sessionId?: string,
) {
  const request = openRequest.getStore();
  if (request) request.logged = true;
  try {
    const metadata = await whereFrom(sessionId ?? request?.who?.sessionId);
    await prisma.auditLog.create({ data: { companyId, userId, action, entity, entityId, summary, metadata } });
  } catch (err) {
    console.error("Audit entry not written:", action, entity, err instanceof Error ? err.message : err);
  }
}

const VERBS: Record<string, string> = { POST: "CREATE", PUT: "UPDATE", PATCH: "UPDATE", DELETE: "DELETE" };
const WORDS: Record<string, string> = { CREATE: "Added", UPDATE: "Updated", DELETE: "Deleted" };
const RECORD_NUMBERS = ["leadNo", "inquiryNo", "borNo", "estNo", "quoteNo", "projectCode", "workOrderNo", "invoiceNo", "voucherNo", "expenseNo", "poNo", "billNo", "empCode", "sku"];
const LEAVE_OUT = new Set(["notifications_read"]);
const isWord = (v: unknown): v is string => typeof v === "string" && /^[A-Z][A-Z_]{2,29}$/.test(v);

/** The entry for a save that wrote none itself: what kind of record, which one, and the step taken. No other values. */
export function plainEntry(method: string, url: string, body: Record<string, unknown>, result: Record<string, unknown>) {
  const { pathname, searchParams } = new URL(url, "http://crm");
  const kind = String(body.entity || searchParams.get("entity") || pathname.split("/").filter(Boolean).pop() || "record").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);
  if (LEAVE_OUT.has(kind)) return null;
  const verb = VERBS[method] || "UPDATE";
  const words = kind.replace(/[_-]+/g, " ").toLowerCase();
  const number = RECORD_NUMBERS.map((k) => result[k]).find((v): v is string => typeof v === "string" && v.length < 40);
  const step = [body.action, body.status, body.decision].find(isWord);
  const id = [body.id, searchParams.get("id"), result.id].find((v): v is string => typeof v === "string" && v.length > 0 && v.length < 60);
  return {
    action: isWord(body.action) ? body.action : verb,
    entity: words.replace(/(^| )(\w)/g, (_m, _space, letter: string) => letter.toUpperCase()),
    entityId: id ?? null,
    summary: `${WORDS[verb]} ${words}${number ? ` ${number}` : ""}${step ? ` (${step.replace(/_/g, " ").toLowerCase()})` : ""}`,
  };
}

const asObject = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const isJson = (h: Headers) => (h.get("content-type") || "").includes("application/json");

/** Around every handler that saves something: when it succeeds without writing a log entry, a plain one is written. */
export function logged<A extends unknown[]>(handler: (req: Request, ...rest: A) => Promise<Response>) {
  return async (req: Request, ...rest: A): Promise<Response> => {
    const copy = isJson(req.headers) ? req.clone() : null;
    const request: OpenRequest = { who: null, logged: false };
    return openRequest.run(request, async () => {
      const res = await handler(req, ...rest);
      if (!res.ok || !request.who || request.logged) return res;
      try {
        const body = asObject(await copy?.json().catch(() => null));
        const result = isJson(res.headers) ? asObject(await res.clone().json().catch(() => null)) : {};
        const entry = plainEntry(req.method, req.url, body, result);
        if (entry) await logAudit(request.who.companyId, request.who.userId, entry.action, entry.entity, entry.entityId, entry.summary);
      } catch (err) {
        console.error("Audit entry not written:", err instanceof Error ? err.message : err);
      }
      return res;
    });
  };
}
