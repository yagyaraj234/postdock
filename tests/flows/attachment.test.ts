import assert from "node:assert/strict";
import test from "node:test";
import { call, profile, setProvider } from "./harness";
import { comment, eventually, message, publish, webhook } from "./webhook";

const offer = (id: string) => publish(id, { scope: { type: "attachment" } });
function plan({ accountId, activeVersionId }: { accountId: string; activeVersionId: string }, kind = "image") {
  return {
    accountId, channel: "instagram", kind, body: "Jobs", requestId: crypto.randomUUID(),
    mediaUrl: kind === "video" ? "https://example.test/reel.mp4" : "https://example.test/image.jpg",
    action: "schedule",
    scheduledAt: new Date(Date.now() + 3600000).toISOString(),
    automation: { enabled: true, flowVersionId: activeVersionId },
  };
}

test("a reviewed flow stays inert on draft, persists on same-account edits and clears explicitly", async () => {
  const post = plan(await offer("321"));
  const { accountId, scheduledAt } = post;
  const draft = await call("save_post", { ...post, action: "draft", scheduledAt: undefined });
  assert.equal(draft.status, "draft");
  assert.equal(draft.automation.state, "pending");
  const edit = { id: draft.id, revision: draft.revision, accountId };
  const scheduled = await call("save_post", { ...edit, action: "schedule", scheduledAt });
  assert.deepEqual(scheduled.automation, draft.automation);
  await assert.rejects(call("save_post", { ...edit, automation: null }), /changed/i);
  const back = await call("save_post", { ...edit, revision: scheduled.revision, action: "draft" });
  assert.deepEqual(back.automation, draft.automation);
  const cleared = await call("save_post", { ...edit, revision: back.revision, automation: null });
  assert.equal(cleared.automation, null);
});

test("rescheduling a draft with a flow requires a reply grant and an unchanged profile", async () => {
  const post = plan(await offer("322"));
  const { id: other } = await profile("323");
  const draft = await call("save_post", { ...post, action: "draft", scheduledAt: undefined });
  const edit = { id: draft.id, revision: draft.revision, accountId: post.accountId, action: "schedule", scheduledAt: post.scheduledAt };
  process.env.MCP_SCOPE = "schedule";
  try {
    await assert.rejects(call("save_post", edit), /approval/i);
  } finally {
    process.env.MCP_SCOPE = "full";
  }
  await assert.rejects(call("save_post", { ...edit, accountId: other, mediaUrl: post.mediaUrl }), /review/i);
  await assert.rejects(call("save_post", { ...edit, accountId: other, mediaUrl: post.mediaUrl, automation: post.automation }), /review/i);
  assert.equal((await call("save_post", { ...edit, accountId: other, mediaUrl: post.mediaUrl, automation: null })).automation, null);
});

test("a caption edit cannot silently restore attachment approval invalidated by a pause", async () => {
  const { accountId, id, revision, activeVersionId } = await offer("324");
  const post = plan({ accountId, activeVersionId });
  const scheduled = await call("save_post", post);
  const { flows: [paused] } = await call("manage_flow", { accountId, action: "pause", id, revision });
  await call("manage_flow", { accountId, action: "resume", id, revision: paused.revision });
  const edit = { id: scheduled.id, revision: scheduled.revision, body: "Edited" };
  await assert.rejects(call("save_post", edit), /review/i);
  assert.equal((await call("save_post", { ...edit, automation: post.automation })).automation.state, "pending");
});

async function dispatch(id: string, kind = "image") {
  const flow = await offer(id);
  const { accountId } = flow;
  const receipt = Promise.withResolvers<Response>();
  const comments: string[] = [];
  setProvider((url, init) => {
    if (url.endsWith("/messages")) {
      comments.push(JSON.parse(String(init.body)).recipient.comment_id);
      return Response.json({ message_id: crypto.randomUUID() });
    }
    if (url.endsWith("/media")) return Response.json({ id: id + "55" });
    if (url.endsWith("?fields=status_code")) return Response.json({ status_code: "FINISHED" });
    if (url.endsWith("/media_publish")) return receipt.promise;
  });
  const post = await call("save_post", { ...plan(flow, kind), action: "publish", scheduledAt: undefined });
  const read = async () => (await call("list_posts", { accountId })).find((p: { id: string }) => p.id === post.id);
  await eventually(async () => (await read()).status === "sending");
  const mediaId = id + "77";
  async function confirm() {
    receipt.resolve(Response.json({ id: mediaId }));
    await eventually(async () => (await read()).status === "published");
    const published = await read();
    assert.equal(published.remoteId, mediaId);
    return published.automation.state;
  }
  return { flow, read, confirm, comments };
}

test("a raced comment retries after a simulated receipt and matches only the returned media once", async () => {
  const { read, confirm, comments } = await dispatch("325");
  const replay = () => comment("325", "8801", "901");
  assert.equal((await read()).automation.state, "pending");
  assert.equal((await replay()).status, 503);
  assert.equal(await confirm(), "bound");
  await comment("325", "8802", "902", "link", "888");
  await Promise.all([replay(), replay()]);
  await eventually(() => comments.length === 1);
  assert.deepEqual(comments, ["8801"]);
});

test("a batched STOP takes effect before retrying another profile's early Reel comment", async () => {
  const { accountId } = await publish("330");
  await comment("330", "8803", "903");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 1);

  const { confirm, comments } = await dispatch("329", "video");
  const time = Date.now();
  const replay = () => webhook(
    { id: "329", time, changes: [{ field: "comments", value: {
      id: "8804", text: "link", from: { id: "903" }, media: { id: "32977" },
    } }] },
    { id: "330", messaging: [{
      sender: { id: "903" }, recipient: { id: "330" }, timestamp: time, message: { mid: "stop", text: "STOP" },
    }] },
  );
  try {
    const response = await replay();
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("Retry-After"), "5");
    await message("330", "903", "after-stop");
    assert.equal((await call("list_posts", { accountId })).length, 1);
  } finally {
    assert.equal(await confirm(), "bound");
  }
  assert.equal((await replay()).status, 200);
  await eventually(() => comments.length === 1);
  assert.deepEqual(comments, ["8804"]);
});

test("pause and resume before a late receipt leaves the attachment blocked", async () => {
  const { flow: { accountId, id, revision }, confirm } = await dispatch("326");
  const { flows: [paused] } = await call("manage_flow", { accountId, action: "pause", id, revision });
  await call("manage_flow", { accountId, action: "resume", id, revision: paused.revision });
  assert.equal(await confirm(), "blocked");
  const preview = await call("preview_flow", { accountId, scenario: { mediaId: "32677", comment: "link" } });
  assert.equal(preview.winner, null);
});

test("disconnect during dispatch preserves the simulated receipt without starting a flow", async () => {
  const { flow: { accountId }, confirm } = await dispatch("327");
  await call("disconnect_account", { id: accountId });
  await profile("327");
  assert.equal(await confirm(), "blocked");
});

test("archiving an offer while publishing blocks activation even after restore", async () => {
  const { flow: { accountId, id, revision }, confirm } = await dispatch("328");
  const { flows: [archived] } = await call("manage_flow", { accountId, id, revision, action: "archive" });
  assert.equal(await confirm(), "blocked");
  const { flows: [restored] } = await call("manage_flow", { accountId, id, revision: archived.revision, action: "restore" });
  await call("manage_flow", { accountId, id, revision: restored.revision, action: "resume" });
  const preview = await call("preview_flow", { accountId, scenario: { mediaId: "32877", comment: "link" } });
  assert.equal(preview.winner, null);
});
