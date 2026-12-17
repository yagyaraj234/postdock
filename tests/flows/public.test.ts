import assert from "node:assert/strict";
import { afterEach, test, type TestContext } from "node:test";
import { call, follows, profile } from "./harness";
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
  rejectOpener();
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

function rejectOpener() {
  setReceipt(({ recipient, id }) => recipient.comment_id
    ? Response.json({ error: { code: "SIMULATED_RECIPIENT_REJECTION" } }, { status: 400 })
    : Response.json({ message_id: id }));
}

test("a failed fallback does not block a later recovery and repeat rejections share one open offer", async t => {
  const replies = await scope(t, "128");
  const { accountId } = await publish("128", { recovery });
  const provider = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) =>
    url.endsWith("/411/replies") ? new Response(null, { status: 400 }) : provider(url, init));
  rejectOpener();
  const failed = () => call("list_posts", { accountId, status: "failed" });
  await comment("128", "411", "782");
  await eventually(async () => (await failed()).length === 2);
  await comment("128", "412", "782");
  const published = () => call("list_posts", { accountId, status: "published" });
  await eventually(async () => (await published()).length === 1);
  await comment("128", "413", "782");
  await eventually(async () => (await failed()).length === 4);
  assert.equal((await call("list_posts", { accountId })).length, 5);
  await message("128", "782", "redeem", "JOBS");
  await eventually(async () => (await published()).length === 2);
  assert.deepEqual(replies, [{ id: "412", text: recovery.text }]);
  assert.deepEqual((await published()).map((p: { body: string }) => p.body).sort(), ["Offer 128", recovery.text]);
});

test("an exact recovery keyword cannot route to a competing private wait, but a quoted DM stays bound", async t => {
  await scope(t, "129");
  const { accountId } = await publish("129");
  const published = () => call("list_posts", { accountId, status: "published" });
  await comment("129", "414", "783");
  await eventually(async () => (await published()).length === 1);
  const [original] = await published();
  await publish("129", { recovery, trigger: { type: "keywords", keywords: ["other"] } });
  rejectOpener();
  await comment("129", "415", "783", "other");
  await eventually(async () => (await published()).length === 2);
  await message("129", "783", "ambiguous", "JOBS");
  assert.equal((await call("list_posts", { accountId })).length, 3);
  await webhook({ id: "129", messaging: [{
    sender: { id: "783" }, recipient: { id: "129" }, timestamp: Date.now(),
    message: { mid: "quoted", text: "JOBS", reply_to: { mid: original.remoteId } },
  }] });
  await eventually(async () => (await published()).length === 3);
  assert.equal((await published()).find((p: { body: string }) => p.body === "Offer 129").runId, original.runId);
});

test("only a successful fallback receipt releases a response sent during dispatch", async t => {
  await scope(t, "130");
  const { accountId } = await publish("130", { recovery });
  rejectOpener();
  const provider = globalThis.fetch;
  const release = Promise.withResolvers<void>();
  const dispatches = new Set<string>();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const match = url.match(/\/(416|417|418|419)\/replies$/);
    if (!match) return provider(url, init);
    dispatches.add(match[1]);
    await release.promise;
    if (match[1] === "417") return new Response(null, { status: 403 });
    if (match[1] === "418") throw new DOMException("Timeout", "TimeoutError");
    return Response.json({ id: "fallback-" + match[1] });
  });
  const ids = ["416", "417", "418", "419"];
  const read = () => call("list_posts", { accountId });
  try {
    const before = Date.now() - 1000;
    await Promise.all(ids.map(id => comment("130", id, "7" + id)));
    await eventually(() => dispatches.size === 4);
    await Promise.all(ids.map(id => message("130", "7" + id, "early-" + id, "JOBS", id === "419" ? before : Date.now())));
    assert.equal((await read()).length, 8);
  } finally {
    release.resolve();
  }
  await eventually(async () => (await read()).filter((p: { status: string }) => ["failed", "published"].includes(p.status)).length >= 8);
  assert.equal((await read()).length, 9);
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 3);
  const result = await read();
  assert.equal(result.find((p: { body: string }) => p.body === "Offer 130").runId,
    result.find((p: { commentId: string }) => p.commentId === "416").runId);
});

test("typed rechecks after recovery release the offer only on a fresh positive follow", async t => {
  await scope(t, "131");
  const { accountId } = await publish("131", {
    recovery,
    nodes: [
      { id: "open", type: "message", text: "Reply for details" },
      { id: "wait", type: "wait" },
      { id: "check", type: "follow", strict: true },
      { id: "pending", type: "end" },
      { id: "offer", type: "message", text: "Verified offer" },
    ],
    edges: [
      { from: "open", exit: "next", to: "wait" },
      { from: "wait", exit: "reply", to: "check" },
      { from: "check", exit: "unknown", to: "pending" },
      { from: "check", exit: "no", to: "pending" },
      { from: "check", exit: "yes", to: "offer" },
    ],
  });
  rejectOpener();
  const published = () => call("list_posts", { accountId, status: "published" });
  const outcome = async () => (await call("manage_flow", { accountId, action: "outcomes" })).outcomes[0];
  await comment("131", "420", "784");
  await eventually(async () => (await published()).length === 1);
  const [fallback] = await published();
  await message("131", "784", "recover", "JOBS");
  await eventually(async () => (await outcome()).follow === "unknown");
  follows.set("131:784", false);
  await webhook({ id: "131", messaging: [{
    sender: { id: "784" }, recipient: { id: "131" }, timestamp: Date.now(),
    postback: { mid: "invalid", payload: "flow:" + fallback.id },
  }] });
  assert.equal((await outcome()).status, "waiting");
  await message("131", "784", "retry", "Check again");
  await eventually(async () => (await outcome()).follow === "no");
  assert.equal((await published()).length, 1);
  follows.set("131:784", true);
  await Promise.all([message("131", "784", "confirm"), message("131", "784", "confirm")]);
  await eventually(async () => (await published()).length === 2);
  assert.equal((await outcome()).checks, 3);
  assert.equal((await published()).find((p: { body: string }) => p.body === "Verified offer").runId, fallback.runId);
});

test("a recovered comment cancelled before dispatch releases its public slot", async t => {
  const replies = await scope(t, "132");
  const { accountId, id, revision } = await publish("132", {
    scope: { type: "profile" }, publicCap: 1, publicReplies: ["Thanks"], nodes: [{ id: "open", type: "end" }], edges: [],
  });
  const target = { accountId, id, revision, mediaId: "13277" };
  const preview = async () => (await call("manage_flow", { ...target, action: "preview_misses" })).recovery;
  const pacing = (revision: number, delaySeconds: number) => call("manage_flow", {
    accountId, revision, action: "setPacing",
    pacing: { hourlyLimit: 0, publicHourlyLimit: 0, delaySeconds, cooldownSeconds: 0, markRead: false },
  });
  await pacing(1, 600);
  await comment("132", "421", "785", "link", "13288");
  const published = () => call("list_posts", { accountId, status: "published" });
  await eventually(async () => (await published()).length === 1);
  await comment("132", "422", "786", "link", target.mediaId, Date.now() - 7 * 86400000 + 120000);
  const { confirmation, eligible } = await preview();
  assert.deepEqual(eligible, ["422"]);
  await call("manage_flow", { ...target, action: "recover_misses", confirmation });
  await eventually(async () => (await call("manage_flow", { accountId, action: "pacing" })).queue.expired === 1);
  await comment("132", "423", "787", "link", target.mediaId, Date.now() - 60000);
  assert.deepEqual((await preview()).eligible, ["423"]);
  await pacing(2, 0);
  await comment("132", "424", "788");
  await eventually(async () => (await published()).length === 2);
  assert.deepEqual(replies.map(r => r.id), ["421", "424"]);
  assert.equal((await preview()).excluded.public_cap, 1);
});

test("a public slot remains spent after dispatch even if delivery is uncertain or the retry is cancelled", async t => {
  await scope(t, "133");
  const { accountId } = await publish("133", {
    scope: { type: "profile" }, publicCap: 1, publicReplies: ["Thanks"], nodes: [{ id: "open", type: "end" }], edges: [],
  });
  const provider = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (url.endsWith("/425/replies")) throw new DOMException("Timed out", "TimeoutError");
    if (url.endsWith("/426/replies")) return new Response(null, { status: 429, headers: { "Retry-After": "604801" } });
    return provider(url, init);
  });
  await comment("133", "425", "789");
  await comment("133", "426", "790", "link", "13388");
  const read = () => call("list_posts", { accountId });
  await eventually(async () => (await read()).every((p: { status: string }) => ["failed", "cancelled"].includes(p.status)));
  assert.deepEqual((await read()).map((p: { status: string }) => p.status).sort(), ["cancelled", "failed"]);
  await comment("133", "427", "791");
  await comment("133", "428", "792", "link", "13388");
  assert.equal((await read()).length, 2);
});
