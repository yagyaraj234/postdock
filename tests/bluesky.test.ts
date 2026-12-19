import test from "node:test";
import assert from "node:assert/strict";
import { publishBluesky } from "../lib/social/bluesky";

test("publishes a link with UTF-8 offsets and returns its destination", async (t) => {
  const uri = "at://did:plc:alice/app.bsky.feed.post/123";
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { record, repo } = JSON.parse(String(init.body));
    assert.equal(repo, "did:plc:alice");
    assert.deepEqual(record.facets[0].index, { byteStart: 5, byteEnd: 24 });
    return Response.json({ uri, cid: "cid" });
  });
  assert.deepEqual(await publishBluesky("did:plc:alice", "token", "👋 https://example.com"), {
    id: uri, url: "https://bsky.app/profile/did:plc:alice/post/123",
  });
});

test("direct message resolves an eligible conversation then checks the sender receipt", async t => {
  const { blueskyDm } = await import("../lib/social/bluesky");
  const recipient = "did:plc:recipient";
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get("atproto-proxy"), "did:web:api.bsky.chat#bsky_chat");
    calls.push(new URL(url).pathname.split(".").pop()!);
    if (calls.length === 1) return Response.json({convo:{id:"c",members:[{did:recipient}]}});
    assert.deepEqual(JSON.parse(String(init.body)), {convoId:"c",message:{text:"hello"}});
    return Response.json({id:"m",text:"hello"});
  });
  assert.equal(await blueskyDm("token",recipient,"hello"), "m");
  assert.deepEqual(calls, ["getConvoForMembers","sendMessage"]);
});

test("rejects foreign image sources before contacting a provider", async () => {
  const { bluesky } = await import("../lib/social/bluesky");
  const foreign = {kind:"image",body:"photo",mediaUrl:"https://invalid.example/photo.jpg"};
  await assert.rejects(bluesky.publish(foreign as never,{externalId:"did:plc:alice",token:"token"}), /Postdock image upload/);
});
