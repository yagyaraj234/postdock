import {
  exchangeMcpToken,
  exchangeSchema,
  mcpResource,
  oauthError,
  oauthForm,
  oauthHeaders,
  oauthIssuer,
} from "../../../lib/mcp-oauth";

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== oauthIssuer()) return oauthError("invalid_request", 403);
  const form = await oauthForm(request);
  if (!form) return oauthError("invalid_request");
  if (!["authorization_code", "refresh_token"].includes(form.get("grant_type") ?? ""))
    return oauthError("unsupported_grant_type");
  const exchange = exchangeSchema.safeParse(Object.fromEntries(form));
  if (!exchange.success) return oauthError("invalid_request");
  if (exchange.data.resource !== mcpResource()) return oauthError("invalid_target");
  const token = await exchangeMcpToken(exchange.data);
  return token ? Response.json(token, { headers: oauthHeaders }) : oauthError("invalid_grant");
}
