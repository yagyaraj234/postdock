import {
  exchangeMcpCode,
  exchangeSchema,
  mcpResource,
  oauthError,
  oauthHeaders,
  oauthIssuer,
} from "../../../lib/mcp-oauth";

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== oauthIssuer()) return oauthError("invalid_request", 403);
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("content-type") ?? "") ||
    !request.body) return oauthError("invalid_request");

  let remaining = 8192;
  const bytes = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, stream) {
      remaining -= chunk.byteLength;
      if (remaining < 0) throw new Error("OAuth request too large.");
      stream.enqueue(chunk);
    },
  }));
  const body = await new Response(bytes).text().catch(() => null);
  if (body === null) return oauthError("invalid_request");
  const form = new URLSearchParams(body);
  if ([...form.keys()].some((key) => form.getAll(key).length !== 1))
    return oauthError("invalid_request");
  if (form.get("grant_type") !== "authorization_code") return oauthError("unsupported_grant_type");
  const exchange = exchangeSchema.safeParse(Object.fromEntries(form));
  if (!exchange.success) return oauthError("invalid_request");
  if (exchange.data.resource !== mcpResource()) return oauthError("invalid_target");
  const token = await exchangeMcpCode(exchange.data);
  return token ? Response.json(token, { headers: oauthHeaders }) : oauthError("invalid_grant");
}
