import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenant } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { readTranslation, translateUrl } from "@/lib/voice";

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
      const res = await fetch(translateUrl(body.text, sl), { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`Translate HTTP ${res.status}`);
      const translatedText = readTranslation(await res.json());
      if (!translatedText) throw new Error("Empty translation");
      return NextResponse.json({
        ok: true,
        translatedText,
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
