import assert from "node:assert/strict";
import test from "node:test";
import { call, profile, setProvider } from "./harness";
import { publish } from "./webhook";

test("a permalink must resolve to a published post on the chosen profile", async () => {
  const { id: accountId } = await profile("501");
  await profile("502");
  process.env.MCP_ACCOUNT_IDS = accountId;
  const scope = { type: "permalink", permalink: "https://www.instagram.com/reel/example502/" };
  setProvider(url => {
    if (url.includes("/501/media?")) return Response.json({ data: [
      { id: "50177", permalink: "https://www.instagram.com/reel/example501/", timestamp: new Date().toISOString() },
    ] });
  });
  try {
    await assert.rejects(publish("501", { scope }), /ownership/i);
    const { flows } = await call("manage_flow", { action: "list", accountId });
    assert.equal(flows[0].active, null);
  } finally {
    delete process.env.MCP_ACCOUNT_IDS;
  }
});

test("preview and publication resolve a shared Reel link to the same media without retaining tracking parameters", async () => {
  const { id: accountId } = await profile("503");
  const scope = { type: "permalink", permalink: "https://instagram.com/reel/example503?igsh=tracking" };
  setProvider(url => {
    if (url.includes("/503/media?")) return Response.json({ data: [
      { id: "50377", permalink: "https://www.instagram.com/reel/example503/", timestamp: new Date().toISOString() },
    ] });
  });
  const flow = { ...await call("preview_flow", { accountId, sample: "direct" }), scope };
  const scenario = { mediaId: "50377", comment: "link" };
  const preview = await call("preview_flow", { accountId, scenario, flow });
  assert.equal(preview.winner?.id, "draft");
  const saved = await publish("503", { scope });
  assert.doesNotMatch(JSON.stringify(saved), /tracking/);
  assert.deepEqual(saved.active.scope, { type: "media", mediaId: "50377" });
  assert.equal((await call("preview_flow", { accountId, scenario })).winner?.id, saved.id);
  assert.equal((await call("preview_flow", { accountId, scenario: { ...scenario, mediaId: "999" } })).winner, null);
});
