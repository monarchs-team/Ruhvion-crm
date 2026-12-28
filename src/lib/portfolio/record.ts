import { getTenantContext } from "@/lib/auth";
import { findDealRoots, syncDeal } from "./sync";

type Handler = (req: Request) => Promise<Response>;

function collectIds(value: unknown, into: Set<string>, depth = 0) {
  if (!value || typeof value !== "object" || depth > 2) return;
  for (const [key, v] of Object.entries(value)) {
    if (typeof v === "string" && v && (key === "id" || key.endsWith("Id"))) into.add(v);
    else if (v && typeof v === "object" && !Array.isArray(v)) collectIds(v, into, depth + 1);
  }
}

/**
 * Wraps a route handler that changes deal records, and adds what changed to the deal's hash chain under the name of
 * the person who made the request. The change itself is already saved, so a failure here is logged and not returned:
 * catchUpPortfolios picks it up later.
 */
export function withPortfolio(handler: Handler): Handler {
  return async (req) => {
    const bodyCopy = req.method === "DELETE" ? null : req.clone();
    const res = await handler(req);
    if (!res.ok) return res;
    try {
      const ids = new Set<string>();
      const urlId = new URL(req.url).searchParams.get("id");
      if (urlId) ids.add(urlId);
      if (bodyCopy) collectIds(await bodyCopy.json(), ids);
      collectIds(await res.clone().json(), ids);

      const ctx = await getTenantContext();
      if (!ctx) return res;
      for (const root of await findDealRoots(ctx.companyId, [...ids])) {
        await syncDeal(ctx.companyId, root, ctx.userName);
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: "error",
          service: "ruhvion-crm",
          message: `Hash portfolio not updated: ${err instanceof Error ? err.message : String(err)}`,
        }),
      );
    }
    return res;
  };
}
