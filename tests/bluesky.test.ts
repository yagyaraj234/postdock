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
