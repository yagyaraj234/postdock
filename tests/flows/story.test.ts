import assert from "node:assert/strict";
import test from "node:test";
import { call } from "./harness";
import { comment, deliveries, eventually, message, publish, webhook } from "./webhook";

function story(profileId: string, mid: string, storyId: string, text = "LINK") {
  return webhook({ id: profileId, messaging: [{
    recipient: { id: profileId }, sender: { id: "802" }, timestamp: Date.now(),
    message: { mid, text, reply_to: { story: { id: storyId } } },
  }] });
}

function offer(event: string, text: string, storyId?: string) {
  return {
    scope: { type: "story", event, storyId },
    nodes: [{ id: "open", type: "message", text }], edges: [],
  };
}

test("selected Story wins once over newer any-Story replies within its profile", async () => {
  const { accountId } = await publish("201", offer("reply", "selected", "20101"));
  await publish("201", offer("reply", "any"));
  await publish("202", offer("reply", "other profile"));
  await Promise.all([story("201", "first", "20101"), story("201", "first", "20101")]);
  await story("201", "second", "20102");
  await story("201", "third", "20101", "unrelated");
  assert.equal((await call("list_posts", { accountId })).length, 2);
  await eventually(() => deliveries.length === 2);
  assert.deepEqual(deliveries.map(d => [d.profileId, d.recipient.id, d.message.text]).sort(),
    [["201", "802", "any"], ["201", "802", "selected"]]);
});

test("mentions stay separate and a reaction echoed as text cannot advance a second flow", async () => {
  const trigger = { type: "any_comment" };
  const { accountId } = await publish("203", { ...offer("mention", "mentioned"), trigger });
  await publish("203", { ...offer("reaction", "reacted", "20301"), trigger: { type: "keywords", keywords: ["🔥"] } });
  await publish("203", { ...offer("reply", "replied"), trigger });
  const send = (data: object) => webhook({ id: "203", messaging: [{
    recipient: { id: "203" }, sender: { id: "803" }, timestamp: Date.now(), ...data,
  }] });
  await send({ message: { mid: "mention", attachments: [{ type: "story_mention", payload: { id: "80301" } }] } });
  await send({ reaction: { mid: "burn", action: "react", emoji: "🔥", story: { id: "20301" } } });
  await send({ message: { mid: "burn", text: "🔥" } });
  await send({ message: { mid: "smile", text: "😀", reply_to: { story: { id: "20301" } } } });
  assert.equal((await call("list_posts", { accountId })).length, 2);
  const texts = () => deliveries.filter(d => d.profileId === "203").map(d => d.message.text).sort();
  await eventually(() => texts().length === 2);
  assert.deepEqual(texts(), ["mentioned", "reacted"]);
});

test("scoped Story selection omits expired and foreign items, blocks invalid publication and requires simulation", async () => {
  const { accountId } = await publish("204", offer("reply", "selected", "20401"));
  const other = await publish("205", offer("reply", "other"));
  process.env.MCP_ACCOUNT_IDS = accountId;
  try {
    const list = () => call("manage_flow", { accountId, action: "stories" });
    const { stories } = await list();
    assert.deepEqual(stories.map(({ id }: { id: string }) => id), ["20401", "20402"]);
    await assert.rejects(call("manage_flow", { accountId: other.accountId, action: "stories" }), /outside MCP/i);
    for (const storyId of ["20403", "20501"]) {
      await assert.rejects(publish("204", offer("reply", "invalid", storyId)), /Story expired or unavailable/i);
    }
    delete process.env.POSTDOCK_SIMULATION;
    await assert.rejects(list(), /Story messaging is unverified/i);
    const { flows: [saved] } = await call("manage_flow", { accountId, action: "list" });
    await assert.rejects(call("manage_flow", { accountId, action: "publish", id: saved.id, revision: saved.revision }),
      /Story messaging is unverified/i);
  } finally {
    process.env.POSTDOCK_SIMULATION = "1";
    delete process.env.MCP_ACCOUNT_IDS;
  }
});

test("malformed, foreign, expired and echo events fail closed with private diagnostics", async () => {
  const { accountId } = await publish("206", offer("reply", "won't send"));
  await story("206", "foreign", "20701");
  await story("206", "old", "20603");
  await story("206", "bad", "unknown");
  const send = (mid: string, parameters = {}) => webhook({ id: "206", messaging: [{
    recipient: { id: "206" }, sender: { id: "804" }, timestamp: Date.now(),
    message: { mid, text: "link", reply_to: { story: { id: "20601" } } }, ...parameters,
  }] });
  await send("expired", { timestamp: Date.now() - 86400000 });
  await send("wrong-recipient", { recipient: { id: "207" } });
  await send("echo", { message: { mid: "echo", text: "link", reply_to: { story: { id: "20601" } }, is_echo: true } });
  await send("bad");
  const { issues } = await call("manage_flow", { accountId, action: "stories" });
  assert.deepEqual(issues, { unavailable: 2, unsupported: 1, expired: 1 });
  assert.equal((await call("list_posts", { accountId })).length, 0);
});

test("Story flows reject public comment paths and mentions targeting the owner's Story", async () => {
  for (const overrides of [
    { ...offer("reply", "private"), publicReplies: ["public"] },
    offer("mention", "mention", "20801"),
  ]) await assert.rejects(publish("208", overrides), /Story/i);
});

test("Story simulator explains the winning target and excludes matching comments", async () => {
  const { accountId, id } = await publish("209", offer("reply", "selected", "20901"));
  await publish("209", offer("reply", "any"));
  await publish("209", { scope: { type: "profile" } });
  const result = await call("preview_flow", { accountId, scenario: {
    storyEvent: "reply", mediaId: "20901", comment: "link",
  } });
  assert.equal(result.winner.id, id);
  assert.deepEqual(result.skipped.map((s: { reason: string }) => s.reason).sort(),
    ["Different event.", "Selected Story takes priority."]);
  assert.equal(result.steps[0].text, "selected");
  assert.equal((await call("list_posts", { accountId })).length, 0);
});

test("malformed mixed Story attachments and echoed reactions cannot answer an existing wait", async () => {
  const { accountId } = await publish("210");
  await publish("210", { ...offer("reaction", "Story"), trigger: { type: "any_comment" } });
  await comment("210", "940", "802");
  const published = () => call("list_posts", { accountId, status: "published" });
  await eventually(async () => (await published()).length === 1);
  await webhook({ id: "210", messaging: [{
    sender: { id: "802" }, recipient: { id: "210" }, timestamp: Date.now(),
    message: { mid: "mixed", text: "link", attachments: [{ type: "story_mention" }, null] },
  }] });
  await story("210", "emoji", "21001", "🔥");
  await message("210", "802", "emoji", "🔥");
  await eventually(async () => (await published()).length >= 2);
  assert.equal((await call("list_posts", { accountId })).length, 2);
  assert.deepEqual(deliveries.filter(d => d.profileId === "210").map(d => d.message.text), ["Reply for 210", "Story"]);
  await message("210", "802", "answer");
  await eventually(async () => (await published()).length === 3);
});

test("STOP in an unsupported Story blocks later replies but an echo never opts anyone out", async () => {
  const { accountId } = await publish("211", offer("reply", "offer"));
  const stop = (is_echo: boolean) => webhook({ id: "211", messaging: [{
    sender: { id: "802" }, recipient: { id: "211" }, timestamp: Date.now(),
    message: { mid: "unsupported" + is_echo, is_echo, text: " STOP ", reply_to: { story: {} } },
  }] });
  await stop(true);
  await story("211", "before", "21101");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 1);
  await stop(false);
  await story("211", "after", "21101");
  assert.equal((await call("list_posts", { accountId })).length, 1);
});

test("Story previews reject expired and wrong-profile references before selecting a winner", async () => {
  const { accountId, draft } = await publish("212", offer("reply", "any"));
  for (const mediaId of ["21203", "21301"]) {
    await assert.rejects(call("preview_flow", { accountId, scenario: {
      storyEvent: "reply", mediaId, comment: "link",
    } }), /Story expired or unavailable/i);
    await assert.rejects(call("preview_flow", { accountId, flow: {
      ...draft, scope: { type: "story", event: "reply", storyId: mediaId },
    } }), /Story expired or unavailable/i);
  }
});
