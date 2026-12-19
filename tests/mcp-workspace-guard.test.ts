import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { resetDatabase, testDatabaseUrl } from "./database.mjs";

const target = process.env.TEST_DATABASE_URL;

test("legacy MCP closes for owner membership or a second workspace", { skip: !target }, async (t) => {
  process.env.DATABASE_URL = testDatabaseUrl(target).href;
  process.env.APP_URL = "http://localhost:3467";
  process.env.ACCOUNT_KEY = "e".repeat(64);
  process.env.MCP_TOKEN = randomUUID();
  const { db } = await import("../lib/db");
  const { createWorkspace, ensureLegacyWorkspace } = await import("../lib/workspace");
  const { authUsers, workspaceMembers } = await import("../lib/schema");
  const { assertSingleOwnerWorkspace, McpWorkspaceGuardError } = await import("../lib/mcp-workspace-guard");
  const { POST } = await import("../app/mcp/route");
  t.after(async () => {
    await resetDatabase(db.$client);
    await db.$client.end();
  });
  await resetDatabase(db.$client);

  const owner = await ensureLegacyWorkspace();
  await assertSingleOwnerWorkspace();
  const userId = randomUUID();
  await db.insert(authUsers).values({ id: userId, name: "Owner", email: "owner-auth@example.test" });
  await db.insert(workspaceMembers).values({ workspaceId: owner.id, userId });
  await assert.rejects(assertSingleOwnerWorkspace(), McpWorkspaceGuardError);
  await db.delete(workspaceMembers);
  await assertSingleOwnerWorkspace();

  await createWorkspace("Second workspace");
  await assert.rejects(assertSingleOwnerWorkspace(), McpWorkspaceGuardError);
  const response = await POST(new Request("http://localhost:3467/mcp", {
    method: "POST",
    headers: {
      authorization: "Bearer " + process.env.MCP_TOKEN,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  }));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /disabled until user-scoped workspace authorization/);
});
