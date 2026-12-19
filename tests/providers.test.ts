import assert from "node:assert/strict";
import test from "node:test";
import { facebookGraph, instagram, preparePublication } from "../lib/providers";
import { prepareR2Upload, readR2Upload } from "../lib/r2-media";
import type { Post } from "../lib/schema";

test("Instagram Reels sign private covers independently of the video", async (t) => {
  Object.assign(process.env, {
    AWS_ENDPOINT_URL_S3: "https://r2.example.test", AWS_REGION: "auto",
    AWS_ACCESS_KEY_ID: "test-key", AWS_SECRET_ACCESS_KEY: "test-secret",
    STORAGE_BUCKET: "uploads", ACCOUNT_KEY: "1".repeat(64),
  });
  const accountId = "00000000-0000-4000-8000-000000000001";
  const { uploadToken } = await prepareR2Upload({ accountId, contentType: "image/jpeg", sizeBytes: 512 });
  const { id, locationId } = readR2Upload(uploadToken, accountId);
  const account = { graph: instagram, externalId: "101", token: "fixture" };
  const post = {
    accountId, channel: "instagram", kind: "video", body: "Reel", mediaUrl: "https://example.test/clip.mp4",
  } as Post;
  const covers = new Map<string, string>();
  t.mock.method(globalThis, "fetch", async (_url: string, { body }: RequestInit) => {
    if (!body) return Response.json({ status_code: "FINISHED" });
    assert.ok(body instanceof URLSearchParams);
    assert.equal(body.get("media_type"), "REELS");
    assert.equal(body.get("video_url"), post.mediaUrl);
    covers.set(body.get("caption")!, body.get("cover_url")!);
    return Response.json({ id: "700" });
  });
  const coverUrl = "https://example.test/cover.jpg";
  await Promise.all([
    preparePublication({ ...post, body: "public", coverUrl }, account),
    preparePublication({ ...post, r2Media: [{ role: "cover", kind: "image", id, locationId }] }, account),
  ]);
  assert.equal(covers.get("public"), coverUrl);
  const signed = new URL(covers.get("Reel")!);
  assert.equal(signed.pathname, `/uploads/postdock/media/${id}`);
  assert.ok(signed.searchParams.has("X-Amz-Signature"));
});

test("Trial Reel intent uses the same manual container settings on both Instagram login paths", async (t) => {
  const post = {
    channel: "instagram", kind: "video", body: "Synthetic trial", isTrialReel: true,
    mediaUrl: "https://example.test/trial.mp4",
  } as Post;
  const requests = new Map<string, URLSearchParams>();
  t.mock.method(globalThis, "fetch", async (url: string, { body }: RequestInit) => {
    if (!body) return Response.json({ status_code: "FINISHED" });
    assert.ok(body instanceof URLSearchParams);
    requests.set(url, body);
    return Response.json({ id: "700" });
  });
  for (const graph of [facebookGraph, instagram])
    assert.ok(await preparePublication(post, { graph, externalId: "101", token: "fixture" }));
  for (const graph of [facebookGraph, instagram]) {
    const request = requests.get(graph + "/101/media");
    assert.equal(request?.get("media_type"), "REELS");
    assert.deepEqual(JSON.parse(request!.get("trial_params")!), { graduation_strategy: "MANUAL" });
    assert.equal(request?.has("share_to_feed"), false);
  }
});
