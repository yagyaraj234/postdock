import { resolveOffer } from "../../../lib/flow-clicks";

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { headers } = request;
  const scanner = request.method !== "GET" || /bot|crawler|spider|facebookexternalhit|preview|scanner/i.test(headers.get("user-agent") ?? "")
    || /prefetch|prerender/i.test([headers.get("purpose"), headers.get("sec-purpose")].join(" "));
  const location = await resolveOffer((await params).token, !scanner);
  const response = new Headers({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
  if (location) response.set("Location", location);
  return new Response(null, { status: location ? 302 : 404, headers: response });
}
