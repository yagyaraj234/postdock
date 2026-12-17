import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { call } from "./harness";
import { comment, deliveries, eventually, message, publish, setReceipt, webhook } from "./webhook";

afterEach(() => { delete process.env.MCP_ACCOUNT_IDS; setReceipt(); });

function target({ accountId, id, revision, active }: Awaited<ReturnType<typeof publish>>) {
  return { accountId, id, revision, mediaId: active.scope.mediaId };
}

const preview = async (input: object) =>
  (await call("manage_flow", { action: "preview_misses", ...input })).recovery;

test("preview explains signed misses and excludes expired, served, uncertain and own comments without sending", async () => {
  const before = Date.now() - 60000;
  const flow = await publish("181");
  const other = await publish("182");
  process.env.MCP_ACCOUNT_IDS = flow.accountId;
  const input = target(flow);
  setReceipt(({ recipient, id }) => {
    if (recipient.comment_id === "4104") throw new DOMException("Timed out", "TimeoutError");
    return Response.json({ message_id: id });
  });
  await comment("181", "4101", "20111", "link private text", input.mediaId, before);
  await comment("181", "4102", "20112", "link", input.mediaId, before - 8 * 86400000);
  await comment("181", "4103", "20113");
  await comment("181", "4104", "20114");
  await comment("181", "4105", "181");
  await comment("182", "4101", "20111", "link", "18277", before);
  await eventually(async () => (await call("list_posts", { accountId: flow.accountId, status: "published" })).length === 1 &&
    (await call("list_posts", { accountId: flow.accountId, status: "failed" })).length === 1);
  const result = await preview(input);
  assert.deepEqual(result.eligible, ["4101"]);
  assert.deepEqual(result.excluded, { expired: 1, served: 1, uncertain: 1, self: 1 });
  assert.doesNotMatch(JSON.stringify(result), /20111|private text/);
  await assert.rejects(preview(target(other)), /outside MCP access/i);
  assert.equal((await call("list_posts", { accountId: flow.accountId })).length, 2);
});

const rerun = async (input: object, confirmation: string) =>
  (await call("manage_flow", { action: "recover_misses", ...input, confirmation })).recovery;

test("receipt after preview removes that participant and concurrent reviewed reruns start each remaining miss once", async () => {
  const before = Date.now() - 60000;
  const input = target(await publish("183"));
  for (const id of ["4201", "4202"]) await comment("183", id, "20" + id, "link", input.mediaId, before);
  const result = await preview(input);
  assert.deepEqual(result.eligible.sort(), ["4201", "4202"]);
  await comment("183", "4203", "204201");
  await eventually(async () => (await call("list_posts", { accountId: input.accountId, status: "published" })).length === 1);
  const attempts = await Promise.all([rerun(input, result.confirmation), rerun(input, result.confirmation)]);
  assert.deepEqual(attempts.flatMap(a => a.queued), ["4202"]);
  await comment("183", "4202", "204202");
  await eventually(async () => (await call("list_posts", { accountId: input.accountId, status: "published" })).length === 2);
  assert.deepEqual(deliveries.filter(d => d.profileId === "183").map(d => d.recipient.comment_id), ["4203", "4202"]);
});

test("a broader published flow requires renewed single-post review and resume never backfills", async () => {
  const before = Date.now() - 60000;
  const flow = await publish("184");
  const input = target(flow);
  await comment("184", "4301", "204301", "link", input.mediaId, before);
  await comment("184", "4302", "204302", "link", "18488", before);
  const result = await preview(input);
  const edit = async (action: string, revision: number, fields = {}) =>
    (await call("manage_flow", { accountId: flow.accountId, id: flow.id, action, revision, ...fields })).flows[0];
  const paused = await edit("pause", flow.revision);
  await assert.rejects(rerun(input, result.confirmation), /active flow/i);
  const resumed = await edit("resume", paused.revision);
  const saved = await edit("save", resumed.revision, { draft: { ...flow.draft, scope: { type: "profile" } }, name: flow.name });
  const published = await edit("publish", saved.revision);
  const current = { ...input, revision: published.revision };
  await assert.rejects(rerun(current, result.confirmation), /preview|target/i);
  await assert.rejects(preview({ ...current, mediaId: undefined }), /mediaId/);
  const again = await preview(current);
  assert.deepEqual(again.eligible, ["4301"]);
  await assert.rejects(rerun({ ...current, mediaId: "18488" }, again.confirmation), /preview/i);
  await comment("184", "4301", "204301");
  assert.deepEqual(await call("list_posts", { accountId: flow.accountId }), []);
});

test("preview respects STOP, keyword and thread filters, missing timestamps and public caps", async () => {
  const before = Date.now() - 60000;
  const input = target(await publish("185", {
    publicCap: 1, publicReplies: ["Thanks"], nodes: [{ id: "open", type: "end" }], edges: [],
  }));
  await comment("185", "4401", "901", "link", input.mediaId, before);
  await comment("185", "4402", "902", "link", input.mediaId, before);
  await comment("185", "4403", "903", "link", input.mediaId, before);
  await comment("185", "4404", "904", "thanks", input.mediaId, before);
  await message("185", "903", "stop-903", "STOP");
  const value = { id: "4405", from: { id: "905" }, text: "link", media: { id: input.mediaId }, parent_id: "4401" };
  await webhook({ id: "185", time: before, changes: [{ field: "comments", value }] });
  await webhook({ id: "185", changes: [{ field: "comments", value: { ...value, id: "4406" } }] });
  const result = await preview(input);
  assert.deepEqual(result.excluded, { opted_out: 1, no_match: 1, thread: 1, unknown_age: 1, public_cap: 1 });
  assert.deepEqual(result.eligible, ["4402"]);
  await message("185", "902", "stop-902", "STOP");
  const changed = await rerun(input, result.confirmation);
  assert.deepEqual(changed.queued, []);
  assert.deepEqual(changed.excluded, { opted_out: 1 });
});

test("a new matching comment while a rerun is queued suppresses the stale opener at dispatch", async () => {
  const before = Date.now() - 60000;
  const input = target(await publish("186"));
  await comment("186", "4501", "861", "link", input.mediaId, before);
  const result = await preview(input);
  // Hold simulated delivery receipts so both starts commit before the rerun reaches Instagram.
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  setReceipt(async ({ id }) => { await blocked; return Response.json({ message_id: id }); });
  try {
    for (const n of ["1", "2", "3", "4"]) await comment("186", "460" + n, "960" + n);
    await eventually(() => deliveries.filter(d => d.profileId === "186").length === 4);
    assert.deepEqual((await rerun(input, result.confirmation)).queued, ["4501"]);
    await comment("186", "4502", "861");
  } finally {
    release();
  }
  await eventually(async () => (await call("list_posts", { accountId: input.accountId }))
    .every((p: { status: string }) => ["published", "cancelled"].includes(p.status)));
  assert.deepEqual(deliveries.filter(d => d.profileId === "186" && d.recipient.comment_id?.startsWith("45"))
    .map(d => d.recipient.comment_id), ["4502"]);
});

test("an earlier direct-rule receipt prevents rerunning a different miss by the same participant", async () => {
  const input = target(await publish("187"));
  await call("save_rule", {
    accountId: input.accountId, mediaId: input.mediaId, requestId: crypto.randomUUID(),
    enabled: true, keyword: "direct", dm: "Direct response",
  });
  await comment("187", "4701", "871", "link", input.mediaId, Date.now() - 60000);
  await comment("187", "4702", "871", "direct");
  await eventually(async () => (await call("list_posts", { accountId: input.accountId, status: "published" })).length === 1);
  const result = await preview(input);
  assert.deepEqual(result.eligible, []);
  assert.deepEqual(result.excluded, { served: 2 });
});

test("keyword review suggests safe, common terms without exposing comment text or changing the rule", async () => {
  const input = target(await publish("188"));
  await comment("188", "4801", "881", "Jobs for ann@example.com?");
  const result = await preview(input);
  assert.deepEqual(result.suggestedKeywords, ["jobs"]);
  assert.doesNotMatch(JSON.stringify(result), /ann|example/);
  await comment("188", "4802", "882", "jobs");
  assert.deepEqual(await call("list_posts", { accountId: input.accountId }), []);
});

test("an untimed direct reply excludes only the served participant during review and dispatch", async () => {
  const input = target(await publish("189"));
  await call("save_rule", {
    accountId: input.accountId, mediaId: input.mediaId, requestId: crypto.randomUUID(),
    enabled: true, keyword: "direct", dm: "Direct response",
  });
  const before = Date.now() - 60000;
  await comment("189", "4901", "891", "link", input.mediaId, before);
  await comment("189", "4902", "892", "link", input.mediaId, before);
  await webhook({ id: "189", changes: [{ field: "comments", value: {
    id: "4903", from: { id: "891" }, media: { id: input.mediaId }, text: "direct",
  } }] });
  const published = () => call("list_posts", { accountId: input.accountId, status: "published" });
  await eventually(async () => (await published()).length === 1);
  const result = await preview(input);
  assert.deepEqual(result.eligible, ["4902"]);
  assert.deepEqual(result.excluded, { served: 1, unknown_age: 1 });
  assert.deepEqual((await rerun(input, result.confirmation)).queued, ["4902"]);
  await eventually(async () => (await published()).length === 2);
  assert.deepEqual(deliveries.filter(d => d.profileId === "189").map(d => d.recipient.comment_id), ["4903", "4902"]);
});

test("owned share replies after preview suppress served and uncertain participants only", async () => {
  const input = target(await publish("190"));
  await publish("190", {
    scope: { type: "share", mediaId: input.mediaId }, trigger: { type: "any_comment" },
    nodes: [{ id: "open", type: "message", text: "Shared offer" }], edges: [],
  });
  const before = Date.now() - 60000;
  for (const n of ["1", "2", "3"]) await comment("190", "500" + n, "900" + n, "link", input.mediaId, before);
  const review = await preview(input);
  assert.deepEqual(review.eligible.sort(), ["5001", "5002", "5003"]);
  setReceipt(({ recipient, id }) => {
    if (recipient.id === "9002") throw new DOMException("Timed out", "TimeoutError");
    return Response.json({ message_id: id });
  });
  await webhook({ id: "190", messaging: ["9001", "9002"].map(id => ({
    sender: { id }, recipient: { id: "190" }, timestamp: Date.now(),
    message: { mid: "shared-" + id, attachments: [{ type: "share", payload: { id: input.mediaId } }] },
  })) });
  const posts = (status: string) => call("list_posts", { accountId: input.accountId, status });
  await eventually(async () => (await posts("published")).length === 1 && (await posts("failed")).length === 1);
  const result = await rerun(input, review.confirmation);
  assert.deepEqual(result.queued, ["5003"]);
  assert.deepEqual(result.excluded, { served: 1, uncertain: 1 });
  await eventually(async () => (await posts("published")).length === 2);
  assert.deepEqual(deliveries.filter(d => d.profileId === "190" && d.recipient.comment_id)
    .map(d => d.recipient.comment_id), ["5003"]);
});
