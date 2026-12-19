import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";

process.env.DATABASE_URL = "postgres://127.0.0.1:1/postdock_test";
process.env.MCP_TOKEN = randomUUID();
mock.module("../lib/mcp-workspace-guard", {
  namedExports: {
    assertSingleOwnerWorkspace: async () => {},
    McpWorkspaceGuardError: class McpWorkspaceGuardError extends Error {},
  },
});
const { POST } = await import("../app/mcp/route");

function request(name?: string, args = {}) {
  return POST(new Request("http://localhost:3467/mcp", {
    method: "POST",
    headers: {
      authorization: "Bearer " + process.env.MCP_TOKEN,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: name ? "tools/call" : "tools/list",
      params: name && { name, arguments: args },
    }),
  }));
}

test("only schedulers can recover or explicitly discard private media for their accounts", async () => {
  const accountId = randomUUID();
  const other = randomUUID();
  process.env.MCP_ACCOUNT_IDS = accountId;
  for (const scope of ["read", "draft", "schedule", "full"]) {
    process.env.MCP_SCOPE = scope;
    const { result: { tools } } = await (await request()).json();
    for (const [name, args] of [
      ["recover_post_media", { id: randomUUID(), revision: 1, requestId: randomUUID() }],
      ["discard_media_upload", { mediaUploadToken: "not-a-token" }],
    ] as const) {
      const available = scope === "schedule" || scope === "full";
      assert.equal(tools.some((tool: { name: string }) => tool.name === name), available);
      if (!available) continue;
      const { result } = await (await request(name, { ...args, accountId: other })).json();
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /outside MCP access/);
    }
  }
});
