import assert from "node:assert/strict";
import { afterEach, test, type TestContext } from "node:test";
import { call, profile } from "./harness";
import { comment, eventually, message, publish, setReceipt, webhook } from "./webhook";

afterEach(() => { delete process.env.MCP_ACCOUNT_IDS; setReceipt(); });

async function scope(t: TestContext, ...ids: string[]) {
  const profiles = await Promise.all(ids.map(id => profile(id)));
  process.env.MCP_ACCOUNT_IDS = profiles.map(p => p.id).join(",");
  const replies: { id: string; text: string }[] = [];
  const provider = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    const match = url.match(/\/(\d+)\/replies$/);
    if (!match) return provider(url, init);
    replies.push({ id: match[1], text: JSON.parse(String(init.body)).message });
    return Response.json({ id: "reply-" + match[1] });
  });
  return replies;
}

test("concurrent comments and replays receive one response set per participant, post and profile", async t => {
  const replies = await scope(t, "121", "122");
  const options = { scope: { type: "profile" }, oncePerPost: true, publicReplies: ["Check your inbox"] };
  const first = await publish("121", options);
  const second = await publish("122", options);
  await Promise.all(["400", "401", "400"].map(id => comment("121", id, "777")));
  await comment("121", "402", "777", "link", "12199");
  await comment("122", "400", "777");
  const read = (accountId: string) => call("list_posts", { accountId, status: "published" });
  await eventually(async () => (await read(first.accountId)).length >= 4 && (await read(second.accountId)).length >= 2);
  assert.equal((await call("list_posts", { accountId: first.accountId })).length, 4);
  assert.equal((await read(second.accountId)).length, 2);
  assert.equal(replies.length, 3);
});

function nested(id: string) {
  return webhook({ id, changes: [{ field: "comments", value: {
    id: "403", parent_id: "402", text: "link", from: { id: "773" }, media: { id: id + "77" },
  } }] });
}

test("a public cap limits concurrent acknowledgments but DMs continue for top-level comments", async t => {
  const replies = await scope(t, "123");
  const { accountId } = await publish("123", { publicCap: 1, publicReplies: ["Sent", "Check your inbox"] });
  await nested("123");
  await Promise.all([comment("123", "404", "774"), comment("123", "405", "775")]);
  const read = () => call("list_posts", { accountId, status: "published" });
  await eventually(async () => (await read()).length >= 3);
  assert.equal((await call("list_posts", { accountId })).length, 3);
  assert.deepEqual((await read()).map((p: { kind: string }) => p.kind).sort(), ["private", "private", "reply"]);
  assert.equal(replies.length, 1);
  assert.ok(["Sent", "Check your inbox"].includes(replies[0].text));
});

test("an explicit thread option permits a public-only response once", async t => {
  const replies = await scope(t, "124");
  const { accountId } = await publish("124", {
    includeThreads: true, publicReplies: ["Thanks!"], nodes: [{ id: "open", type: "end" }], edges: [],
  });
  await Promise.all([nested("124"), nested("124")]);
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length > 0);
  assert.deepEqual(replies, [{ id: "403", text: "Thanks!" }]);
  assert.equal((await call("list_posts", { accountId })).length, 1);
});

const recovery = { keyword: "JOBS", text: "Please DM JOBS for the offer." };

test("only a confirmed recipient rejection offers recovery and the sender can redeem it once", async t => {
  const replies = await scope(t, "125");
  const { accountId } = await publish("125", { recovery, publicReplies: ["Sent!"] });
  setReceipt(({ recipient, id }) => recipient.comment_id
    ? Response.json({ error: { code: "SIMULATED_RECIPIENT_REJECTION" } }, { status: 400 })
    : Response.json({ message_id: id }));
  await Promise.all([comment("125", "406", "776"), comment("125", "406", "776")]);
  const read = () => call("list_posts", { accountId });
  await eventually(async () => (await read()).some((p: { status: string }) => p.status === "failed"));
  assert.equal((await read()).length, 2);
  await eventually(async () => (await read()).some((p: { remoteId: string }) => p.remoteId === "reply-406"));
  assert.deepEqual(replies, [{ id: "406", text: recovery.text }]);
  await message("125", "776", "wrong-word", "Please send JOBS");
  await message("125", "777", "wrong-person", "JOBS");
  assert.equal((await read()).length, 2);
  await Promise.all(["first", "second"].map(id => message("125", "776", id, "jobs")));
  await eventually(async () => (await read()).some((p: { body: string; status: string }) =>
    p.body === "Offer 125" && p.status === "published"));
  assert.equal((await read()).length, 3);
});

test("recovery requires an actionable wait and the advertised keyword cannot opt someone out", async t => {
  await scope(t, "126");
  await assert.rejects(publish("126", {
    recovery, publicReplies: ["Sent"], nodes: [{ id: "open", type: "message", text: "Here" }], edges: [],
  }), /recovery.*wait/i);
  await assert.rejects(publish("126", {
    recovery: { keyword: "stop", text: "DM STOP" }, publicReplies: ["Sent"],
  }), /recovery keyword/i);
  await assert.rejects(publish("126", {
    recovery: { keyword: "JOBS", text: "DM NOW" }, publicReplies: ["Sent"],
  }), /recovery keyword/i);
});

test("a recovery-only reply respects the public cap and ignores ambiguous or unrelated failures", async t => {
  const replies = await scope(t, "127");
  const { accountId } = await publish("127", { recovery, publicCap: 1 });
  setReceipt(({ recipient }) => {
    if (recipient.comment_id === "407") throw new DOMException("Timed out", "TimeoutError");
    if (recipient.comment_id === "408") return Response.json({ error: { code: 100 } }, { status: 400 });
    return Response.json({ error: { code: "SIMULATED_RECIPIENT_REJECTION" } }, { status: 400 });
  });
  const failed = () => call("list_posts", { accountId, status: "failed" });
  await comment("127", "407", "778");
  await comment("127", "408", "779");
  await eventually(async () => (await failed()).length === 2);
  assert.equal((await call("list_posts", { accountId })).length, 2);
  assert.match((await failed()).find((p: { commentId: string }) => p.commentId === "407").error, /uncertain/i);
  await Promise.all([comment("127", "409", "780"), comment("127", "410", "781")]);
  await eventually(async () => (await failed()).length === 4);
  assert.equal((await call("list_posts", { accountId })).length, 5);
  await eventually(() => replies.length === 1);
  assert.equal(replies[0].text, recovery.text);
});
