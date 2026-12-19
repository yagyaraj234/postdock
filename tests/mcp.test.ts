import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { mock } from "node:test";

process.env.DATABASE_URL = "postgres://127.0.0.1:1/postdock_test";
process.env.MCP_TOKEN = randomUUID();
const r2Environment = {
  AWS_ENDPOINT_URL_S3: "http://127.0.0.1:1",
  AWS_ACCESS_KEY_ID: "fixture-access-key",
  AWS_SECRET_ACCESS_KEY: "fixture-secret-key",
  AWS_REGION: "auto",
  STORAGE_BUCKET: "uploads",
};
const disableR2 = () => Object.assign(process.env, Object.fromEntries(Object.keys(r2Environment).map((key) => [key, ""])));
disableR2();
mock.module("../lib/mcp-workspace-guard", {
  namedExports: {
    assertSingleOwnerWorkspace: async () => {},
    McpWorkspaceGuardError: class McpWorkspaceGuardError extends Error {},
  },
});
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

test("social writes require explicit social OAuth consent and full deployment permission", async (t) => {
  process.env.MCP_ACCOUNT_IDS = accountId;
  const grant = { scope: "schedule_and_manage_social" };
  t.mock.method(db, "select", () => ({from: () => ({where: () => [grant]})}));
  const token = "pda_" + "a".repeat(43);
  for (const scope of ["read", "schedule", "schedule_with_replies", "schedule_and_manage_replies", "schedule_and_manage_social"]) {
    grant.scope = scope;
    for (const limit of ["schedule", "full"]) {
      process.env.MCP_SCOPE = limit;
      const response = await request(undefined, {}, token);
      assert.equal(response.status, 200);
      const {result} = await response.json();
      const names = result.tools.map((tool: {name:string}) => tool.name);
      for (const action of ["reply_social", "send_social_dm", "save_social_rule"]) {
        assert.equal(names.includes(action), scope === "schedule_and_manage_social" && limit === "full");
      }
      if (scope === "schedule_and_manage_social") assert.equal(names.includes("manage_flow"), false);
    }
  }
  const {result} = await (await request("send_social_dm",{accountId:other,postId:other,parentId:"comment",text:"hello"},token)).json();
  assert.match(result.content[0].text,/outside MCP access/);
});

test("restricted MCP advertises and accepts only permitted actions", async () => {
  delete process.env.MCP_ACCOUNT_IDS;
  const reads = ["list_accounts", "list_instagram_media", "list_posts", "list_rules", "list_social_engagement", "list_social_rules"];
  for (const scope of ["read", "draft", "schedule"]) {
    process.env.MCP_SCOPE = scope;
    const { result } = await (await request()).json();
    const names = result.tools.map((tool: { name: string }) => tool.name).sort();
    assert.deepEqual(names, scope === "schedule" ? ["cancel_post", "discard_media_upload", ...reads, "reconcile_instagram_publish", "recover_post_media", "save_post"] : scope === "draft" ? [...reads, "save_post"] : reads);
    await assert.rejects(call("disconnect_account", { id: accountId }), /not found/);
    if (scope === "read") {
      await assert.rejects(call("save_post", draft), /not found/);
      continue;
    }
    const { inputSchema } = result.tools.find(({ name }: { name: string }) => name === "save_post");
    assert.deepEqual(Object.keys(inputSchema.properties).sort(), [
      "accountId", "action", "body", "channel", "coverUploadToken", "coverUrl", "isAiGenerated", "isTrialReel",
      "kind", "mediaUploadToken", "mediaUploadTokens", "mediaUrl", "mediaUrls", "providerOptions", "requestId", "scheduledAt",
      ...(scope === "schedule" ? ["id", "revision"] : []),
    ].sort());
    assert.equal(inputSchema.additionalProperties, false);
    await assert.rejects(call("save_post", { ...draft, unexpected: true }), /Unrecognized/);
    await assert.rejects(call("save_post", { ...draft, action: "publish" }), /action/);
    if (scope === "draft") {
      await assert.rejects(call("save_post", { ...draft, id: other, revision: 1 }), /Unrecognized/);
      await assert.rejects(call("cancel_post", { id: other, revision: 1, accountId }), /not found/);
    } else {
      await assert.rejects(call("save_post", { id: other, revision: 1, body: "Updated" }), /current account/);
      await assert.rejects(call("cancel_post", { id: other, revision: 1 }), /accountId/);
    }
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
  for (const name of ["list_posts", "list_instagram_media", "save_post", "cancel_post"]) {
    await assert.rejects(call(name, name === "cancel_post"
      ? { id: other, revision: 1, accountId: other } : { ...draft, accountId: other }), /outside MCP access/);
  }

  const socialInput = { accountId: other, postId: other, parentId: "comment", text: "Reply", keyword: "link", reply: "Sent", enabled: false };
  for (const name of ["list_social_engagement", "list_social_rules", "reply_social", "send_social_dm", "save_social_rule"]) {
    await assert.rejects(call(name, socialInput), /outside MCP access/);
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

test("private Reel upload discovery requires configured R2 and scheduling permission", async (t) => {
  Object.assign(process.env, r2Environment);
  t.after(disableR2);
  delete process.env.MCP_ACCOUNT_IDS;
  for (const scope of ["read", "draft", "schedule", "full"]) {
    process.env.MCP_SCOPE = scope;
    const { result } = await (await request()).json();
    const tool = result.tools.find(({ name }: { name: string }) => name === "prepare_media_upload");
    if (scope === "read" || scope === "draft") assert.equal(tool, undefined);
    else assert.ok(tool?.inputSchema.required.includes("accountId"));
  }
  process.env.MCP_ACCOUNT_IDS = accountId;
  const upload = { accountId, contentType: "video/mp4", sizeBytes: 16 };
  await assert.rejects(call("prepare_media_upload", { ...upload, sizeBytes: 100 * 1024 * 1024 + 1 }));
  await assert.rejects(call("prepare_media_upload", { ...upload, accountId: other }), /outside MCP access/);
  await assert.rejects(call("prepare_media_upload", { ...upload, contentType: "image/png" }), /contentType/);
});
