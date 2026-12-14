import {
  codexClient,
  oauthError,
  oauthForm,
  oauthHeaders,
  oauthIssuer,
  revokeMcpToken,
} from "../../../lib/mcp-oauth";

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== oauthIssuer()) return oauthError("invalid_request", 403);
  const form = await oauthForm(request);
  const token = form?.get("token");
  if (!token || form?.get("client_id") !== codexClient) return oauthError("invalid_request");
  if (/^pd[ar]_[A-Za-z0-9_-]{43}$/.test(token)) await revokeMcpToken(token);
  return new Response(null, { headers: oauthHeaders });
}
