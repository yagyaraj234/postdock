import assert from "node:assert/strict";
import test from "node:test";
import { call, follows, profile } from "./harness";
import { comment, deliveries, eventually, message, publish, setReceipt } from "./webhook";

async function offer(id: string) {
  process.env.MCP_ACCOUNT_IDS = (await profile(id)).id;
  return publish(id, {
    nodes: [
      { id: "open", type: "message", text: "Reply for jobs" },
      { id: "wait", type: "wait" },
      { id: "check", type: "follow", strict: true },
      { id: "prompt", type: "message", text: "Follow and reply" },
      { id: "unknown", type: "end" },
      { id: "offer", type: "message", text: "Jobs", links: [{ label: "Apply", url: "https://example.test/" + id }] },
    ],
    edges: [
      { from: "open", exit: "next", to: "wait" },
      { from: "wait", exit: "reply", to: "check" },
      { from: "check", exit: "yes", to: "offer" },
      { from: "check", exit: "no", to: "prompt" },
      { from: "check", exit: "unknown", to: "unknown" },
    ],
    reminders: {
      incompleteFollow: { delayMinutes: 1, text: "Still interested?" },
      unclickedLink: { delayMinutes: 2, text: "Check the link" },
    },
  });
}

function published(accountId: string, count: number) {
  return eventually(async () => (await call("list_posts", { accountId, status: "published" })).length >= count);
}

test("one reminder across incomplete follow and later unclicked link, even while paused", async t => {
  const { id, accountId, revision } = await offer("501");
  follows.set("501:801", false);
  await comment("501", "901", "801");
  await published(accountId, 1);
  await message("501", "801", "a");
  await published(accountId, 2);
  const scheduled = await call("list_posts", { accountId, status: "scheduled" });
  assert.deepEqual(scheduled.map((p: { body: string }) => p.body), ["Still interested?"]);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
  await comment("501", "902", "802");
  await published(accountId, 4);
  await call("manage_flow", { action: "pause", accountId, id, revision });
  follows.set("501:801", true);
  await message("501", "801", "b");
  await published(accountId, 5);
  assert.deepEqual(await call("list_posts", { accountId, status: "scheduled" }), []);
  assert.deepEqual(deliveries.filter(d => d.recipient.id).map(d => d.message.text.split("\n")[0]),
    ["Follow and reply", "Still interested?", "Jobs"]);
});

test("a link receipt replaces an unsent follow reminder with its own delay", async t => {
  const { accountId } = await offer("502");
  follows.set("502:803", false);
  await comment("502", "903", "803");
  await published(accountId, 1);
  await message("502", "803", "a");
  await published(accountId, 2);
  follows.set("502:803", true);
  const before = Date.now();
  await message("502", "803", "b");
  await published(accountId, 3);
  const pending = await call("list_posts", { accountId, status: "scheduled" });
  assert.deepEqual(pending.map((p: { body: string }) => p.body), ["Check the link"]);
  assert.ok(Date.parse(pending[0].scheduledAt) >= before + 120_000);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 121_000 });
  await comment("502", "904", "804");
  await published(accountId, 5);
  assert.deepEqual(deliveries.filter(d => d.profileId === "502" && d.recipient.id).map(d => d.message.text.split("\n")[0]),
    ["Follow and reply", "Jobs", "Check the link"]);
});

test("unknown follow permits one reminder without a prompt and never unlocks the offer", async () => {
  const { accountId } = await offer("503");
  await comment("503", "905", "805");
  await published(accountId, 1);
  await message("503", "805", "ask");
  await eventually(async () => (await call("manage_flow", { action: "outcomes", accountId })).outcomes[0].follow === "unknown");
  const rows = await call("list_posts", { accountId, status: "scheduled" });
  assert.deepEqual(rows.map((p: { body: string }) => p.body), ["Still interested?"]);
  assert.deepEqual(deliveries.filter(d => d.profileId === "503" && d.recipient.id), []);
});

for (const [id, status] of [["504", 429], ["511", 503]] as const) {
  test("a dispatched reminder consumes the opportunity after HTTP " + status, async t => {
    const { accountId } = await offer(id);
    follows.set(id + ":806", false);
    await comment(id, "906", "806");
    await published(accountId, 1);
    await message(id, "806", "request");
    await published(accountId, 2);
    setReceipt(d => d.profileId === id && d.message.text === "Still interested?"
      ? new Response(null, { status }) : Response.json({ message_id: d.id }));
    t.after(() => setReceipt());
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
    await comment(id, "907", "807");
    const result = async () => (await call("list_posts", { accountId })).find((p: { body: string }) => p.body === "Still interested?");
    await eventually(async () => !!(await result()).error);
    assert.equal((await result()).status, "failed");
    assert.equal((await result()).retryAt, null);
    if (status === 503) assert.match((await result()).error, /uncertain/i);
    follows.set(id + ":806", true);
    await message(id, "806", "again");
    await published(accountId, 4);
    assert.deepEqual(await call("list_posts", { accountId, status: "scheduled" }), []);
  });
}

test("publication reserves room for tracked links without exposing a token in drafts", async () => {
  const { accountId, id, name, revision, draft } = await offer("505");
  draft.nodes.find((n: { id: string }) => n.id === "offer").text = "x".repeat(950);
  const { flows: [saved] } = await call("manage_flow", { accountId, id, action: "save", name, revision, draft });
  assert.doesNotMatch(JSON.stringify(saved), /\/c\//);
  await assert.rejects(call("manage_flow", { accountId, id, action: "publish", revision: saved.revision }), /offer.*tracked.*1000/i);
});

test("overdue reminders recheck expiry, opt-out and disconnect before sending", async t => {
  const { accountId } = await offer("506");
  for (const actor of ["808", "809"]) {
    follows.set("506:" + actor, true);
    await comment("506", actor, actor);
  }
  await published(accountId, 2);
  for (const actor of ["808", "809"]) await message("506", actor, "ask-" + actor);
  await published(accountId, 4);
  await message("506", "808", "stop", "STOP");

  const disconnected = await offer("507");
  follows.set("507:810", true);
  await comment("507", "908", "810");
  await published(disconnected.accountId, 1);
  await message("507", "810", "ask");
  await published(disconnected.accountId, 2);
  delete process.env.MCP_ACCOUNT_IDS;
  await call("disconnect_account", { id: disconnected.accountId });
  assert.equal((await call("list_posts", { accountId: disconnected.accountId, status: "cancelled" })).length, 1);

  process.env.MCP_ACCOUNT_IDS = accountId;
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 121_000 });
  await comment("506", "909", "811");
  await published(accountId, 6);
  await eventually(async () => (await call("list_posts", { accountId, status: "cancelled" })).length === 1);
  assert.deepEqual(deliveries.filter(d => d.profileId === "506" && d.message.text === "Check the link").map(d => d.recipient.id), ["809"]);
  follows.set("506:811", true);
  await message("506", "811", "ask-next");
  await published(accountId, 7);
  t.mock.timers.tick(86_400_001);
  await comment("506", "910", "812");
  const cancelled = () => call("list_posts", { accountId, status: "cancelled" });
  await eventually(async () => (await cancelled()).length === 2);
  assert.match(JSON.stringify((await cancelled()).map((p: { error: string }) => p.error)), /expir/i);
  assert.equal(deliveries.filter(d => d.profileId === "506" && d.recipient.id === "811").length, 1);
});

test("simulation previews a single reminder at the independent deadline and explains click suppression", async () => {
  const { accountId } = await offer("508");
  const reply = { type: "reply" };
  const waiting = { type: "follow", state: "no" };
  const followed = { type: "follow", state: "yes", minute: 3 };
  const trace = async (...events: object[]) =>
    (await call("preview_flow", { accountId, scenario: { mediaId: "50877", comment: "link", events } })).steps;
  const reminders = (steps: { type: string; minute: number; text: string }[]) =>
    steps.filter(s => s.type === "reminder").map(s => [s.minute, s.text]);
  assert.deepEqual(reminders(await trace(reply, waiting, followed)), [[1, "Still interested?"]]);
  assert.deepEqual(reminders(await trace(reply, followed)), [[5, "Check the link"]]);
  const clicked = await trace(reply, followed, { type: "click", minute: 4 });
  assert.deepEqual(reminders(clicked), []);
  assert.match(JSON.stringify(clicked), /estimated.*suppress/i);
  assert.deepEqual(reminders(await trace()), []);
});

test("a linked offer keeps its reminder when the sequence ends with a plain DM", async () => {
  process.env.MCP_ACCOUNT_IDS = (await profile("509")).id;
  const { accountId } = await publish("509", {
    nodes: [
      { id: "open", type: "message", text: "Reply" }, { id: "wait", type: "wait" },
      { id: "offer", type: "message", text: "Jobs", links: [{ label: "Apply", url: "https://example.test/jobs" }] },
      { id: "end", type: "message", text: "Good luck" },
    ],
    edges: [
      { from: "open", exit: "next", to: "wait" }, { from: "wait", exit: "reply", to: "offer" },
      { from: "offer", exit: "next", to: "end" },
    ],
    reminders: { unclickedLink: { text: "Check it", delayMinutes: 10 } },
  });
  await comment("509", "123", "456");
  await published(accountId, 1);
  await message("509", "456", "yes");
  await published(accountId, 3);
  const rows = await call("list_posts", { accountId, status: "scheduled" });
  assert.deepEqual(rows.map((p: { body: string }) => p.body), ["Check it"]);
});

test("an old timer during a pending follow lookup cannot consume the later link reminder", async t => {
  const { accountId } = await offer("510");
  follows.set("510:820", false);
  await comment("510", "920", "820");
  await published(accountId, 1);
  await message("510", "820", "ask");
  await published(accountId, 2);
  const lookup = Promise.withResolvers<boolean>();
  let started = false;
  follows.set("510:820", () => { started = true; return lookup.promise; });
  try {
    await message("510", "820", "again");
    await eventually(() => started);
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
    await comment("510", "921", "821");
    await eventually(async () => (await call("list_posts", { accountId, status: "cancelled" })).length === 1);
  } finally {
    lookup.resolve(true);
  }
  await published(accountId, 4);
  const pending = await call("list_posts", { accountId, status: "scheduled" });
  assert.deepEqual(pending.map((p: { body: string }) => p.body), ["Check the link"]);
});

async function linkedOpener(profileId: string) {
  const { accountId, id, revision, name, draft } = await offer(profileId);
  draft.nodes[0].links = [{ label: "Details", url: "https://example.test/details" }];
  const { flows: [saved] } = await call("manage_flow", { accountId, action: "save", id, revision, name, draft });
  await call("manage_flow", { accountId, action: "publish", id, revision: saved.revision });
  return accountId;
}

async function clickOpener(profileId: string) {
  const { GET } = await import("../../app/c/[token]/route");
  const url = deliveries.find(d => d.profileId === profileId)!.message.text.split("Details: ")[1];
  return GET(new Request(url), { params: Promise.resolve({ token: new URL(url).pathname.split("/").at(-1)! }) });
}

test("clicking an opener suppresses a pending incomplete follow reminder without unlocking the offer", async t => {
  const accountId = await linkedOpener("512");
  follows.set("512:831", false);
  await comment("512", "931", "831");
  await published(accountId, 1);
  await message("512", "831", "ask");
  await published(accountId, 2);
  const [pending] = await call("list_posts", { accountId, status: "scheduled" });
  assert.equal(pending.body, "Still interested?");
  assert.equal((await clickOpener("512")).status, 302);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
  await comment("512", "932", "832");
  const timer = async () => (await call("list_posts", { accountId })).find((p: { id: string }) => p.id === pending.id);
  await eventually(async () => ["published", "cancelled"].includes((await timer()).status));
  assert.equal((await timer()).status, "cancelled");
  assert.deepEqual(deliveries.filter(d => d.recipient.id === "831").map(d => d.message.text.split("\n")[0]), ["Follow and reply"]);
});

test("simulating an opener click suppresses a follow reminder before or after scheduling", async () => {
  const accountId = await linkedOpener("513");
  const click = { type: "click" };
  const follow = { type: "follow", state: "no" };
  for (const events of [[follow, click], [click, follow]]) {
    const { steps } = await call("preview_flow", { accountId, scenario: {
      mediaId: "51377", comment: "link", events: [{ type: "reply" }, ...events],
    } });
    assert.equal(steps.some((s: { type: string }) => s.type === "reminder"), false);
  }
});

test("lost delivery receipt preserves the pinned link without confirming or retrying the send", async t => {
  const accountId = await linkedOpener("514");
  setReceipt(() => { throw new DOMException("Receipt lost", "TimeoutError"); });
  t.after(() => setReceipt());
  await comment("514", "934", "834");
  await eventually(async () => (await call("list_posts", { accountId, status: "failed" })).length === 1);
  const redirect = await clickOpener("514");
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get("location"), "https://example.test/details");
  await comment("514", "934", "834");
  assert.equal((await call("manage_flow", { action: "outcomes", accountId })).outcomes[0].status, "uncertain");
  const [row] = await call("list_posts", { accountId });
  assert.equal(row.status, "failed");
  assert.equal(row.retryAt, null);
  assert.equal(deliveries.filter(d => d.profileId === "514").length, 1);
});

test("an optional question after a link preserves the reminder while waiting and after skip", async () => {
  process.env.MCP_ACCOUNT_IDS = (await profile("515")).id;
  const { accountId } = await publish("515", {
    nodes: [
      { id: "open", type: "message", text: "Reply" }, { id: "wait", type: "wait" },
      { id: "offer", type: "message", text: "Jobs", links: [{ label: "Apply", url: "https://example.test/jobs" }] },
      { id: "ask", type: "question", field: "email", purpose: "Send job alerts" },
      { id: "end", type: "end" },
    ],
    edges: [
      { from: "open", exit: "next", to: "wait" }, { from: "wait", exit: "reply", to: "offer" },
      { from: "offer", exit: "next", to: "ask" },
      { from: "ask", exit: "answered", to: "end" }, { from: "ask", exit: "skip", to: "end" },
    ],
    reminders: { unclickedLink: { text: "Check it", delayMinutes: 10 } },
  });
  const { steps } = await call("preview_flow", { accountId, scenario: {
    mediaId: "51577", comment: "link", events: [{ type: "reply" }],
  } });
  assert.equal(steps.at(-1).type, "reminder");
  assert.equal(steps.at(-1).text, "Check it");
  await comment("515", "935", "835");
  await published(accountId, 1);
  await message("515", "835", "ask");
  await published(accountId, 3);
  const scheduled = () => call("list_posts", { accountId, status: "scheduled" });
  const pending = await scheduled();
  assert.deepEqual(pending.map((p: { body: string }) => p.body), ["Check it"]);
  await message("515", "835", "skipped", "skip");
  assert.equal((await call("manage_flow", { accountId, action: "outcomes" })).outcomes[0].status, "completed");
  assert.deepEqual(await scheduled(), pending);
});
