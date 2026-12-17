import assert from "node:assert/strict";
import test from "node:test";
import { call, profile } from "./harness";

function offer(accountId: string, text: string) {
  return {
    version: 1, accountId, scope: { type: "media", mediaId: "10177" },
    trigger: { type: "keywords", keywords: ["jobs"] }, entry: "open",
    nodes: [{ id: "open", type: "message", text }], edges: [],
  };
}

async function manage(accountId: string, action: string, params = {}) {
  const { flows } = await call("manage_flow", { accountId, action, ...params });
  return flows[0];
}

test("editing a published flow saves a private draft until its reviewed revision is published", async () => {
  const { id: accountId } = await profile();
  const name = "Hyderabad";
  const v1 = offer(accountId, "Hiring");
  const v2 = offer(accountId, "More jobs");
  const { id, revision } = await manage(accountId, "save", { requestId: crypto.randomUUID(), name, draft: v1 });
  const first = await manage(accountId, "publish", { id, revision });
  assert.equal(first.enabled, true);
  await manage(accountId, "save", { id, revision: first.revision, name, draft: v2 });
  const saved = await manage(accountId, "list");
  assert.deepEqual(saved.draft, v2);
  assert.deepEqual(saved.active, v1);
  assert.equal(saved.activeVersionId, first.activeVersionId);
  const second = await manage(accountId, "publish", { id, revision: saved.revision });
  assert.notEqual(second.activeVersionId, first.activeVersionId);
  assert.deepEqual(second.active, v2);
});

test("two concurrent edits from the same revision produce one winner and a stale edit", async () => {
  const { id: accountId } = await profile("102");
  const draft = offer(accountId, "Hiring");
  const { id, revision } = await manage(accountId, "save", { requestId: crypto.randomUUID(), name: "Initial", draft });
  const edits = await Promise.allSettled(["First", "Second"].map((name) =>
    manage(accountId, "save", { id, revision, name, draft })));
  const winners = edits.filter((result) => result.status === "fulfilled");
  assert.equal(winners.length, 1);
  assert.match(edits.find((result) => result.status === "rejected")?.reason.message, /stale/i);
  assert.deepEqual(await manage(accountId, "list"), winners[0].value);
  await assert.rejects(manage(accountId, "publish", { id, revision }), /stale/i);
});

test("pause survives reload and draft edits while earlier offers and legacy rules stay intact", async () => {
  const { id: accountId } = await profile("103");
  const legacy = { accountId, mediaId: "456", keyword: "jobs", dm: "Direct", enabled: true, requestId: crypto.randomUUID() };
  const rule = await call("save_rule", legacy);
  const name = "Hiring";
  const draft = { ...offer(accountId, "Earlier"), scope: { type: "media", mediaId: "10377" } };
  const { id, revision } = await manage(accountId, "save", { requestId: crypto.randomUUID(), name, draft });
  const first = await manage(accountId, "publish", { id, revision });
  const paused = await manage(accountId, "pause", { id, revision: first.revision });
  await manage(accountId, "save", { id, revision: paused.revision, name, draft: { ...offer(accountId, "Replacement"), scope: draft.scope } });
  const reloaded = await manage(accountId, "list");
  assert.equal(reloaded.enabled, false);
  assert.deepEqual(reloaded.active, draft);
  assert.equal(reloaded.activeVersionId, first.activeVersionId);
  const published = await manage(accountId, "publish", { id, revision: reloaded.revision });
  assert.equal(published.enabled, false);
  const resumed = await manage(accountId, "resume", { id, revision: published.revision });
  assert.equal(resumed.enabled, true);
  assert.equal(resumed.activeVersionId, published.activeVersionId);
  assert.deepEqual(await call("save_rule", legacy), rule);
  assert.equal((await call("preview_flow", { accountId, ruleId: rule.id })).dm, "Direct");
});

test("scoped creation retries recover the current private draft without exposing another profile", async () => {
  const { id: accountId } = await profile("104");
  const { id: other } = await profile("105");
  const input = { requestId: crypto.randomUUID(), name: "Draft", draft: offer(accountId, "Private") };
  const first = await manage(accountId, "save", input);
  const edited = await manage(accountId, "save", { id: first.id, revision: first.revision,
    name: "Edited", draft: input.draft });
  process.env.MCP_ACCOUNT_IDS = accountId;
  try {
    assert.deepEqual(await manage(accountId, "save", input), edited);
    assert.ok(!("requestHash" in edited || "requestId" in edited));
    await assert.rejects(manage(accountId, "save", { ...input, name: "Replacement" }), /request ID/i);
    await assert.rejects(manage(other, "list"), /outside MCP/i);
    await assert.rejects(manage(accountId, "save", { ...input, draft: offer(other, "Other") }), /account/i);
    process.env.MCP_ACCOUNT_IDS = other;
    await assert.rejects(manage(other, "save", { ...input, draft: offer(other, "Other") }), /request ID/i);
    await assert.rejects(manage(other, "publish", { id: first.id, revision: edited.revision }), /stale/i);
    process.env.MCP_SCOPE = "schedule";
    await assert.rejects(manage(other, "list"), /not found/i);
  } finally {
    delete process.env.MCP_ACCOUNT_IDS;
    process.env.MCP_SCOPE = "full";
  }
});

test("publication checks target ownership and graph validity before activation", async () => {
  const { id: accountId } = await profile("106");
  const draft = { ...offer(accountId, "Wrong city"), scope: { type: "media", mediaId: "10177" } };
  const name = "Jobs";
  const { id, revision } = await manage(accountId, "save", { requestId: crypto.randomUUID(), name, draft });
  await assert.rejects(manage(accountId, "publish", { id, revision }), /ownership/i);
  const broken = await manage(accountId, "save", { id, revision, name, draft: {
    ...draft, edges: [{ from: "open", exit: "next", to: "missing" }],
  } });
  await assert.rejects(manage(accountId, "publish", { id, revision: broken.revision }), /open.*missing/i);
  assert.equal((await manage(accountId, "list")).activeVersionId, null);
});

test("strict flows need verified follow policy for both publication and resume", async () => {
  const { id: accountId } = await profile("107");
  const starter = await call("preview_flow", { accountId, sample: "conversation" });
  const draft = { ...starter, scope: { type: "profile" },
    nodes: [...starter.nodes, { id: "check", type: "follow", strict: true }, { id: "stop", type: "end" }],
    edges: [
      starter.edges[0], { from: "response", exit: "reply", to: "check" },
      { from: "check", exit: "yes", to: "offer" }, { from: "check", exit: "no", to: "stop" },
      { from: "check", exit: "unknown", to: "stop" },
    ],
  };
  const { id, revision } = await manage(accountId, "save", { requestId: crypto.randomUUID(), name: "Jobs", draft });
  try {
    delete process.env.POSTDOCK_SIMULATE_STRICT_POLICY;
    await assert.rejects(manage(accountId, "publish", { id, revision }), /strictPolicy/i);
    process.env.POSTDOCK_SIMULATE_STRICT_POLICY = "1";
    const published = await manage(accountId, "publish", { id, revision });
    const paused = await manage(accountId, "pause", { id, revision: published.revision });
    delete process.env.POSTDOCK_SIMULATE_STRICT_POLICY;
    await assert.rejects(manage(accountId, "resume", { id, revision: paused.revision }), /strictPolicy/i);
    assert.equal((await manage(accountId, "list")).enabled, false);
  } finally {
    process.env.POSTDOCK_SIMULATE_STRICT_POLICY = "1";
  }
});

test("disconnect pauses starts and reconnect requires explicit approval", async () => {
  const { id: accountId } = await profile("108");
  const draft = { ...offer(accountId, "Hiring"), scope: { type: "profile" } };
  const { id, revision } = await manage(accountId, "save", { requestId: crypto.randomUUID(), name: "Jobs", draft });
  await assert.rejects(manage(accountId, "resume", { id, revision }), /publish/i);
  const active = await manage(accountId, "publish", { id, revision });
  await call("disconnect_account", { id: accountId });
  const paused = await manage(accountId, "list");
  assert.equal(paused.enabled, false);
  await assert.rejects(manage(accountId, "resume", { id, revision: paused.revision }), /active account/i);
  await profile("108");
  assert.equal((await manage(accountId, "list")).enabled, false);
  await assert.rejects(manage(accountId, "resume", { id, revision: active.revision }), /stale/i);
});

test("a draft without a published version cannot claim to be paused", async () => {
  const { id: accountId } = await profile("109");
  const draft = offer(accountId, "Upcoming");
  const saved = await manage(accountId, "save", { requestId: crypto.randomUUID(), name: "Jobs", draft });
  await assert.rejects(manage(accountId, "pause", { id: saved.id, revision: saved.revision }), /publish/i);
  assert.deepEqual(await manage(accountId, "list"), saved);
});
