import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { call, profile } from "./harness";
import { comment, deliveries, eventually, message, publish, setReceipt } from "./webhook";

afterEach(() => { delete process.env.MCP_ACCOUNT_IDS; setReceipt(); });

const defaults = { hourlyLimit: 0, publicHourlyLimit: 0, delaySeconds: 0, cooldownSeconds: 0, markRead: false };
const inspect = (accountId: string) => call("manage_flow", { action: "pacing", accountId });
const save = (accountId: string, settings: Partial<typeof defaults>, revision = 1) =>
  call("manage_flow", { action: "setPacing", accountId, revision, pacing: { ...defaults, ...settings } });

test("one profile at capacity leaves another free, and releasing capacity skips stopped conversations", async () => {
  const a = (await publish("191")).accountId;
  const b = (await publish("192")).accountId;
  process.env.MCP_ACCOUNT_IDS = a;
  await save(a, { hourlyLimit: 1 });
  await assert.rejects(inspect(b));
  await assert.rejects(save(b, { hourlyLimit: 1 }));
  await assert.rejects(save(a, {}), /stale/i);
  await comment("191", "100", "801");
  await eventually(() => deliveries.some(d => d.recipient.comment_id === "100"));
  await Promise.all([comment("191", "101", "802"), comment("191", "102", "803"), comment("192", "103", "802")]);
  await eventually(async () => (await inspect(a)).queue.reasons.hourly === 2);
  await eventually(() => deliveries.some(d => d.profileId === "192"));
  assert.deepEqual(deliveries.map(d => d.recipient.comment_id), ["100", "103"]);
  await message("191", "802", "stop-191", "STOP");
  await save(a, { hourlyLimit: 2 }, 2);
  await eventually(async () => (await inspect(a)).queue.queued === 0);
  assert.deepEqual(deliveries.map(d => d.recipient.comment_id), ["100", "103", "102"]);
});

test("per-profile delay expires work past the window and exposes queue health without identity", async t => {
  const { accountId } = await publish("193");
  await save(accountId, { delaySeconds: 120 });
  await comment("193", "104", "88774433");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 1);
  await comment("193", "105", "804");
  await eventually(async () => (await inspect(accountId)).queue.reasons.delay === 1);
  const { queue } = await inspect(accountId);
  assert.equal(queue.due, 0);
  assert.ok(Date.parse(queue.nextDue) > Date.now() + 60000);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 8 * 86400000 });
  await comment("193", "106", "805");
  await eventually(async () => (await inspect(accountId)).queue.expired === 1);
  assert.doesNotMatch(JSON.stringify(await inspect(accountId)), /88774433|Reply for/);
  assert.equal(deliveries.some(d => d.recipient.comment_id === "105"), false);
});

async function direct(id: string) {
  const { id: accountId } = await profile(id);
  await call("save_rule", {
    accountId, requestId: crypto.randomUUID(), keyword: "link", mediaId: id + "77",
    dm: "Direct", publicReplies: ["Sent"], enabled: true,
  });
  return accountId;
}

test("STOP while a direct DM is in flight keeps the receipt and suppresses its public acknowledgment", async () => {
  const accountId = await direct("194");
  const receipt = Promise.withResolvers<Response>();
  setReceipt(() => receipt.promise);
  try {
    await comment("194", "107", "806");
    await eventually(() => deliveries.some(d => d.profileId === "194"));
    await message("194", "806", "stop-194", "STOP");
  } finally {
    receipt.resolve(Response.json({ message_id: "confirmed" }));
  }
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 1);
  assert.equal((await call("list_posts", { accountId })).length, 1);
});

test("STOP during a direct DM rate limit suppresses both retry and acknowledgment", async t => {
  const accountId = await direct("195");
  const other = await publish("196");
  setReceipt(() => new Response(null, { status: 429 }));
  await comment("195", "108", "807");
  await eventually(async () => !!(await call("list_posts", { accountId }))[0]?.retryAt);
  setReceipt();
  await message("195", "807", "stop-195", "STOP");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 31000 });
  await comment("196", "109", "807");
  await eventually(async () => (await call("list_posts", { accountId: other.accountId, status: "published" })).length === 1);
  await eventually(async () => (await call("list_posts", { accountId }))[0].status === "cancelled");
  assert.equal((await call("list_posts", { accountId })).length, 1);
  assert.equal(deliveries.filter(d => d.profileId === "195").length, 1);
});

test("public hourly capacity holds only public replies", async t => {
  const { accountId } = await publish("197", { publicReplies: ["Sent"] });
  const provider = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) =>
    url.endsWith("/replies") ? Response.json({ id: "public" }) : provider(url, init));
  await save(accountId, { publicHourlyLimit: 1 });
  await Promise.all([comment("197", "110", "808"), comment("197", "111", "809")]);
  await eventually(async () => (await inspect(accountId)).queue.reasons.public === 1);
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 3);
  assert.equal(deliveries.filter(d => d.profileId === "197").length, 2);
});

test("mark read requires supported simulation, explicit opt-in and a successful reply to the same participant", async () => {
  const { accountId } = await publish("198");
  assert.equal((await inspect(accountId)).pacing.markRead, false);
  delete process.env.POSTDOCK_SIMULATION;
  try {
    await assert.rejects(save(accountId, { markRead: true }), /unavailable/i);
  } finally {
    process.env.POSTDOCK_SIMULATION = "1";
  }
  await save(accountId, { markRead: true });
  await comment("198", "112", "811");
  await comment("198", "113", "812");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 2);
  await message("198", "813", "unrelated");
  setReceipt(d => d.recipient.id === "811" ? new Response(null, { status: 403 }) : Response.json({ message_id: d.id }));
  await message("198", "811", "failed-reply");
  await eventually(async () => (await inspect(accountId)).queue.failed === 1);
  await message("198", "812", "handled");
  const marked = () => deliveries.filter(d => d.profileId === "198" && "sender_action" in d && d.sender_action === "mark_seen");
  await eventually(() => marked().length > 0);
  assert.deepEqual(marked().map(d => d.recipient), [{ id: "812" }]);
  assert.equal((await inspect(accountId)).queue.reasons.uncertain, 0);
  assert.equal((await inspect(accountId)).queue.reasons.rejected, 1);
});

test("a safe retry counts as another dispatch against profile capacity", async t => {
  const { accountId } = await publish("199");
  const other = await publish("200");
  await save(accountId, { hourlyLimit: 2 });
  setReceipt(() => new Response(null, { status: 429 }));
  await comment("199", "114", "813");
  await eventually(async () => !!(await call("list_posts", { accountId }))[0]?.retryAt);
  setReceipt();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 31000 });
  await comment("200", "115", "814");
  const sent = (accountId: string) => call("list_posts", { accountId, status: "published" });
  await eventually(async () => (await sent(accountId)).length === 1 && (await sent(other.accountId)).length === 1);
  await comment("199", "116", "815");
  await eventually(async () => (await inspect(accountId)).queue.reasons.hourly === 1 || (await sent(accountId)).length === 2);
  assert.equal((await inspect(accountId)).queue.reasons.hourly, 1);
  assert.deepEqual(deliveries.filter(d => d.profileId === "199").map(d => d.recipient.comment_id), ["114", "114"]);
});

test("an overdue reminder which would cross the reply window during a delay expires without sending", async t => {
  const { accountId } = await publish("201", {
    nodes: [
      { id: "open", type: "message", text: "Reply for the offer" },
      { id: "wait", type: "wait" },
      { id: "offer", type: "message", text: "Offer", links: [{ label: "Apply", url: "https://example.test/job" }] },
    ],
    reminders: { unclickedLink: { text: "Reminder", delayMinutes: 1 } },
  });
  const other = await publish("202");
  await comment("201", "20101", "816");
  const sent = () => call("list_posts", { accountId, status: "published" });
  await eventually(async () => (await sent()).length === 1);
  await message("201", "816", "request");
  await eventually(async () => (await sent()).length === 2);
  assert.equal((await call("list_posts", { accountId, status: "scheduled" }))[0].body, "Reminder");
  await save(accountId, { delaySeconds: 86400 });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 120000 });
  await comment("202", "20201", "817");
  await eventually(async () => (await call("list_posts", { accountId: other.accountId, status: "published" })).length === 1);
  await eventually(async () => (await inspect(accountId)).queue.expired === 1);
  assert.equal(deliveries.filter(d => d.profileId === "201").length, 2);
});
