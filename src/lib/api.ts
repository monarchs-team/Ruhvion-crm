import crypto from "crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

export function handleApiError(err: unknown) {
  if (err instanceof ZodError) {
    return NextResponse.json(
      { error: "Validation failed", details: err.flatten().fieldErrors },
      { status: 400 },
    );
  }
  const msg = err instanceof Error ? err.message : "Internal server error";
  // Handle Prisma unique/foreign-key errors cleanly
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: string }).code;
    if (code === "P2002") {
      return NextResponse.json({ error: "A record with this unique value already exists" }, { status: 409 });
    }
    if (code === "P2025") {
      return NextResponse.json({ error: "Record not found" }, { status: 404 });
    }
    if (code === "P2021" || code === "P2022") {
      return NextResponse.json({ error: "Database schema out of sync (run prisma db push)" }, { status: 503 });
    }
    if (code === "P1001" || code === "P1000") {
      return NextResponse.json({ error: "Database unreachable or invalid credentials" }, { status: 503 });
    }
  }
  const traceId = crypto.randomUUID();
  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "error",
      trace_id: traceId,
      service: "ruhvion-crm",
      message: msg,
    }),
  );
  return NextResponse.json(
    { error: "Internal server error", trace_id: traceId },
    { status: 500 },
  );
}

export function num(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

export function round2(val: number): number {
  return Math.round(val * 100) / 100;
}
