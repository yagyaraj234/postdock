import { mcpResource, oauthIssuer, oauthScope } from "../../../../lib/mcp-oauth";

export function GET() {
  return Response.json({
    resource: mcpResource(),
    authorization_servers: [oauthIssuer()],
    bearer_methods_supported: ["header"],
    scopes_supported: [oauthScope],
  });
}
