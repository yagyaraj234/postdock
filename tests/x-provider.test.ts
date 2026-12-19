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

test("X authorization sends a SHA256 challenge and retains callback state", async () => {
  const { x } = await import("../lib/social/x");
  const url = new URL(await x.authorize({ clientId: "id", clientSecret: "secret", redirectUri: "https://example.org/callback", state: "state", verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk" }));
  assert.equal(url.searchParams.get("state"), "state");
  assert.equal(url.searchParams.get("code_challenge"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("rejects an external media source before contacting the provider", async () => {
  const { x } = await import("../lib/social/x");
  await assert.rejects(x.publish({ kind: "image", mediaUrl: "https://example.net/file.jpg" } as Parameters<typeof x.publish>[0], { token: "test", externalId: "1" }), /Postdock media library/);
});
