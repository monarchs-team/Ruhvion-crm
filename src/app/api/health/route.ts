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
  } catch {
    return NextResponse.json(
      { status: "error", db: "disconnected" },
      { status: 503 },
    );
  }
}
