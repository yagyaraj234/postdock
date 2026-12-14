import test from "node:test";
import assert from "node:assert/strict";
import { appOrigin } from "../lib/origin";
import type { Post } from "../lib/schema";
import { credentialIdentity, seal, open } from "../lib/security";

test("sealed tokens are bound to the account", () => {
  process.env.ACCOUNT_KEY = "e".repeat(64);
  const access = seal("secret", "linkedin:1");
  const refresh = seal("renew", "refresh:linkedin:1");
  const identity = credentialIdentity("linkedin", "1");
  assert.equal(open(access, identity.access), "secret");
  assert.equal(open(refresh, identity.refresh), "renew");
  assert.throws(() => open(access, credentialIdentity("linkedin", "2").access));
  assert.throws(() => open(access, credentialIdentity("instagram", "1").access));
  assert.throws(() => open(refresh, identity.access));
  assert.throws(() => open(access, identity.refresh));
});

test("MCP requires a bearer secret and rejects foreign origins", async () => {
  process.env.DATABASE_URL = "postgres://localhost/postdock_test";
  process.env.MCP_TOKEN = "b".repeat(64);
  process.env.APP_URL = "http://localhost:3467";
  const { POST } = await import("../app/mcp/route");
  const request = (headers: Record<string, string>) =>
    POST(new Request("http://localhost:3467/mcp", { method: "POST", headers }));
  assert.equal((await request({})).status, 401);
  assert.equal(
    (
      await request({
        origin: "https://wrong.example",
        authorization: "Bearer " + process.env.MCP_TOKEN,
      })
    ).status,
    403,
  );
});

test("only safe provider failures can be retried", async (t) => {
  const { api, RetryableError } = await import("../lib/providers");
  const post = { method: "POST" };
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  await assert.rejects(api("https://example.org", undefined, post, "prepare"), RetryableError);
  await assert.rejects(api("https://example.org", undefined, post), /uncertain/);
  fetch.mock.mockImplementation(
    async () => new Response(null, { status: 429, headers: { "Retry-After": "120" } }),
  );
  await assert.rejects(
    api("https://example.org", undefined, post),
    (err: unknown) => err instanceof RetryableError && err.retryAfterMs === 120000,
  );
  fetch.mock.mockImplementation(async () => {
    throw new Error("connection lost");
  });
  await assert.rejects(
    api("https://example.org", undefined, post),
    (err: unknown) => !(err instanceof RetryableError),
  );
});

test("a dropped response body only retries during preparation", async (t) => {
  const { api, RetryableError } = await import("../lib/providers");
  const dropped = new TypeError("response stream closed");
  t.mock.method(globalThis, "fetch", async () =>
    new Response(new ReadableStream({ start: (controller) => controller.error(dropped) })),
  );
  const post = { method: "POST" };
  await assert.rejects(api("https://example.org", undefined, post, "prepare"), RetryableError);
  await assert.rejects(api("https://example.org", undefined, post), (err) => err === dropped);
});

test("a successful HTTP response still requires a usable receipt", async (t) => {
  const { preparePublication } = await import("../lib/providers");
  const post = { channel: "telegram", kind: "text", body: "Hello" } as Post;
  const send = await preparePublication(post, { externalId: "-123", token: "fixture", graph: "" });
  assert.ok(send);
  let id: unknown;
  t.mock.method(globalThis, "fetch", async () => Response.json({ result: { message_id: id } }));
  for (id of [undefined, "", "  \t", 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
    await assert.rejects(send(), /Missing receipt/);
  id = 42;
  assert.equal(await send(), "42");
});

test("MCP setup accepts canonical HTTPS and local origins only", () => {
  const local = ["http://localhost:3467", "http://127.0.0.1", "http://[::1]"];
  for (const base of ["https://app.example", ...local]) {
    assert.equal(appOrigin(base)?.origin, base);
    assert.equal(appOrigin(base + "/")?.origin, base);
  }
  for (const base of [
    "bad input",
    "http://app.example",
    "https://app.example/path",
    "https://user@app.example",
    "https://app.example?x",
  ]) {
    assert.equal(appOrigin(base), null);
  }
});
