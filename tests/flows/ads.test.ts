import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { call, profile } from "./harness";
import { deliveries, eventually, message, publish, webhook } from "./webhook";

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
