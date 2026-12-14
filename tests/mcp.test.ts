import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";

process.env.DATABASE_URL = "postgres://127.0.0.1:1/postdock_test";
process.env.MCP_TOKEN = randomUUID();
const { POST } = await import("../app/mcp/route");
const { db } = await import("../lib/db");

const accountId = randomUUID();
const other = randomUUID();
const draft = { action: "draft", channel: "linkedin", kind: "text", body: "Post", accountId };
function request(name?: string, args = {}, token = process.env.MCP_TOKEN) {
  return POST(new Request("http://localhost:3467/mcp", {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: name ? "tools/call" : "tools/list",
      params: name && { name, arguments: args },
    }),
  }));
}
async function call(name: string, args = {}) {
  const { result } = await (await request(name, args)).json();
  if (result.isError) throw Error(result.content[0].text);
  return JSON.parse(result.content[0].text);
}

test("MCP rejects malformed permissions instead of falling back to full access", async () => {
  for (const value of ["", "write"]) {
    process.env.MCP_SCOPE = value;
    assert.equal((await request()).status, 403);
  }
  delete process.env.MCP_SCOPE;
  for (const value of ["", accountId + ",", "broken"]) {
    process.env.MCP_ACCOUNT_IDS = value;
    assert.equal((await request()).status, 403);
  }
});

test("MCP rejects an OAuth grant with an unexpected stored scope", async (t) => {
  delete process.env.MCP_ACCOUNT_IDS;
  process.env.MCP_SCOPE = "full";
  t.mock.method(db, "select", () => ({
    from: () => ({ where: () => [{ scope: "full" }] }),
  }));

  assert.equal((await request(undefined, {}, "pda_" + "a".repeat(43))).status, 401);
});

test("restricted MCP advertises and accepts only permitted actions", async () => {
  delete process.env.MCP_ACCOUNT_IDS;
  const reads = ["list_accounts", "list_instagram_media", "list_posts", "list_rules"];
  for (const scope of ["read", "draft", "schedule"]) {
    process.env.MCP_SCOPE = scope;
    const { result } = await (await request()).json();
    const names = result.tools.map((tool: { name: string }) => tool.name).sort();
    assert.deepEqual(names, scope === "read" ? reads : [...reads, "save_post"]);
    await assert.rejects(call("disconnect_account", { id: accountId }), /not found/);
    if (scope === "read") {
      await assert.rejects(call("save_post", draft), /not found/);
      continue;
    }
    await assert.rejects(call("save_post", { ...draft, action: "publish" }), /action/);
    await assert.rejects(call("save_post", { ...draft, id: other, revision: 1 }), /Unrecognized/);
    await assert.rejects(call("save_post", { ...draft, automation: {} }), /Unrecognized/);
    await assert.rejects(call("save_post", { ...draft, action: "schedule" }),
      scope === "draft" ? /action/ : /requestId/);
  }
});

test("MCP account restrictions cover listings, writes and replies to replayed requests", async (t) => {
  process.env.MCP_SCOPE = "full";
  process.env.MCP_ACCOUNT_IDS = accountId.toUpperCase();
  await assert.rejects(call("delete_rule", { id: other }), /not found/);
  await assert.rejects(call("list_posts"), /accountId/);
  for (const name of ["list_posts", "list_instagram_media", "save_post"]) {
    await assert.rejects(call(name, { ...draft, accountId: other }), /outside MCP access/);
  }

  const requestHash = createHash("sha256")
    .update(JSON.stringify(["draft", accountId, "linkedin", "text", "Post", null, null]))
    .digest("hex");
  const rows = [{ id: accountId, accountId }, { id: other, accountId: other }];
  const moved = { accountId, requestHash };
  t.mock.method(db, "select", () => ({
    from: () => ({ orderBy: () => rows, where: () => [moved] }),
  }));
  for (const name of ["list_accounts", "list_rules"]) {
    assert.deepEqual(await call(name), [rows[0]]);
  }
  const retry = { ...draft, requestId: randomUUID() };
  assert.deepEqual(await call("save_post", retry), moved);
  moved.accountId = other;
  await assert.rejects(call("save_post", retry), /outside MCP access/);
});
