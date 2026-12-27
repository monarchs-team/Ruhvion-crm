import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export function middleware(req: NextRequest) {
  const correlationId = req.headers.get("x-correlation-id") || crypto.randomUUID();
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-correlation-id", correlationId);

  const res = NextResponse.next({
    request: { headers: requestHeaders },
  });
  res.headers.set("x-correlation-id", correlationId);
  return res;
}

export const config = {
  matcher: ["/api/:path*", "/app/:path*"],
};
