import assert from "node:assert/strict";
import test from "node:test";
import { call, follows, profile } from "./harness";
import { comment, deliveries, eventually, message, publish, webhook } from "./webhook";

const { GET } = await import("../../app/c/[token]/route");

async function destination(text: string) {
  const [label, url] = text.split("Hyderabad: ");
  assert.equal(label, "Apply\n");
  const response = await GET(new Request(url), { params: Promise.resolve({ token: new URL(url).pathname.split("/").at(-1)! }) });
  return response.headers.get("location");
}

async function strict(id: string) {
  process.env.MCP_ACCOUNT_IDS = (await profile(id)).id;
  return publish(id, {
    nodes: [
      { id: "opener", type: "message", text: "Reply for jobs" },
      { id: "consent", type: "wait" },
      { id: "check", type: "follow", strict: true },
      { id: "prompt", type: "message", text: "Follow and reply again" },
      { id: "unknown", type: "end" },
      { id: "offer", type: "message", text: "Apply", links: [{ label: "Hyderabad", url: "https://example.org/" + id }] },
    ],
    entry: "opener",
    edges: [
      { from: "opener", exit: "next", to: "consent" },
      { from: "consent", exit: "reply", to: "check" },
      { from: "check", exit: "yes", to: "offer" },
      { from: "check", exit: "no", to: "prompt" },
      { from: "check", exit: "unknown", to: "unknown" },
    ],
  });
}

function published(accountId: string, count: number) {
  return eventually(async () => (await call("list_posts", { accountId, status: "published" })).length >= count);
}

test("only a consenting known follower receives the correct labelled link", async () => {
  const { accountId } = await strict("401");
  follows.set("401:811", true);
  follows.set("401:812", true);
  await comment("401", "941", "811");
  await comment("401", "942", "812");
  await published(accountId, 2);
  await message("401", "811", "yes");
  await published(accountId, 3);
  const offers = deliveries.filter(d => d.profileId === "401" && d.recipient.id);
  assert.deepEqual(offers.map(d => d.recipient.id), ["811"]);
  assert.equal(await destination(offers[0].message.text), "https://example.org/401");
});

test("double taps while false release no offer and a fresh positive unlocks it once", async () => {
  const { accountId } = await strict("402");
  follows.set("402:813", false);
  await comment("402", "943", "813");
  await published(accountId, 1);
  await message("402", "813", "reply", "I follow");
  await published(accountId, 2);
  const [prompt] = (await call("list_posts", { accountId })).filter((p: {body: string}) => p.body.startsWith("Follow"));
  assert.equal(prompt.body, "Follow and reply again\nProfile: https://www.instagram.com/user402/");
  const tap = (mid: string) => webhook({ id: "402", messaging: [{
    sender: { id: "813" }, recipient: { id: "402" }, timestamp: Date.now(),
    postback: { mid, payload: "flow:" + prompt.id },
  }] });
  await Promise.all([tap("a"), tap("b")]);
  await eventually(async () => {
    const { status, checks, follow } = await outcome(accountId);
    return status === "waiting" && checks >= 2 && follow === "no";
  });
  assert.equal((await call("list_posts", { accountId })).length, 2);
  follows.set("402:813", true);
  await Promise.all([tap("c"), tap("d")]);
  await published(accountId, 3);
  const sent = deliveries.filter(d => d.profileId === "402").map(d => d.message.text);
  assert.deepEqual([...sent.slice(0, -1), await destination(sent.at(-1)!)],
    ["Reply for jobs", prompt.body, "https://example.org/402"]);
});

async function outcome(accountId: string) {
  const result = await call("manage_flow", { accountId, action: "outcomes" });
  assert.doesNotMatch(JSON.stringify(result), /participant|draft|sourceEvent|remoteId|consent-text/);
  return result.outcomes[0];
}

test("unknown status, revoked policy and expiry have distinct outcomes without participant details", async t => {
  const { accountId } = await strict("403");
  await comment("403", "944", "814");
  await published(accountId, 1);
  follows.set("403:814", "true");
  await message("403", "814", "ask", "consent-text");
  await eventually(async () => (await outcome(accountId)).follow === "unknown");
  assert.match((await outcome(accountId)).reason, /unknown/i);
  delete process.env.POSTDOCK_SIMULATE_STRICT_POLICY;
  try {
    follows.set("403:814", true);
    await message("403", "814", "again");
    await eventually(async () => (await outcome(accountId)).follow === "unsupported");
    assert.match((await outcome(accountId)).reason, /unavailable/i);
  } finally {
    process.env.POSTDOCK_SIMULATE_STRICT_POLICY = "1";
  }
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 86400001 });
  await message("403", "814", "late");
  assert.match((await outcome(accountId)).reason, /expired/i);
  assert.equal((await call("list_posts", { accountId })).length, 1);
  await assert.rejects(outcome(crypto.randomUUID()), /outside MCP/);
});

test("simulation previews the account profile and stops at the same bounded recheck limit", async () => {
  const { accountId } = await strict("404");
  const { steps } = await call("preview_flow", { accountId, scenario: {
    comment: "link", mediaId: "40477", events: [{ type: "reply" },
      ...Array(4).fill({ type: "follow", state: "no" }), { type: "follow", state: "yes" }],
  } });
  assert.deepEqual(steps.filter((s: { type: string }) => s.type === "dm").map((s: { text: string }) => s.text),
    ["Reply for jobs", "Follow and reply again\nProfile: https://www.instagram.com/user404/"]);
  assert.match(JSON.stringify(steps), /limit reached/i);
});

test("a delayed positive after expiry never records a verified follow or moves to the offer", async t => {
  const { accountId } = await strict("405");
  await comment("405", "945", "815");
  await published(accountId, 1);
  const lookup = Promise.withResolvers<boolean>();
  let started = false;
  follows.set("405:815", () => { started = true; return lookup.promise; });
  await message("405", "815", "ask");
  await eventually(() => started);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 86400001 });
  lookup.resolve(true);
  await eventually(async () => (await outcome(accountId)).checks === 1);
  const result = await outcome(accountId);
  assert.deepEqual([result.status, result.nodeId, result.follow], ["expired", "check", null]);
  assert.equal((await call("list_posts", { accountId })).length, 1);
});

test("STOP during a pending lookup cancels the run and a late result cannot unlock it", async () => {
  const { accountId } = await strict("406");
  await comment("406", "946", "816");
  await published(accountId, 1);
  const lookup = Promise.withResolvers<boolean>();
  let started = false;
  follows.set("406:816", () => { started = true; return lookup.promise; });
  await message("406", "816", "ask");
  try {
    await eventually(() => started);
    await message("406", "816", "stop", "STOP");
  } finally {
    lookup.resolve(true);
  }
  await message("406", "816", "retry");
  assert.equal((await outcome(accountId)).status, "canceled");
  assert.equal((await call("list_posts", { accountId })).length, 1);
});

test("publication reserves space for the full Instagram profile URL even after handle changes", async () => {
  const { accountId, id, draft, revision, name } = await strict("407");
  const max = 1000 - "\nProfile: https://www.instagram.com/".length - 30 - 1;
  draft.nodes[3].text = "a".repeat(max);
  await call("preview_flow", { accountId, flow: draft });
  draft.nodes[3].text += "b";
  const result = await call("manage_flow", { accountId, id, action: "save", draft, revision, name });
  await assert.rejects(call("manage_flow", { accountId, id, action: "publish", revision: result.flows[0].revision }),
    /prompt.*profile.*1000/i);
});
