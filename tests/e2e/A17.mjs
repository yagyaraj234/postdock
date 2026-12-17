import assert from "node:assert/strict";
import test from "node:test";

export default function({ open, login, connect, call, webhook, event, deliveries, eventually, stop, start, navigate, click, pick }) {
  test("A17 repeat participant receives the same variant after restart", async () => {
    const account = await connect("instagram");
    const accountId = account.id;
    const { flows: [saved] } = await call("manage_flow", {
      accountId, name: "Opening split", action: "save", requestId: crypto.randomUUID(),
      draft: { accountId, version: 1, trigger: { type: "any_comment" }, scope: { type: "media", mediaId: "10177" },
        entry: "open", nodes: [{ id: "open", type: "message", text: "A", alternate: "B" }], edges: [] },
    });
    await call("manage_flow", { accountId, action: "publish", id: saved.id, revision: saved.revision });
    const send = async (id, count) => {
      await webhook(event(account, { id }));
      await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === count);
      return deliveries().find(d => d.recipient?.comment_id === id).message.text;
    };
    const first = await send("17001", 1);
    assert.match(first, /^[AB]$/);
    await stop();
    await start();
    assert.equal(await send("17002", 2), first);
  });
}
