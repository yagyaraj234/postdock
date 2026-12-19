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

test("uploads a library video and waits for processing before publishing", async t => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { x } = await import("../lib/social/x");
  const dir = await mkdtemp("/tmp/x-video-");
  const id = "1700000000000-" + "a".repeat(48) + ".mp4";
  const prev = [process.env.MEDIA_DIR, process.env.APP_URL];
  process.env.MEDIA_DIR = dir;
  process.env.APP_URL = "https://postdock.example";
  t.after(async () => {
    for (const [i, key] of ["MEDIA_DIR", "APP_URL"].entries()) {
      if (prev[i] === undefined) delete process.env[key];
      else process.env[key] = prev[i];
    }
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(dir + "/" + id, Buffer.alloc(120));
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    paths.push(new URL(url).pathname);
    if (url.endsWith("initialize")) return Response.json({ data: { id: "7" } });
    if (url.endsWith("append")) return new Response(null, {status: 204});
    if (url.endsWith("finalize")) return Response.json({data: {processing_info: {state: "pending", check_after_secs: 0}}});
    if (url.includes("media_id=")) return Response.json({data: {processing_info: {state: "succeeded"}}});
    return Response.json({ data: { id: "8" } });
  });
  const post = {kind:"video", body:"clip", mediaUrl:process.env.APP_URL + "/api/media/" + id} as Parameters<typeof x.publish>[0];
  assert.equal((await x.publish(post, {externalId:"1",token:"test"})).id, "8");
  assert.deepEqual(paths, ["/2/media/upload/initialize","/2/media/upload/7/append","/2/media/upload/7/finalize","/2/media/upload","/2/tweets"]);
});

test("X rejects paid access failures, respects rate limits and holds ambiguous sends", async t => {
  const { ProviderRejectedError, RetryableError } = await import("../lib/providers");
  let status = 402;
  t.mock.method(globalThis, "fetch", async () => new Response(null, {status, headers: {"retry-after":"12"}}));
  await assert.rejects(publishX("token","hello"), err => err instanceof ProviderRejectedError && /credits/i.test(err.message));
  status = 429;
  await assert.rejects(publishX("token","hello"), err => err instanceof RetryableError && err.retryAfterMs === 12000);
  status = 503;
  await assert.rejects(publishX("token","hello"), /uncertain/i);
});
