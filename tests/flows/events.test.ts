import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { call, profile } from "./harness";
import { comment, deliveries, eventually, message, publish, setReceipt, webhook } from "./webhook";
const { POST } = await import("../../app/api/instagram/route");

test("malformed unsigned input fails before parsing and concurrent replay opens only the matched profile", async () => {
  assert.equal((await POST(new Request("http://localhost/api/instagram", { method: "POST", body: "{" }))).status, 403);
  await publish("101");
  await publish("102");
  const replay = () => comment("102", "410", "501");
  for (const response of await Promise.all([replay(), replay()])) assert.equal(response.status, 200);
  assert.equal((await call("list_posts")).length, 1);
  await eventually(() => deliveries.length > 0);
  assert.deepEqual(deliveries.map(d => [d.profileId, d.message.text, d.recipient.comment_id]), [["102", "Reply for 102", "410"]]);
});

test("opt-out suppresses later comments only for this profile and participant", async () => {
  const { accountId } = await publish("103");
  const other = await publish("104");
  await message("103", "701", "stop1", " STOP ");
  await comment("103", "411", "701");
  await comment("103", "412", "702");
  await comment("104", "413", "701");
  assert.deepEqual((await call("list_posts", { accountId })).map((p: { commentId: string }) => p.commentId), ["412"]);
  assert.equal((await call("list_posts", { accountId: other.accountId })).length, 1);
});

async function opener(id: string, accountId: string, commentId: string, participantId: string) {
  await comment(id, commentId, participantId);
  const find = async () => (await call("list_posts", { accountId, status: "published" }))
    .find((post: { commentId: string }) => post.commentId === commentId);
  await eventually(find);
  return find();
}

function tap(id: string, participantId: string, postId: string, mid: string) {
  return webhook({ id, messaging: [{
    sender: { id: participantId }, recipient: { id }, timestamp: Date.now(),
    postback: { mid, payload: "flow:" + postId },
  }] });
}

test("two concurrent taps for the same offer step advance once", async () => {
  const { accountId } = await publish("105");
  const post = await opener("105", accountId, "414", "704");
  await Promise.all([tap("105", "704", post.id, "tap1"), tap("105", "704", post.id, "tap2")]);
  assert.equal((await call("list_posts", { accountId })).length, 2);
  await eventually(() => deliveries.filter(d => d.profileId === "105").length === 2);
});

test("an early typed response waits for the opener receipt, including replay", async () => {
  const { accountId } = await publish("106");
  const receipt = Promise.withResolvers<Response>();
  setReceipt(delivery => delivery.profileId === "106" ? receipt.promise : Response.json({ message_id: delivery.id }));
  try {
    await comment("106", "415", "705");
    await eventually(() => deliveries.some(d => d.profileId === "106"));
    const reply = () => message("106", "705", "early");
    await Promise.all([reply(), reply()]);
    assert.equal((await call("list_posts", { accountId })).length, 1);
  } finally {
    setReceipt();
    receipt.resolve(Response.json({ message_id: "opener" }));
  }
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 2);
  assert.deepEqual(deliveries.filter(d => d.profileId === "106").map(d => d.message.text), ["Reply for 106", "Offer 106"]);
});

test("pause blocks new comments but replies still receive the pinned offer after an edit", async () => {
  const { accountId, id, revision, draft, name } = await publish("107");
  await opener("107", accountId, "416", "706");
  const manage = (args: object) => call("manage_flow", { id, accountId, ...args });
  const { flows: [paused] } = await manage({ action: "pause", revision });
  draft.nodes[2].text = "Different city";
  const { flows: [saved] } = await manage({ action: "save", revision: paused.revision, draft, name });
  await manage({ action: "publish", revision: saved.revision });
  await comment("107", "417", "707");
  await message("107", "706", "after-pause");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length >= 2);
  assert.deepEqual(deliveries.filter(d => d.profileId === "107").map(d => d.message.text), ["Reply for 107", "Offer 107"]);
});

test("ambiguous text, echoes and taps from another sender cannot advance either offer", async () => {
  const { accountId } = await publish("108");
  const first = await opener("108", accountId, "418", "708");
  await opener("108", accountId, "419", "708");
  await message("108", "708", "ambiguous");
  await tap("108", "709", first.id, "wrong-sender");
  assert.equal((await call("list_posts", { accountId })).length, 2);
  await tap("108", "708", first.id, "first");
  await tap("108", "708", first.id, "stale");
  await message("108", "708", "ambiguous");
  await webhook({ id: "108", messaging: [{
    sender: { id: "708" }, recipient: { id: "108" }, timestamp: Date.now(),
    message: { mid: "echo", text: "yes", is_echo: true },
  }] });
  assert.equal((await call("list_posts", { accountId })).length, 3);
});

test("a response during a rejected attempt cannot advance a later successful retry", async t => {
  const { accountId } = await publish("109");
  const blocked = Promise.withResolvers<Response>();
  setReceipt(d => d.profileId === "109" ? blocked.promise : Response.json({ message_id: d.id }));
  try {
    await comment("109", "420", "710");
    await eventually(() => deliveries.some(d => d.profileId === "109"));
    await message("109", "710", "before-retry");
  } finally {
    setReceipt();
    blocked.resolve(Response.json({}, { status: 429 }));
  }
  await eventually(async () => !!(await call("list_posts", { accountId }))[0]?.retryAt);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 31_000 });
  await comment("109", "421", "711");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length >= 2);
  assert.equal((await call("list_posts", { accountId })).length, 2);
});

test("revoked messaging capability blocks new starts and replay cannot restore a skipped start", async () => {
  const { accountId } = await publish("110");
  const replay = () => comment("110", "422", "712");
  delete process.env.POSTDOCK_SIMULATION;
  try {
    assert.equal((await replay()).status, 200);
  } finally {
    process.env.POSTDOCK_SIMULATION = "1";
  }
  await replay();
  assert.equal((await call("list_posts", { accountId })).length, 0);
});

test("a reply quoting another message cannot advance the active offer", async () => {
  const { accountId } = await publish("111");
  const target = await opener("111", accountId, "423", "713");
  const respond = (mid: string) => webhook({ id: "111", messaging: [{
    sender: { id: "713" }, recipient: { id: "111" }, timestamp: Date.now(),
    message: { mid: "quote-" + mid, text: "yes", reply_to: { mid } },
  }] });
  await respond("another-conversation");
  assert.equal((await call("list_posts", { accountId })).length, 1);
  await respond(target.remoteId);
  assert.equal((await call("list_posts", { accountId })).length, 2);
});

test("a quoted early reply is verified against the eventual receipt", async () => {
  const { accountId } = await publish("112");
  const receipt = Promise.withResolvers<Response>();
  setReceipt(delivery => delivery.profileId === "112" ? receipt.promise : Response.json({ message_id: delivery.id }));
  try {
    await comment("112", "424", "714");
    await eventually(() => deliveries.some(d => d.profileId === "112"));
    await webhook({ id: "112", messaging: [{
      sender: { id: "714" }, recipient: { id: "112" }, timestamp: Date.now(),
      message: { mid: "before", text: "yes", reply_to: { mid: "quoted" } },
    }] });
  } finally {
    setReceipt();
    receipt.resolve(Response.json({ message_id: "quoted" }));
  }
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 2);
});

test("future and expired signed comments cannot start an offer", async t => {
  const { accountId } = await publish("113");
  const created = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: created + 8 * 86400000 });
  await comment("113", "425", "715", "link", "11377", created);
  await comment("113", "426", "716", "link", "11377", Date.now() + 86400000);
  assert.equal((await call("list_posts", { accountId })).length, 0);
});

test("eligible simulated accounts subscribe to messages and postbacks alongside comments", async () => {
  const { id } = await profile("114");
  const { instagramCapabilities: status } = (await call("list_accounts")).find((a: { id: string }) => a.id === id);
  assert.deepEqual([status.comments, status.messages, status.postbacks], ["Simulated", "Simulated", "Simulated"]);
});

test("an exact quoted receipt wins over another opener still sending", async () => {
  const { accountId } = await publish("115");
  const first = await opener("115", accountId, "427", "717");
  const blocked = Promise.withResolvers<Response>();
  setReceipt(d => d.recipient.comment_id === "428" ? blocked.promise : Response.json({ message_id: d.id }));
  try {
    await comment("115", "428", "717");
    await eventually(() => deliveries.some(d => d.recipient.comment_id === "428"));
    await webhook({ id: "115", messaging: [{
      sender: { id: "717" }, recipient: { id: "115" }, timestamp: Date.now(),
      message: { mid: "exact", text: "yes", reply_to: { mid: first.remoteId } },
    }] });
    assert.equal((await call("list_posts", { accountId })).length, 3);
  } finally {
    setReceipt();
    blocked.resolve(Response.json({ message_id: "other" }));
  }
});

test("unsupported quick reply payloads do not become free-text consent", async () => {
  const { accountId } = await publish("116");
  await opener("116", accountId, "429", "718");
  await webhook({ id: "116", messaging: [{
    sender: { id: "718" }, recipient: { id: "116" }, timestamp: Date.now(),
    message: { mid: "quick", text: "yes", quick_reply: { payload: "flow:stale" } },
  }] });
  assert.equal((await call("list_posts", { accountId })).length, 1);
});

test("a replay after messaging access returns cannot resurrect skipped consent", async () => {
  const { accountId } = await publish("117");
  await opener("117", accountId, "430", "719");
  const at = Date.now();
  const replay = () => message("117", "719", "revoked", "yes", at);
  delete process.env.POSTDOCK_SIMULATION;
  try {
    await replay();
  } finally {
    process.env.POSTDOCK_SIMULATION = "1";
  }
  await replay();
  assert.equal((await call("list_posts", { accountId })).length, 1);
});

test("opt-out while disconnected still blocks starts after reconnect", async () => {
  const { accountId, id } = await publish("118");
  await call("disconnect_account", { id: accountId });
  await message("118", "720", "disconnected-stop", "STOP");
  await profile("118");
  const { flows: [{ revision }] } = await call("manage_flow", { accountId, action: "list" });
  await call("manage_flow", { accountId, action: "resume", id, revision });
  await delay(2);
  await comment("118", "431", "720");
  await comment("118", "432", "721");
  assert.deepEqual((await call("list_posts", { accountId })).map((p: { commentId: string }) => p.commentId), ["432"]);
});
