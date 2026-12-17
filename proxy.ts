import type { NextRequest } from "next/server";
import { pilotMode } from "./lib/pilot";

// Keep the 100 MiB owner upload stream out of Proxy's 10 MiB request buffer.
// /api/media checks the pilot flag in its own handlers.
export const config = { matcher: "/((?!_next/static/|api/media$).*)" };

export function proxy(request: NextRequest) {
  const mode = pilotMode();
  if (mode === "owner") return;
  if (mode === "pilot") {
    const path = request.nextUrl.pathname;
    const read = request.method === "GET" || request.method === "HEAD";
    if (path === "/beta" && (read || request.method === "POST")) return;
    if (read && ["/api/live", "/api/ready", "/icon.svg"].includes(path)) return;
  }
  return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}
