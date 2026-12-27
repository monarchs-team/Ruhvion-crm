import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenant } from "@/lib/auth";
import { handleApiError } from "@/lib/api";

const ALLOWED_LANGS = new Set(["en", "ta", "ml", "te", "hi", "ar", "ur", "auto"]);

const translateSchema = z.object({
  text: z.string().min(1).max(8000),
  sourceLang: z.string().default("auto"),
});

export async function POST(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;

  try {
    const body = translateSchema.parse(await req.json());
    const sl = ALLOWED_LANGS.has(body.sourceLang) ? body.sourceLang : "auto";
    if (sl === "en") {
      return NextResponse.json({ ok: true, translatedText: body.text, sourceLang: "en" });
    }

    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=en&dt=t&q=${encodeURIComponent(body.text)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`Translate HTTP ${res.status}`);
      const json = (await res.json()) as unknown[];
      const chunks = Array.isArray(json[0]) ? (json[0] as unknown[][]) : [];
      const translatedText = chunks.map((c) => (typeof c[0] === "string" ? c[0] : "")).join("").trim();
      return NextResponse.json({
        ok: true,
        translatedText: translatedText || body.text,
        sourceLang: sl,
      });
    } catch {
      return NextResponse.json({
        ok: true,
        translatedText: body.text,
        sourceLang: sl,
        offlineFallback: true,
      });
    }
  } catch (err) {
    return handleApiError(err);
  }
}
