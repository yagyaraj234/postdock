import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { call, profile } from "./harness";
import { comment, deliveries, eventually, message, publish, webhook } from "./webhook";

beforeEach(() => { process.env.INSTAGRAM_CONFIG_ID = "123456"; });

const ad = (adId: string, event = "referral") => ({ type: "ad", event, adId });

test("ad targeting requires an eligible login, simulation and ownership of the selected ad", async () => {
  delete process.env.INSTAGRAM_CONFIG_ID;
  const { id: accountId } = await profile("401");
  await assert.rejects(call("manage_flow", { action: "ads", accountId }), /Unified Login/);
  process.env.INSTAGRAM_CONFIG_ID = "123456";
  const { id } = await profile("401");
  const { ads } = await call("manage_flow", { action: "ads", accountId: id });
  assert.equal(ads[0].id, "40101");
  await assert.rejects(publish("402", { scope: ad("40101") }), /ad ownership/i);
  await assert.rejects(publish("401", { scope: ad("40199") }), /ad ownership/i);
  const saved = await publish("401", { scope: ad("40101") });
  delete process.env.POSTDOCK_SIMULATION;
  try {
    await assert.rejects(call("manage_flow", { action: "publish", accountId, id: saved.id, revision: saved.revision }), /simulation/i);
  } finally {
    process.env.POSTDOCK_SIMULATION = "1";
  }
});

function referral(id: string, sender: string, mid: string, ad_id: string, text = "link") {
  return webhook({ id, messaging: [{
    sender: { id: sender }, recipient: { id }, timestamp: Date.now(),
    message: { mid, text, referral: { source: "ADS", ad_id } },
  }] });
}

test("a signed ad referral wins once over generic DM, rejecting foreign ads, empty clicks and STOP", async () => {
  const { accountId } = await publish("403", { scope: ad("40301") });
  await publish("404", { scope: ad("40401") });
  await publish("403", { scope: { type: "dm" }, nodes: [{ id: "open", type: "message", text: "Generic" }], edges: [] });
  await referral("403", "701", "other", "40401");
  await referral("403", "702", "empty", "40301", "");
  await message("403", "703", "quit", "STOP");
  await referral("403", "703", "opted", "40301");
  const send = () => referral("403", "704", "valid", "40301");
  await Promise.all([send(), send()]);
  assert.equal((await call("list_posts")).length, 1);
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 1);
  assert.deepEqual(deliveries.map(d => [d.profileId, d.recipient.id, d.message.text]), [["403", "704", "Reply for 403"]]);
});

test("ad comments get one private reply on the verified creative and clicks cannot advance the wait", async () => {
  const { accountId } = await publish("405", {
    scope: ad("40501", "comment"), nodes: [
      { id: "open", type: "message", text: "Ad", links: [{ label: "Details", url: "https://example.test/details" }] },
      { id: "wait", type: "wait" }, { id: "offer", type: "message", text: "After reply" },
    ],
  });
  await publish("405", { scope: { type: "profile" } });
  const post = (id: string, ad_id: unknown, mediaId = "40577") => webhook({ id: "405", time: Date.now(), changes: [{
    field: "comments", value: { id, ad_id, text: "link", media: { id: mediaId }, from: { id: "705" } },
  }] });
  await post("501", "40401");
  await post("502", "40501", "40578");
  await post("503", null);
  await Promise.all([post("504", "40501"), post("504", "40501")]);
  const posts = () => call("list_posts", { accountId });
  assert.equal((await posts()).length, 1);
  await eventually(async () => (await posts())[0].status === "published");
  const reply = deliveries.find(d => d.profileId === "405")!;
  assert.deepEqual(reply.recipient, { comment_id: "504" });
  const url = reply.message.text.match(/^Ad\nDetails: (http:\/\/.*)$/)![1];
  const { GET } = await import("../../app/c/[token]/route");
  assert.equal((await GET(new Request(url), { params: Promise.resolve({ token: new URL(url).pathname.split("/").at(-1)! }) })).status, 302);
  assert.equal((await posts()).length, 1);
  await message("405", "705", "reply");
  await eventually(() => deliveries.some(d => d.recipient.id === "705" && d.message.text === "After reply"));
  await post("505", undefined);
  await eventually(() => deliveries.some(d => d.recipient.comment_id === "505" && d.message.text === "Reply for 405"));
});

const disclosure = "Reply YES TRACK to share this reply as an ad conversion. Any other reply continues privately.";
function tracked(id: string, adId: string) {
  return publish(id, {
    scope: { ...ad(adId), conversion: "consented_reply" },
    nodes: [
      { id: "open", type: "message", text: "Hello. " + disclosure }, { id: "wait", type: "wait" },
      { id: "offer", type: "message", text: "Here" },
    ],
  });
}

test("only a consented response after an ad opener receipt dispatches one simulated conversion", async () => {
  const { accountId, activeVersionId } = await tracked("406", "40601");
  const report = async () => (await call("manage_flow", { action: "ads", accountId })).conversions;
  const sent = (total: number) => eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === total);
  await referral("406", "706", "first", "40601");
  await sent(1);
  await message("406", "706", "no-consent", "yes");
  await sent(2);
  assert.deepEqual(await report(), []);
  await referral("406", "707", "next", "40601");
  await sent(3);
  const submit = () => message("406", "707", "consent", "YES TRACK");
  await Promise.all([submit(), submit()]);
  await sent(4);
  assert.deepEqual(await report(), [{
    adId: "40601", event: "referral", versionId: activeVersionId, outcome: "consented_reply",
    dispatched: 1, accepted: 1, rejected: 0, attributed: null, simulated: true,
  }]);
  await assert.rejects(publish("406", { scope: { ...ad("40601"), conversion: "consented_reply" } }), /disclosure/);
});

test("a rejected conversion cannot repeat the ad conversation or claim attribution", async () => {
  const { accountId, activeVersionId } = await tracked("407", "40702");
  await referral("407", "708", "reject", "40702");
  const sent = async () => (await call("list_posts", { accountId, status: "published" })).length;
  await eventually(async () => await sent() === 1);
  const submit = () => message("407", "708", "replay", "YES TRACK");
  await submit();
  await eventually(async () => await sent() === 2);
  await submit();
  assert.deepEqual((await call("manage_flow", { action: "ads", accountId })).conversions, [{
    adId: "40702", event: "referral", versionId: activeVersionId, outcome: "consented_reply",
    dispatched: 1, accepted: 0, rejected: 1, attributed: null, simulated: true,
  }]);
  assert.equal((await call("list_posts", { accountId })).length, 2);
});

test("ad attribution uses the verified creative's media and pinned flow version", async () => {
  const { accountId, activeVersionId } = await publish("408", { scope: ad("40801") });
  await referral("408", "709", "report", "40801");
  const { report } = await call("manage_flow", { action: "report", accountId, mediaId: "40877" });
  assert.equal(report.length, 1);
  assert.equal(report[0].versionId, activeVersionId);
});

test("a referral nested on a postback cannot release an unrelated private offer", async () => {
  const { accountId } = await publish("409");
  await comment("409", "506", "710");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 1);
  const [post] = await call("list_posts", { accountId });
  await webhook({ id: "409", messaging: [{
    sender: { id: "710" }, recipient: { id: "409" }, timestamp: Date.now(),
    postback: { mid: "postback", payload: "flow:" + post.id, referral: { source: "ADS", ad_id: "40901" } },
  }] });
  assert.equal((await call("list_posts", { accountId })).length, 1);
});

test("ad simulation selects only the chosen creative and event, without disclosing private data", async () => {
  const { accountId, id } = await publish("410", { scope: ad("41001") });
  const other = await publish("410", { scope: ad("41001", "comment") });
  await publish("410", { scope: { type: "dm" } });
  const preview = (event: string, adId = "41001", comment = "link") => call("preview_flow", {
    accountId, scenario: { comment, ad: { event, adId } },
  });
  assert.equal((await preview("referral")).winner.id, id);
  assert.equal((await preview("comment")).winner.id, other.id);
  assert.equal((await preview("referral", undefined, "STOP")).winner, null);
  await assert.rejects(preview("referral", "41101"), /ad ownership/);
  const foreign = await profile("411");
  process.env.MCP_ACCOUNT_IDS = accountId;
  try {
    await assert.rejects(call("manage_flow", { action: "ads", accountId: foreign.id }));
    assert.equal((await call("manage_flow", { action: "ads", accountId })).ads.length, 2);
  } finally {
    delete process.env.MCP_ACCOUNT_IDS;
  }
});

test("both opener variants must disclose the ad conversion before publication", async () => {
  const nodes = [
    { id: "open", type: "message", text: "A. " + disclosure, alternate: "B" },
    { id: "wait", type: "wait" }, { id: "offer", type: "message", text: "Here" },
  ];
  const scope = { ...ad("41201"), conversion: "consented_reply" };
  await assert.rejects(publish("412", { scope, nodes }), /disclosure/);
  nodes[0].alternate = "B. " + disclosure;
  const { accountId } = await publish("412", { scope, nodes });
  await referral("412", "711", "ab", "41201");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 1);
  assert.match(deliveries.find(d => d.profileId === "412")!.message.text, /^[AB]\. Reply YES TRACK/);
  await message("412", "711", "track", "YES TRACK");
  assert.equal((await call("manage_flow", { action: "ads", accountId })).conversions[0].accepted, 1);
});

test("an opener preview cannot claim a foreign creative even with another ad in the scenario", async () => {
  const { id: accountId } = await profile("413");
  const flow = { ...await call("preview_flow", { accountId, sample: "direct" }), scope: ad("41401") };
  const scenario = { ad: { adId: "41301", event: "referral" }, comment: "link" };
  await assert.rejects(call("preview_flow", { accountId, flow }), /ad ownership/);
  await assert.rejects(call("preview_flow", { accountId, flow, scenario }), /ad ownership/);
});

test("retargeting or copying a tracked ad cannot publish a stale disclosure in either opener", async () => {
  const { accountId, id, revision, draft } = await tracked("415", "41501");
  const dm = { ...draft, scope: { type: "dm" } };
  for (const node of [{ text: disclosure }, { text: "Private", alternate: disclosure }]) {
    const flow = { ...dm, nodes: [{ ...dm.nodes[0], ...node }, ...dm.nodes.slice(1)] };
    await assert.rejects(call("preview_flow", { accountId, flow }), /disclosure/);
  }
  const { flows: [copy] } = await call("manage_flow", {
    action: "copy", accountId, id, revision, destinationId: accountId, requestId: crypto.randomUUID(), name: "New target",
  });
  const flow = { ...copy.draft, scope: { type: "dm" } };
  await assert.rejects(call("preview_flow", { accountId, flow }), /disclosure/);
});
