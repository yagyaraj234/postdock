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

test("MCP exposes destination-specific post options", async () => {
  const response = await POST(new Request("http://localhost/mcp", {
    method: "POST",
    headers: { authorization: "Bearer " + process.env.MCP_TOKEN, accept: "application/json, text/event-stream", "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  }));
  const { result } = await response.json();
  assert.ok(result.tools.some((tool: {inputSchema: {properties: Record<string, unknown>}}) =>
    tool.inputSchema.properties.providerOptions));
});
