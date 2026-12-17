import type { NextRequest } from "next/server";

// Keep the 100 MiB owner upload stream out of Proxy's 10 MiB request buffer.
// /api/media checks the pilot flag in its own handlers.
export const config = { matcher: "/((?!_next/static/|api/media$).*)" };

export function proxy(request: NextRequest) {
  if (process.env.POSTDOCK_PILOT === undefined) return;
  if (process.env.POSTDOCK_PILOT === "1") {
    const path = request.nextUrl.pathname;
    const read = request.method === "GET" || request.method === "HEAD";
    if (path === "/beta" && (read || request.method === "POST")) return;
    if (read && ["/api/live", "/api/ready", "/icon.svg"].includes(path)) return;
  }
  return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}
