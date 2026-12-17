import assert from "node:assert/strict";
import { afterEach, test, type TestContext } from "node:test";
import { call, profile } from "./harness";
import { comment, eventually, publish } from "./webhook";

afterEach(() => { delete process.env.MCP_ACCOUNT_IDS; });

async function scope(t: TestContext, ...ids: string[]) {
  const profiles = await Promise.all(ids.map(id => profile(id)));
  process.env.MCP_ACCOUNT_IDS = profiles.map(p => p.id).join(",");
  const replies: { id: string; text: string }[] = [];
  const provider = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    const match = url.match(/\/(\d+)\/replies$/);
    if (!match) return provider(url, init);
    replies.push({ id: match[1], text: JSON.parse(String(init.body)).message });
    return Response.json({ id: "reply-" + match[1] });
  });
  return replies;
}

test("concurrent comments and replays receive one response set per participant, post and profile", async t => {
  const replies = await scope(t, "121", "122");
  const options = { scope: { type: "profile" }, oncePerPost: true, publicReplies: ["Check your inbox"] };
  const first = await publish("121", options);
  const second = await publish("122", options);
  await Promise.all(["400", "401", "400"].map(id => comment("121", id, "777")));
  await comment("121", "402", "777", "link", "12199");
  await comment("122", "400", "777");
  const read = (accountId: string) => call("list_posts", { accountId, status: "published" });
  await eventually(async () => (await read(first.accountId)).length >= 4 && (await read(second.accountId)).length >= 2);
  assert.equal((await call("list_posts", { accountId: first.accountId })).length, 4);
  assert.equal((await read(second.accountId)).length, 2);
  assert.equal(replies.length, 3);
});
