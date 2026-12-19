import test from "node:test";
import assert from "node:assert/strict";
import { publishX } from "../lib/social/x";

test("published X post returns its provider ID and live link", async t => {
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://api.x.com/2/tweets");
    assert.deepEqual(JSON.parse(String(init.body)), { text: "hello" });
    return Response.json({ data: { id: "123" } }, { status: 201 });
  });
  assert.deepEqual(await publishX("token", "hello"), {
    id: "123", url: "https://x.com/i/web/status/123",
  });
});
