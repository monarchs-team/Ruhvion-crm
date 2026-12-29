import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getHybridCache } from "@/lib/hybrid/cache";
import { getHybridStorage } from "@/lib/hybrid/storage";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({
      status: "ok",
      db: process.env.HYPERDRIVE_DATABASE_URL ? "postgres+hyperdrive" : "postgres",
      cache: getHybridCache().providerName,
      storage: getHybridStorage().providerName,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown";
    const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code?: string }).code) : undefined;
    const hint = msg.startsWith("[ENV INVARIANT VIOLATION]")
      ? msg
      : code
        ? `Prisma ${code}`
        : msg.slice(0, 120);
    return NextResponse.json(
      { status: "error", db: "disconnected", hint },
      { status: 503 },
    );
  }
}
