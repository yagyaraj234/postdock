import assert from "node:assert/strict";
import test from "node:test";
import { call, profile } from "./harness";

async function manage(accountId: string, action: string, fields = {}) {
  return (await call("manage_flow", { accountId, action, ...fields })).flows[0];
}

function ref({ id, revision }: { id: string; revision: number }) {
  return { id, revision };
}

async function create(accountId: string, mediaId: string) {
  return manage(accountId, "save", {
    requestId: crypto.randomUUID(), name: "Hyderabad",
    draft: {
      accountId, version: 1, scope: { type: "media", mediaId },
      trigger: { type: "any_comment" }, publicReplies: ["See hyd.example/offers"],
      entry: "open", edges: [], nodes: [{
        id: "open", type: "message", text: "Visit https://hyd.example",
        links: [{ label: "Jobs", url: "https://hyd.example/jobs" }],
      }],
    },
  });
}

test("Hyderabad to Bangalore copy needs a new post and review of every destination", async () => {
  const { id: source } = await profile("201");
  const { id: dest } = await profile("202");
  const live = await manage(source, "publish", ref(await create(source, "20177")));
  const fields = { ...ref(live), destinationId: dest, name: "Bangalore", requestId: crypto.randomUUID() };
  const copy = await manage(source, "copy", fields);
  assert.notEqual(copy.id, live.id);
  assert.equal(copy.enabled, false);
  assert.equal(copy.activeVersionId, null);
  assert.equal(copy.draft.accountId, dest);
  assert.deepEqual(copy.draft.scope, { type: "unset" });
  assert.doesNotMatch(JSON.stringify(copy), /hyd\.example|20177/);
  assert.equal(copy.draft.nodes[0].links[0].label, "Jobs");
  assert.deepEqual(await manage(source, "copy", fields), copy);
  await assert.rejects(manage(dest, "publish", ref(copy)), /target|review/i);
  await assert.rejects(manage(dest, "review", ref(copy)), /target/i);
  const draft = { ...copy.draft, scope: { type: "media", mediaId: "20277" }, publicReplies: ["Sent"],
    nodes: [{ ...copy.draft.nodes[0], text: "Visit blr.example", links: [{ label: "Jobs", url: "https://blr.example" }] }] };
  const saved = await manage(dest, "save", { ...ref(copy), name: fields.name, draft });
  await assert.rejects(manage(dest, "publish", ref(saved)), /review/i);
  const reviewed = await manage(dest, "review", ref(saved));
  const published = await manage(dest, "publish", ref(reviewed));
  assert.deepEqual(published.active, draft);
  assert.equal(published.enabled, true);
  assert.deepEqual(await manage(source, "list"), live);
});

test("only grants covering both profiles can copy, and a later edit invalidates link review", async () => {
  const { id: source } = await profile("203");
  const { id: dest } = await profile("204");
  const first = await create(source, "20377");
  const fields = { ...ref(first), destinationId: dest, name: "Copy", requestId: crypto.randomUUID() };
  try {
    for (const allowed of [source, dest]) {
      process.env.MCP_ACCOUNT_IDS = allowed;
      await assert.rejects(manage(source, "copy", fields), /outside MCP/i);
    }
  } finally {
    delete process.env.MCP_ACCOUNT_IDS;
  }
  const copy = await manage(source, "copy", fields);
  const save = (previous: typeof copy, scope: object) => manage(dest, "save", { ...ref(previous), name: fields.name,
    draft: { ...copy.draft, scope, publicReplies: [], nodes: [{ id: "open", type: "message", text: "https://blr.example" }] } });
  const broad = await save(copy, { type: "profile" });
  await assert.rejects(manage(dest, "review", ref(broad)), /target/i);
  const wrong = await save(broad, first.draft.scope);
  await assert.rejects(manage(dest, "review", ref(wrong)), /ownership/i);
  const saved = await save(wrong, { type: "media", mediaId: "20477" });
  const reviewed = await manage(dest, "review", ref(saved));
  await assert.rejects(manage(dest, "review", ref(saved)), /stale/i);
  const edited = await save(reviewed, { type: "profile" });
  await assert.rejects(manage(dest, "publish", ref(edited)), /review/i);
});

test("archive preserves the published offer and draft, restore leaves starts disabled", async () => {
  const { id: accountId } = await profile("205");
  const live = await manage(accountId, "publish", ref(await create(accountId, "20577")));
  const saved = await manage(accountId, "save", { ...ref(live), name: "Next",
    draft: { ...live.draft, publicReplies: ["Coming soon"] } });
  await assert.rejects(manage(accountId, "archive", ref(live)), /stale/i);
  const archived = await manage(accountId, "archive", ref(saved));
  assert.ok(archived.archivedAt);
  assert.equal(archived.enabled, false);
  assert.deepEqual(await manage(accountId, "list"), archived);
  await assert.rejects(manage(accountId, "resume", ref(archived)), /stale/i);
  await assert.rejects(manage(accountId, "publish", ref(archived)), /stale/i);
  await assert.rejects(manage(accountId, "restore", ref(saved)), /stale/i);
  const restored = await manage(accountId, "restore", ref(archived));
  assert.equal(restored.enabled, false);
  assert.equal(restored.archivedAt, null);
  assert.equal(restored.activeVersionId, live.activeVersionId);
  assert.deepEqual(restored.active, live.active);
  assert.deepEqual(restored.draft, saved.draft);
  assert.deepEqual((await call("list_posts", { accountId })), []);
});

test("copying a conversation strips reminder and recovery destinations even on a private draft", async () => {
  const { id: source } = await profile("206");
  const { id: destinationId } = await profile("207");
  const draft = await call("preview_flow", { accountId: source, sample: "conversation" });
  draft.recovery = { keyword: "JOBS", text: "DM JOBS https://hyd.example/jobs" };
  draft.reminders = { unclickedLink: { delayMinutes: 5, text: "Apply now https://hyd.example/jobs" } };
  const saved = await manage(source, "save", { draft, name: "Hyd", requestId: crypto.randomUUID() });
  const copy = await manage(source, "copy", { ...ref(saved), destinationId, name: "Blr", requestId: crypto.randomUUID() });
  assert.equal(copy.draft.reminders.unclickedLink.text, "Apply now");
  assert.deepEqual(copy.draft.recovery, { keyword: "JOBS", text: "DM JOBS" });
});

test("a retried copy returns the original destination draft after the source changes", async () => {
  const { id: source } = await profile("208");
  const { id: destinationId } = await profile("209");
  const first = await create(source, "20877");
  const fields = { ...ref(first), destinationId, name: "Bangalore", requestId: crypto.randomUUID() };
  const copy = await manage(source, "copy", fields);
  await manage(source, "save", { ...ref(first), name: "New offer", draft: first.draft });
  const edited = await manage(destinationId, "save", { ...ref(copy), name: "Reviewed offer", draft: copy.draft });
  assert.deepEqual(await manage(source, "copy", fields), edited);
  assert.deepEqual((await call("manage_flow", { accountId: destinationId, action: "list" })).flows, [edited]);
  await assert.rejects(manage(source, "copy", { ...fields, requestId: crypto.randomUUID() }), /stale/i);
});
