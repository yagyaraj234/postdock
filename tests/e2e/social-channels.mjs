import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

const receipts = {
  youtube: ["testVideo123", "https://www.youtube.com/watch?v=testVideo123"],
  reddit: ["t3_abc123", "https://www.reddit.com/r/teststudio/comments/abc123/"],
  bluesky: ["at://did:plc:studio/app.bsky.feed.post/example", "https://bsky.app/profile/did:plc:studio/post/example"],
  x: ["654321", "https://x.com/i/web/status/654321"],
};

export default function ({ open, login, connect, call, eventually, deliveries, base }) {
  for (const [channel, [remoteId, permalink]] of Object.entries(receipts)) {
    test("social channels: dashboard connects and MCP publishes to " + channel, async t => {
      const account = await connect(channel, { token: "simulated-" + channel });
      const content = { accountId: account.id, channel, body: "Studio update", kind: "text" };
      if (channel === "reddit") content.providerOptions = { subreddit: "teststudio", title: "Studio update", flairId: "fixture-flair" };
      if (channel === "youtube") {
        const page = await open(t);
        await login(page);
        const upload = await page.request.post(base + "/api/media", {
          headers: { Origin: base, "Content-Type": "video/mp4" },
          data: Buffer.from("000000186674797069736f6d0000000069736f6d6d703431", "hex"),
        });
        assert.equal(upload.status(), 201);
        Object.assign(content, { kind: "video", mediaUrl: (await upload.json()).url,
          providerOptions: { title: "Studio update", privacyStatus: "unlisted", madeForKids: false } });
      }
      const draft = await call("save_post", { ...content, action: "draft", requestId: randomUUID() });
      assert.equal(draft.status, "draft");
      assert.equal(deliveries().filter(row => row.channel === channel).length, 0);
      await call("save_post", { ...content, action: "publish", id: draft.id, revision: draft.revision });
      const post = await eventually(async () => {
        const row = (await call("list_posts", { accountId: account.id })).find(row => row.id === draft.id);
        assert.notEqual(row?.status, "failed", row?.error ?? "Delivery failed");
        return row?.status === "published" && row;
      }, 60000);
      assert.equal(post.remoteId, remoteId);
      assert.equal(post.permalink, permalink);
      assert.deepEqual(deliveries().filter(row => row.channel === channel), [{ channel, operation: "publish" }]);
    });
  }
}
