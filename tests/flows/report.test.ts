import assert from "node:assert/strict";
import test from "node:test";
import { call, follows } from "./harness";
import { comment, deliveries, eventually, message, publish, setReceipt } from "./webhook";

function published(accountId: string, count: number) {
  return eventually(async () => (await call("list_posts", { accountId, status: "published" })).length >= count);
}

async function report(accountId: string, filters = {}) {
  return (await call("manage_flow", { accountId, action: "report", ...filters })).report;
}

test("signed replays count once and estimated clicks use all eligible people as denominator", async () => {
  const { accountId } = await publish("141", { nodes: [
    { id: "open", type: "message", text: "Reply for jobs" },
    { id: "wait", type: "wait" },
    { id: "offer", type: "message", text: "Jobs", links: [{ label: "Apply", url: "https://example.test/jobs" }] },
  ] });
  process.env.MCP_ACCOUNT_IDS = accountId;
  for (const id of ["801", "801", "802"]) await comment("141", id, "11111" + id);
  await published(accountId, 2);
  await message("141", "11111801", "interested");
  await published(accountId, 3);
  const url = deliveries.find(d => d.recipient.id === "11111801")!.message.text.split("Apply: ")[1];
  const { GET } = await import("../../app/c/[token]/route");
  for (let i = 0; i < 2; i++)
    assert.equal((await GET(new Request(url), { params: Promise.resolve({ token: new URL(url).pathname.split("/").at(-1)! }) })).status, 302);

  const [row] = await report(accountId);
  assert.equal(row.matches, 2);
  assert.equal(row.eligiblePeople, 2);
  assert.equal(row.acceptedOpeners, 2);
  assert.equal(row.responders, 1);
  assert.equal(row.linksSent, 1);
  assert.equal(row.estimatedClickers, 1);
  assert.equal(row.estimatedClicksPerEligiblePerson, 0.5);
  assert.doesNotMatch(JSON.stringify(row), /1111180|interested|Apply|\/c\//);
});

test("reports keep pinned versions and isolate profiles, media and inclusive UTC start dates", async () => {
  delete process.env.MCP_ACCOUNT_IDS;
  const flow = await publish("142", { scope: { type: "profile" } });
  const { accountId, id, name, revision, draft, activeVersionId } = flow;
  process.env.MCP_ACCOUNT_IDS = accountId;
  const today = new Date().toISOString().slice(0, 10);
  await comment("142", "811", "901");
  await published(accountId, 1);
  draft.nodes[0].text = "New opener";
  const { flows: [saved] } = await call("manage_flow", { accountId, action: "save", id, name, revision, draft });
  await call("manage_flow", { accountId, action: "publish", id, revision: saved.revision });
  await message("142", "901", "reply");
  await comment("142", "812", "902", "link", "14299");
  await published(accountId, 3);
  const [pinned] = await report(accountId, { id, versionId: activeVersionId, from: today, through: today });
  assert.equal(pinned.versionId, activeVersionId);
  assert.equal(pinned.responders, 1);
  assert.equal(pinned.firstStart.slice(0, 10), today);
  assert.equal((await report(accountId)).length, 2);
  assert.deepEqual(await report(accountId, { mediaId: "14277" }), [pinned]);
  assert.deepEqual(await report(accountId, { through: "2020-01-01" }), []);
  assert.deepEqual(await report(accountId, { from: "2090-01-01" }), []);
  await assert.rejects(report(accountId, { from: "2026-12-01", through: "2026-11-01" }), /date/i);
  await assert.rejects(report(crypto.randomUUID()), /account|denied|scope/i);
  assert.deepEqual(await report(accountId, { mediaId: "14177" }), []);
});

test("checks retain unknown outcomes, count only confirmed changes and distinguish reminder receipts", async t => {
  delete process.env.MCP_ACCOUNT_IDS;
  const { accountId } = await publish("143", {
    nodes: [
      { id: "open", type: "message", text: "Reply for jobs" },
      { id: "wait", type: "wait" },
      { id: "check", type: "follow", strict: true },
      { id: "prompt", type: "message", text: "Follow and reply" },
      { id: "unknown", type: "end" },
      { id: "offer", type: "message", text: "Jobs", links: [{ label: "Apply", url: "https://example.test/jobs" }] },
    ],
    edges: [
      { from: "open", exit: "next", to: "wait" }, { from: "wait", exit: "reply", to: "check" },
      { from: "check", exit: "yes", to: "offer" }, { from: "check", exit: "no", to: "prompt" },
      { from: "check", exit: "unknown", to: "unknown" },
    ],
    reminders: { unclickedLink: { delayMinutes: 1, text: "Check the link" } },
  });
  process.env.MCP_ACCOUNT_IDS = accountId;
  for (const actor of ["711", "712"]) {
    await comment("143", actor, actor);
    await published(accountId, actor === "711" ? 1 : 4);
    if (actor === "711") follows.set("143:" + actor, false);
    await message("143", actor, "ask" + actor);
    await eventually(async () => (await call("manage_flow", { action: "outcomes", accountId })).outcomes[0].status === "waiting"
      && (await call("manage_flow", { action: "outcomes", accountId })).outcomes[0].checks === 1);
    follows.set("143:" + actor, true);
    await message("143", actor, "again" + actor);
    await published(accountId, actor === "711" ? 3 : 5);
  }
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
  await comment("143", "713", "713");
  await published(accountId, 8);
  const [row] = await report(accountId);
  assert.equal(row.checks, 4);
  assert.equal(row.unknownChecks, 1);
  assert.equal(row.confirmedChanges, 1);
  assert.equal(row.remindersSent, 2);
  assert.equal(row.responses, 4);
  assert.equal(row.responders, 2);
});

test("report separates repeat skips, failed steps and uncertain receipts without exposing reasons from provider logs", async t => {
  delete process.env.MCP_ACCOUNT_IDS;
  const { accountId } = await publish("144", { oncePerPost: true });
  process.env.MCP_ACCOUNT_IDS = accountId;
  setReceipt(({ recipient }) => {
    if (recipient.comment_id === "842") throw new DOMException("Timed out", "TimeoutError");
    return Response.json({ error: { code: 100 } }, { status: 400 });
  });
  t.after(() => setReceipt());
  for (const id of ["841", "842", "843", "843"]) await comment("144", id, id === "841" ? "741" : "742");
  await eventually(async () => (await call("list_posts", { accountId, status: "failed" })).length === 2);
  const [row] = await report(accountId);
  assert.equal(row.matches, 3);
  assert.equal(row.eligiblePeople, 2);
  assert.equal(row.acceptedOpeners, 0);
  assert.equal(row.skips, 1);
  assert.equal(row.failures, 1);
  assert.equal(row.uncertain, 1);
  assert.deepEqual(row.issues, { "open · private failed": 1, "open · private uncertain": 1, "Repeat on post": 1 });
});

test("two links clicked by one person count separately from clicker share", async () => {
  delete process.env.MCP_ACCOUNT_IDS;
  const { accountId } = await publish("145", {
    nodes: [{ id: "open", type: "message", text: "Jobs", links: [
      { label: "Apply", url: "https://example.test/jobs" },
      { label: "Locations", url: "https://example.test/cities" },
    ] }], edges: [],
  });
  process.env.MCP_ACCOUNT_IDS = accountId;
  for (const id of ["861", "862"]) await comment("145", id, id);
  await published(accountId, 2);
  const urls = deliveries.find(d => d.profileId === "145")!.message.text.match(/http:\/\/\S+/g)!;
  assert.equal(urls.length, 2);
  const { GET } = await import("../../app/c/[token]/route");
  for (const url of [urls[0], ...urls])
    assert.equal((await GET(new Request(url), { params: Promise.resolve({ token: new URL(url).pathname.split("/").at(-1)! }) })).status, 302);
  const [row] = await report(accountId);
  assert.equal(row.estimatedClicksPerEligiblePerson, 1);
  assert.equal(row.estimatedClicks, 2);
  assert.equal(row.estimatedClickers, 1);
  assert.equal(row.estimatedClickerShare, 0.5);
});
