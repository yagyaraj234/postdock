import assert from "node:assert/strict";
import test from "node:test";
import { call } from "./harness";
import { comment, deliveries, eventually, message, publish, setReceipt, webhook } from "./webhook";

function offer(text: string, scope: object = { type: "dm" }, trigger: object = { type: "keywords", keywords: ["HYD"] }) {
  return { scope, trigger, nodes: [{ id: "open", type: "message", text }], edges: [] };
}

test("HYD resumes one existing wait, otherwise starts the matching profile's DM flow once", async () => {
  const { accountId } = await publish("301");
  await publish("301", offer("Hyd DM"));
  await publish("302", offer("Other DM"));
  await comment("301", "610", "810");
  const published = () => call("list_posts", { accountId, status: "published" });
  await eventually(async () => (await published()).length === 1);
  for (const sender of ["810", "811"]) {
    const replay = () => message("301", sender, sender, "hyd");
    await Promise.all([replay(), replay()]);
  }
  assert.equal((await call("list_posts")).length, 3);
  await eventually(async () => (await published()).length === 3);
  assert.deepEqual(deliveries.map(d => [d.profileId, d.recipient.id, d.message.text]).sort(), [
    ["301", undefined, "Reply for 301"], ["301", "810", "Offer 301"], ["301", "811", "Hyd DM"],
  ]);
});

test("only a direct share of the verified post wins, even over a newer text match", async () => {
  const { accountId } = await publish("303", offer("Shared Reel", { type: "share", mediaId: "30377" }, { type: "any_comment" }));
  await publish("303", offer("DM"));
  const share = (mid: string, id: string, type = "share", text?: string, recipient = "303") =>
    webhook({ id: "303", messaging: [{
      sender: { id: "812" }, recipient: { id: recipient }, timestamp: Date.now(),
      message: { mid, text, attachments: [{ type, payload: { id } }] },
    }] });
  await share("foreign", "30477", "share", "HYD");
  await share("unsupported", "30377", "file", "HYD");
  await share("other", "30377", "share", "HYD", "304");
  await share("bad", "bogus", "share", "HYD");
  await share("winner", "30377", "share", "HYD");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length >= 1);
  await share("no-caption", "30377");
  assert.equal((await call("list_posts", { accountId })).length, 2);
  const sent = () => deliveries.filter(d => d.profileId === "303").map(d => d.message.text);
  await eventually(() => sent().length === 2);
  assert.deepEqual(sent(), ["Shared Reel", "Shared Reel"]);
  await assert.rejects(publish("303", offer("Invalid", { type: "share", mediaId: "30477" })), /media ownership/);
});

test("specific keywords beat catch-all, which suppresses exclusions, echoes, STOP and repeats per person", async () => {
  const { accountId } = await publish("305", offer("Specific"));
  await publish("305", offer("Fallback", { type: "dm" }, { type: "any_comment", exclusions: ["ignore me"] }));
  await message("305", "813", "excluded", "Please IGNORE me");
  await webhook({ id: "305", messaging: [{
    sender: { id: "813" }, recipient: { id: "305" }, timestamp: Date.now(),
    message: { mid: "echo", text: "hi", is_echo: true },
  }] });
  await message("305", "813", "keyword", "HYD");
  await message("305", "814", "fallback", "hi");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 2);
  await message("305", "814", "repeat", "hello again");
  await message("305", "815", "new", "hello");
  await message("305", "816", "stop", " STOP ");
  await message("305", "816", "after", "HYD");
  assert.equal((await call("list_posts", { accountId })).length, 3);
  const sent = () => deliveries.filter(d => d.profileId === "305").map(d => [d.recipient.id, d.message.text]).sort();
  await eventually(() => sent().length === 3);
  assert.deepEqual(sent(), [["813", "Specific"], ["814", "Fallback"], ["815", "Fallback"]]);
});

test("the creator can shorten the catch-all cooldown without queuing a repeat during it", async () => {
  const { accountId } = await publish("306", offer("Periodic", { type: "dm", cooldownSeconds: 1 }, { type: "any_comment" }));
  const published = () => call("list_posts", { accountId, status: "published" });
  await message("306", "817", "one");
  const repeatTime = Date.now();
  await eventually(async () => (await published()).length === 1);
  await message("306", "817", "two", "hi", repeatTime);
  assert.equal((await call("list_posts", { accountId })).length, 1);
  await new Promise(resolve => setTimeout(resolve, 1100));
  await message("306", "817", "three");
  assert.equal((await call("list_posts", { accountId })).length, 2);
});

test("foreign shares and unsupported message types cannot answer a wait or start a DM", async () => {
  const { accountId } = await publish("307");
  await publish("307", offer("Specific"));
  await comment("307", "611", "819");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 1);
  const send = (sender: string, mid: string, extra: object) => webhook({ id: "307", messaging: [{
    sender: { id: sender }, recipient: { id: "307" }, timestamp: Date.now(),
    message: { mid, text: "HYD", ...extra },
  }] });
  await send("819", "foreign", { attachments: [{ type: "share", payload: { id: "30877" } }] });
  await send("820", "unsupported", { is_unsupported: true });
  await send("821", "gone", { is_deleted: true });
  assert.equal((await call("list_posts", { accountId })).length, 1);
});

test("private inbound targets reject comment actions and unverified activation", async () => {
  for (const scope of [{ type: "dm" }, { type: "share", mediaId: "30877" }]) {
    await assert.rejects(publish("308", { scope, publicReplies: ["public"] }), /comment settings/);
    const { accountId, id, revision } = await publish("308", { scope });
    delete process.env.POSTDOCK_SIMULATION;
    try {
      await assert.rejects(call("manage_flow", { accountId, id, revision, action: "publish" }), /unverified/i);
    } finally {
      process.env.POSTDOCK_SIMULATION = "1";
    }
  }
});

test("DM and share previews apply inbox precedence without sending or crossing profiles", async () => {
  const { accountId, id } = await publish("309", offer("Specific"));
  const share = await publish("309", offer("Shared", { type: "share", mediaId: "30977" }, { type: "any_comment" }));
  await publish("309", offer("Fallback", { type: "dm" }, { type: "any_comment", exclusions: ["skip"] }));
  await publish("309", offer("Comment", { type: "profile" }));
  const preview = (comment: string, mediaId?: string) => call("preview_flow", { accountId, scenario: {
    dmEvent: mediaId ? "share" : "dm", comment, mediaId,
  } });
  const result = await preview("HYD");
  assert.equal(result.winner.id, id);
  assert.deepEqual(result.skipped.map((s: { reason: string }) => s.reason).sort(),
    ["Different event.", "Different event.", "Keyword takes priority."]);
  assert.equal((await preview("HYD", "30977")).winner.id, share.id);
  await assert.rejects(preview("HYD", "31077"), /media ownership/);
  assert.equal((await preview("stop")).winner, null);
  assert.equal((await preview("skip")).winner, null);
  assert.equal((await call("list_posts", { accountId })).length, 0);
});

test("an in-flight one-step send does not swallow an unrelated keyword", async () => {
  const { accountId } = await publish("310", offer("First", { type: "profile" }, { type: "any_comment" }));
  await publish("310", offer("Specific"));
  const receipt = Promise.withResolvers<Response>();
  setReceipt(d => d.recipient.comment_id ? receipt.promise : Response.json({ message_id: d.id }));
  try {
    await comment("310", "612", "822");
    await eventually(() => deliveries.some(d => d.profileId === "310"));
    await message("310", "822", "unrelated", "HYD");
    assert.equal((await call("list_posts", { accountId })).length, 2);
  } finally {
    receipt.resolve(Response.json({ message_id: "accepted" }));
    setReceipt();
  }
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 2);
});

test("flagged Story messages stay suppressed during inbox routing", async () => {
  const { accountId } = await publish("311", offer("Reply", { type: "story", event: "reply" }));
  await publish("311", offer("Mention", { type: "story", event: "mention" }));
  await publish("311", offer("DM"));
  await webhook({ id: "311", messaging: [
    { mid: "deleted", text: "HYD", is_deleted: true, reply_to: { story: { id: "31101" } } },
    { mid: "bad", text: "HYD", is_unsupported: true, attachments: [{ type: "story_mention", payload: { id: "82301" } }] },
  ].map(message => ({ sender: { id: "823" }, recipient: { id: "311" }, timestamp: Date.now(), message })) });
  assert.equal((await call("list_posts", { accountId })).length, 0);
});

test("opt-in read receipts identify only successfully handled inbox entries", async () => {
  const { accountId } = await publish("312", offer("DM"));
  await publish("312", offer("Shared", { type: "share", mediaId: "31277" }, { type: "any_comment" }));
  await publish("312", offer("Story", { type: "story", event: "reply" }));
  await call("manage_flow", { accountId, action: "setPacing", revision: 1, pacing: {
    hourlyLimit: 0, publicHourlyLimit: 0, delaySeconds: 0, cooldownSeconds: 0, markRead: true,
  } });
  await webhook({ id: "312", messaging: [
    { mid: "direct", text: "HYD" }, { mid: "unmatched", text: "other" },
    { mid: "shared", attachments: [{ type: "share", payload: { id: "31277" } }] },
    { mid: "story", text: "HYD", reply_to: { story: { id: "31201" } } },
  ].map(message => ({ sender: { id: "824" }, recipient: { id: "312" }, timestamp: Date.now(), message })) });
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 3);
  const seen = () => deliveries.flatMap(d => d.profileId === "312" && "message_id" in d ? [d.message_id] : []);
  await eventually(() => seen().length >= 3);
  assert.deepEqual(seen().sort(), ["direct", "shared", "story"]);
});
