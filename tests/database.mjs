import assert from "node:assert/strict";

const message = "Use a disposable local postdock_test database without URL parameters";

export function testDatabaseUrl(value) {
  assert.ok(value && URL.canParse(value) && !/[?#]/.test(value), message);
  const url = new URL(value);
  assert.ok(
    ["postgres:", "postgresql:"].includes(url.protocol) &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      url.pathname === "/postdock_test",
    message,
  );
  return url;
}

export async function resetDatabase(client) {
  await client.begin(async (sql) => {
    const [target] = await sql`select current_database() as name, host(inet_server_addr()) as host`;
    assert.ok(
      target.name === "postdock_test" && ["127.0.0.1", "::1"].includes(target.host),
      message,
    );
    await sql`truncate social_reply_events,social_reply_rules,form_exports,export_mappings,audience_answers,audience_segments,flow_events,flow_runs,flow_versions,flows,beta_codes,beta_sessions,beta_drafts,beta_users,beta_workspaces,mcp_oauth_refresh_tokens,mcp_oauth_grants,instagram_comments,r2_media_discards,posts,rule_requests,rules,accounts,workspace_members,workspaces,auth_email_limit,rate_limit,verification,"session","account","user"`;
  });
}
