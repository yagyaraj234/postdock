import { oauthIssuer, oauthScope } from "../../../lib/mcp-oauth";

export function GET() {
  const issuer = oauthIssuer();
  return Response.json({
    issuer,
    authorization_endpoint: issuer + "/oauth/authorize",
    token_endpoint: issuer + "/oauth/token",
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    authorization_response_iss_parameter_supported: true,
    scopes_supported: [oauthScope],
  });
}
