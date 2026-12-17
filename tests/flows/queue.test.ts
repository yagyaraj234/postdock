import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { call, profile } from "./harness";
import { comment, deliveries, eventually, message, publish, setReceipt, webhook } from "./webhook";

afterEach(() => setReceipt());

test("concurrent replay sends one opener to the comment and one offer to the scoped participant", async () => {
  const { accountId } = await publish("901");
  const replay = () => comment("901", "401", "88888881");
  await Promise.all([replay(), replay()]);
  const receipts = () => call("list_posts", { accountId, status: "published" });
  await eventually(async () => (await receipts()).length === 1);
  const [opener] = await receipts();
  const reply = () => webhook({ id: "901", messaging: [{
    sender: { id: "88888881" }, recipient: { id: "901" }, timestamp: Date.now(),
    postback: { mid: "response-1", payload: "flow:" + opener.id },
  }] });
  await Promise.all([reply(), reply()]);
  await eventually(async () => (await receipts()).length === 2);
  assert.deepEqual(deliveries.filter(d => d.profileId === "901").map(d => [d.recipient, d.message.text]), [
    [{ comment_id: "401" }, "Reply for 901"], [{ id: "88888881" }, "Offer 901"],
  ]);
  assert.doesNotMatch(JSON.stringify(await receipts()), /88888881/);
});

test("a timeout after dispatch stays uncertain despite a response and replay", async () => {
  const { accountId } = await publish("902");
  setReceipt(() => { throw new DOMException("Timed out", "TimeoutError"); });
  await comment("902", "402", "882");
  await eventually(async () => (await call("list_posts", { accountId, status: "failed" })).length === 1);
  await message("902", "882", "late");
  await comment("902", "402", "882");
  const posts = await call("list_posts", { accountId });
  assert.equal(posts.length, 1);
  assert.match(posts[0].error, /uncertain/i);
  assert.equal(posts[0].retryAt, null);
  assert.equal(deliveries.filter(d => d.profileId === "902").length, 1);
});

test("a safe retry that would miss the eligibility window is cancelled", async () => {
  const { accountId } = await publish("903");
  setReceipt(() => new Response(null, { status: 429, headers: { "Retry-After": "604801" } }));
  await comment("903", "403", "883");
  const read = async () => (await call("list_posts", { accountId }))[0];
  await eventually(async () => {
    const post = await read();
    return !!post.retryAt || post.status === "cancelled";
  });
  assert.equal((await read()).status, "cancelled");
  assert.match((await read()).error, /expir/i);
});

test("a late receipt remains visible after disconnect and reconnect cannot resume an old wait", async () => {
  const { accountId } = await publish("904");
  await comment("904", "404", "884");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 1);
  const late = Promise.withResolvers<Response>();
  setReceipt(() => late.promise);
  try {
    await comment("904", "405", "885");
    await eventually(() => deliveries.some(d => d.recipient.comment_id === "405"));
    await call("disconnect_account", { id: accountId });
    await profile("904");
  } finally {
    late.resolve(Response.json({ message_id: "late-confirmation" }));
  }
  const read = () => call("list_posts", { accountId });
  await eventually(async () => (await read()).some((p: { remoteId: string }) => p.remoteId === "late-confirmation"));
  await message("904", "884", "old-wait");
  await message("904", "885", "old-queued");
  assert.equal((await read()).length, 2);
  assert.equal(deliveries.filter(d => d.profileId === "904").length, 2);
});

test("an overdue retry rechecks expiry before dispatch even when another profile wakes the queue", async t => {
  const { accountId } = await publish("905");
  const other = await publish("906");
  setReceipt(() => new Response(null, { status: 429 }));
  await comment("905", "406", "886");
  await eventually(async () => !!(await call("list_posts", { accountId }))[0]?.retryAt);
  setReceipt();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 8 * 86400000 });
  await comment("906", "407", "887");
  await eventually(async () => (await call("list_posts", { accountId: other.accountId, status: "published" })).length > 0);
  await eventually(async () => (await call("list_posts", { accountId }))[0].status === "cancelled");
  assert.equal(deliveries.filter(d => d.profileId === "905").length, 1);
});

test("a queued retry cannot send after the required capability is revoked", async t => {
  const { accountId } = await publish("907");
  const other = await profile("908");
  await call("save_rule", {
    accountId: other.id, requestId: crypto.randomUUID(), keyword: "link", mediaId: "90877", dm: "Direct", enabled: true,
  });
  setReceipt(() => new Response(null, { status: 429 }));
  await comment("907", "408", "888");
  await eventually(async () => !!(await call("list_posts", { accountId }))[0]?.retryAt);
  setReceipt();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 31_000 });
  delete process.env.POSTDOCK_SIMULATION;
  try {
    await comment("908", "409", "889");
    await eventually(async () => (await call("list_posts", { accountId: other.id, status: "published" })).length === 1);
    await eventually(async () => (await call("list_posts", { accountId }))[0].status === "failed");
    assert.equal(deliveries.filter(d => d.profileId === "907").length, 1);
    assert.match((await call("list_posts", { accountId }))[0].error, /capabilit/i);
  } finally {
    process.env.POSTDOCK_SIMULATION = "1";
  }
});

test("opt-out during dispatch preserves the receipt but suppresses any pending acknowledgment", async () => {
  const { accountId } = await publish("909", { publicReplies: ["Check your inbox"] });
  const pending = Promise.withResolvers<Response>();
  setReceipt(() => pending.promise);
  try {
    await comment("909", "410", "890");
    await eventually(() => deliveries.some(d => d.profileId === "909"));
    await message("909", "890", "stop-1", "STOP");
  } finally {
    pending.resolve(Response.json({ message_id: "confirmed" }));
  }
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 1);
  assert.equal((await call("list_posts", { accountId })).length, 1);
});

test("a nominal success without a receipt is visibly uncertain and queues no acknowledgment", async () => {
  const { accountId } = await publish("910", { publicReplies: ["Sent"] });
  setReceipt(() => Response.json({}));
  await comment("910", "411", "891");
  await eventually(async () => (await call("list_posts", { accountId, status: "failed" })).length === 1);
  const result = await call("list_posts", { accountId });
  assert.equal(result.length, 1);
  assert.match(result[0].error, /uncertain/i);
});
