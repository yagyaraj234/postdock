import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { call, profile } from "./harness";

const scenario = { mediaId: "123", comment: "Please send JOBS" };

test("a matching post beats a newer profile rule and excludes other profiles", async () => {
  const { id: accountId } = await profile("201");
  const other = await profile("202");
  const rule = { accountId, keyword: "jobs", enabled: true, mediaId: scenario.mediaId };
  const post = await call("save_rule", { ...rule, requestId: randomUUID(), dm: "Post offer" });
  const broad = await call("save_rule", {
    accountId, keyword: "*", enabled: true, profileWide: true, requestId: randomUUID(), dm: "General offer",
  });
  await call("save_rule", { ...rule, accountId: other.id, requestId: randomUUID(), dm: "Other account" });
  const preview = await call("preview_flow", { accountId, scenario });
  assert.equal(preview.winner.id, post.id);
  assert.deepEqual(preview.steps.map((s: { text: string }) => s.text), ["Post offer"]);
  assert.equal(preview.skipped.length, 1);
  assert.equal(preview.skipped[0].id, broad.id);
  assert.match(preview.skipped[0].reason, /media/i);
});

async function strictFlow(accountId: string) {
  const sample = await call("preview_flow", { accountId, sample: "conversation" });
  return {
    ...sample, scope: { type: "profile" },
    nodes: [...sample.nodes, { id: "check", type: "follow", strict: true },
      { id: "prompt", type: "message", text: "Follow first." }, { id: "stop", type: "end" }],
    edges: [
      sample.edges[0], { from: "response", exit: "reply", to: "check" },
      { from: "check", exit: "yes", to: "offer" },
      { from: "check", exit: "no", to: "prompt" },
      { from: "check", exit: "unknown", to: "stop" },
    ],
  };
}

test("strict mode holds an unknown follow after a reply until the simulated window expires", async () => {
  const { id: accountId } = await profile("203");
  const flow = await strictFlow(accountId);
  const preview = await call("preview_flow", { accountId, flow, scenario: { ...scenario, events: [
    { type: "reply" }, { type: "follow", state: "unknown" }, { type: "expire", minute: 1440 },
  ] } });
  assert.equal(preview.winner.id, "draft");
  assert.match(preview.steps.at(-2).text, /unknown.*wait/i);
  assert.equal(preview.steps.at(-1).type, "expired");
  assert.equal(preview.steps.at(-1).minute, 1440);
  assert.doesNotMatch(JSON.stringify(preview), /example.com|Follow first/);
});

test("clicks never unlock a message and only a fresh yes after a reply can release the offer", async () => {
  const { id: accountId } = await profile("204");
  const flow = await strictFlow(accountId);
  const preview = await call("preview_flow", { accountId, flow, scenario: { ...scenario, events: [
    { type: "click" }, { type: "follow", state: "yes" }, { type: "reply", minute: 5 },
    { type: "follow", state: "no" }, { type: "follow", state: "no" },
    { type: "follow", state: "yes", minute: 10 }, { type: "click", minute: 11 },
  ] } });
  const steps: { text: string; type: string; minute: number }[] = preview.steps;
  assert.deepEqual(steps.filter(s => s.type === "dm").map(s => [s.text, s.minute]), [
    ["Reply to get the link.", 0], ["Follow first.\nProfile: https://www.instagram.com/user204/", 5], ["Here is the link.\nOpen: https://example.com", 10],
  ]);
  assert.match(steps[2].text, /click.*reply/i);
  assert.equal(steps.at(-1)?.type, "click");
});

test("only enabled published versions compete, with no disclosure of newer private drafts", async () => {
  const { id: accountId } = await profile("205");
  const manage = async (action: string, input: object) => (await call("manage_flow", { accountId, action, ...input })).flows[0];
  const draft = { ...await call("preview_flow", { accountId, sample: "direct" }), scope: { type: "profile" } };
  const name = "Welcome";
  const { id, revision } = await manage("save", { name, draft, requestId: randomUUID() });
  const active = await manage("publish", { id, revision });
  const edited = await manage("save", {
    name, id, revision: active.revision, draft: { ...draft, nodes: [{ ...draft.nodes[0], text: "Secret" }] },
  });
  const preview = () => call("preview_flow", { accountId, scenario });
  const result = await preview();
  assert.equal(result.winner?.versionId, active.activeVersionId);
  assert.equal(result.steps[0].text, "Thanks for your comment!");
  assert.doesNotMatch(JSON.stringify(result), /Secret/);
  await manage("pause", { id, revision: edited.revision });
  assert.equal((await preview()).winner, null);
});

test("a late positive check cannot release an expired offer or move time backwards", async () => {
  const { id: accountId } = await profile("206");
  const flow = await strictFlow(accountId);
  const check = (minute: number) => call("preview_flow", { accountId, flow, scenario: {
    ...scenario, events: [{ type: "reply", minute: 10 }, { type: "follow", state: "yes", minute }],
  } });
  const expired = await check(1450);
  assert.equal(expired.steps.at(-1).type, "expired");
  assert.doesNotMatch(JSON.stringify(expired), /example.com/);
  await assert.rejects(check(9), /order|backward/i);
});

test("scenario grants reject cross-account drafts, blocked accounts and read-only clients", async () => {
  const { id: accountId } = await profile("207");
  const { id: other } = await profile("208");
  const flow = await strictFlow(other);
  process.env.MCP_ACCOUNT_IDS = accountId;
  try {
    await assert.rejects(call("preview_flow", { accountId, flow, scenario }), /account/i);
    await assert.rejects(call("preview_flow", { accountId: other, scenario }), /outside MCP/i);
    process.env.MCP_SCOPE = "read";
    await assert.rejects(call("preview_flow", { accountId, scenario }), /not found/i);
  } finally {
    process.env.MCP_SCOPE = "full";
    delete process.env.MCP_ACCOUNT_IDS;
  }
});

test("an edited trigger replaces its own published version, letting the profile fallback win", async () => {
  const { id: accountId } = await profile("209");
  const mediaId = "20977";
  const fallback = await call("save_rule", {
    accountId, requestId: randomUUID(), profileWide: true, keyword: "*", dm: "Fallback", enabled: true,
  });
  const draft = { ...await call("preview_flow", { accountId, sample: "direct" }), scope: { type: "media", mediaId } };
  const { flows: [{ id, revision }] } = await call("manage_flow", {
    action: "save", name: "Edited", draft, accountId, requestId: randomUUID(),
  });
  await call("manage_flow", { action: "publish", id, revision, accountId });
  const input = { accountId, scenario: { ...scenario, mediaId } };
  assert.equal((await call("preview_flow", input)).winner.id, id);
  const flow = { ...draft, trigger: { type: "keywords", keywords: ["guide"] } };
  const result = await call("preview_flow", { ...input, flowId: id, flow });
  assert.equal(result.winner.id, fallback.id);
  assert.equal(result.steps[0].text, "Fallback");
  assert.equal((await call("preview_flow", input)).winner.id, id);
  await assert.rejects(call("preview_flow", { ...input, flowId: fallback.id, flow }), /unavailable/i);
});

test("rotating public copy is labelled as one possible reply", async () => {
  const { id: accountId } = await profile("210");
  const draft = await call("preview_flow", { accountId, sample: "direct" });
  const flow = { ...draft, scope: { type: "profile" }, publicReplies: ["Thanks", "Sent"] };
  const preview = await call("preview_flow", { accountId, flow, scenario });
  assert.equal(preview.steps[1].text, "Thanks");
  assert.equal(preview.steps[1].note, "One possible public reply (1 of 2).");
});
