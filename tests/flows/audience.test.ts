import assert from "node:assert/strict";
import test from "node:test";
import { call } from "./harness";
import { comment, deliveries, eventually, message, publish, setReceipt } from "./webhook";

const question = { id: "ask", type: "question", field: "email", purpose: "Send job alerts" };
function survey(ask: typeof question & { choices?: string[] } = question) {
  return {
    nodes: [
      { id: "open", type: "message", text: "Reply to start" },
      { id: "wait", type: "wait" },
      ask,
      { id: "yes", type: "message", text: "Thanks!" },
      { id: "no", type: "message", text: "Skipped" },
    ],
    edges: [
      { from: "open", exit: "next", to: "wait" },
      { from: "wait", exit: "reply", to: "ask" },
      { from: "ask", exit: "answered", to: "yes" },
      { from: "ask", exit: "skip", to: "no" },
    ],
  };
}
async function nextDelivery(action: () => Promise<Response>) {
  const i = deliveries.length;
  assert.equal((await action()).status, 200);
  await eventually(() => deliveries.length > i);
  return deliveries[i].message.text;
}
async function start(id: string, participantId: string) {
  assert.equal(await nextDelivery(() => comment(id, String(Date.now()), participantId)), "Reply to start");
  return answer(id, participantId, "start");
}
function answer(id: string, participantId: string, text: string) {
  return nextDelivery(() => message(id, participantId, crypto.randomUUID(), text));
}

test("optional email asks for consent, retries invalid input, skips and reuses a permitted answer", async () => {
  await publish("221", survey());
  assert.match(await start("221", "901"), /email.*Send job alerts.*30 days.*SKIP/is);
  assert.match(await answer("221", "901", "YES invalid"), /invalid.*SKIP/is);
  assert.equal(await answer("221", "901", "skip"), "Skipped");
  assert.match(await start("221", "901"), /email/);
  assert.equal(await answer("221", "901", "YES test@example.com"), "Thanks!");
  assert.equal(await start("221", "901"), "Thanks!");
});

test("profiles sharing a participant have separate answers and redacted MCP reads", async t => {
  const first = await publish("222", survey());
  const second = await publish("223", survey());
  const accountId = first.accountId;
  await start("222", "902");
  assert.equal(await answer("222", "902", "YES private@example.org"), "Thanks!");
  assert.match(await start("223", "902"), /email/);
  const count = (accountId: string) => call("manage_audience", { accountId, action: "count", field: "email" });
  assert.deepEqual(await count(accountId), { count: 1 });
  assert.deepEqual(await count(second.accountId), { count: 0 });
  for (const result of [
    await call("list_posts", { accountId }), await call("manage_flow", { accountId, action: "list" }),
    await call("manage_audience", { accountId, action: "list" }),
  ]) assert.doesNotMatch(JSON.stringify(result), /private@example.org|"902"/);
  process.env.MCP_ACCOUNT_IDS = accountId;
  t.after(() => { delete process.env.MCP_ACCOUNT_IDS; process.env.MCP_SCOPE = "full"; });
  await assert.rejects(count(second.accountId), /outside MCP access/);
  await assert.rejects(call("manage_audience", { accountId, action: "export" }));
  process.env.MCP_SCOPE = "read";
  await assert.rejects(count(accountId), /not found/i);
});

test("saved segments include only approved choices and remove opted-out people", async () => {
  const { accountId } = await publish("224", survey({ ...question, field: "city", choices: ["Pune", "Delhi"] }));
  const audience = (command: object) => call("manage_audience", { accountId, ...command });
  const { segmentId } = await audience({ action: "save", name: "Local", field: "city", value: "Pune" });
  assert.ok(segmentId);
  assert.deepEqual(await audience({ action: "list" }), { segments: [{ id: segmentId, name: "Local", field: "city" }] });
  await start("224", "903");
  assert.match(await answer("224", "903", "Pune"), /Invalid/);
  assert.equal(await answer("224", "903", "YES Mumbai"), "Skipped");
  await start("224", "904");
  assert.equal(await answer("224", "904", "YES Pune"), "Thanks!");
  await start("224", "905");
  assert.equal(await answer("224", "905", "YES Delhi"), "Thanks!");
  const count = () => audience({ action: "count", segmentId });
  assert.deepEqual(await count(), { count: 1 });
  await message("224", "904", "stop", "STOP");
  assert.deepEqual(await count(), { count: 0 });
  assert.deepEqual(await audience({ action: "count", field: "city" }), { count: 1 });
  await assert.rejects(audience({ action: "save", name: "Leak", field: "email", value: "test@example.com" }));
  const other = await publish("225", survey());
  await assert.rejects(audience({ accountId: other.accountId, action: "count", segmentId }));
});

test("a different purpose asks again and answers expire after 30 days", async t => {
  const { accountId } = await publish("226", survey());
  await start("226", "906");
  await answer("226", "906", "YES expire@example.com");
  const count = () => call("manage_audience", { accountId, action: "count", field: "email" });
  assert.deepEqual(await count(), { count: 1 });
  await publish("226", survey({ ...question, purpose: "Send interview tips" }));
  assert.match(await start("226", "906"), /Send interview tips/);
  await answer("226", "906", "SKIP");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 31 * 86400000 });
  assert.deepEqual(await count(), { count: 0 });
});

test("STOP before the question receipt suppresses a replayed pending answer", async () => {
  const { accountId } = await publish("227", survey());
  const count = () => call("manage_audience", { accountId, action: "count", field: "email" });
  const receipt = Promise.withResolvers<Response>();
  setReceipt(d => d.message.text.includes("Optional email") ? receipt.promise : Response.json({ message_id: d.id }));
  const early = () => message("227", "907", "early", "YES pending@example.org");
  try {
    await start("227", "907");
    await Promise.all([early(), early()]);
    assert.deepEqual(await count(), { count: 0 });
    await message("227", "907", "stop", "STOP");
  } finally {
    setReceipt();
    receipt.resolve(Response.json({ message_id: "accepted" }));
  }
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 2);
  await early();
  assert.deepEqual(await count(), { count: 0 });
  assert.equal((await call("list_posts", { accountId })).length, 2);
});
