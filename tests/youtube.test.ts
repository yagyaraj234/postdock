import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { uploadMedia } from "../lib/media";
import assert from "node:assert/strict";
import test from "node:test";
import { youtubeAuthorize } from "../lib/social/youtube";

test("YouTube authorization keeps state and requests offline access", () => {
  const url = new URL(youtubeAuthorize("client", "https://example.org/callback", "state-value"));
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("state"), "state-value");
  assert.equal(url.searchParams.get("access_type"), "offline");
});

test("an accepted YouTube upload keeps its receipt until processing and visibility are confirmed", async (t) => {
  const { youtube, youtubeProcessing } = await import("../lib/social/youtube");
  const origin = "https://postdock.example";
  const session = "https://www.googleapis.com/upload/session";
  const previous = process.env.APP_URL;
  process.env.APP_URL = origin;
  t.after(() => { if (previous === undefined) delete process.env.APP_URL; else process.env.APP_URL = previous; });
  const directory = await mkdtemp(join(tmpdir(),"postdock-youtube-"));
  const previousMedia = process.env.MEDIA_DIR;
  process.env.MEDIA_DIR = directory;
  t.after(async () => {
    if (previousMedia === undefined) delete process.env.MEDIA_DIR; else process.env.MEDIA_DIR = previousMedia;
    await rm(directory,{recursive:true,force:true});
  });
  const bytes = Buffer.from("000000186674797069736f6d0000000069736f6d6d703431","hex");
  const upload = await uploadMedia(new Request(origin, {method:"POST",headers:{"Content-Type":"video/mp4"},body:bytes}));
  assert.equal(upload.status,201);
  const {url:source} = await upload.json();
  const statuses = ["uploaded", "processed", "processed", "rejected"];
  const network = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.includes("uploadType=resumable")) return new Response(null,{headers:{Location:session}});
    if (url === session) {
      assert.equal(new Headers(init.headers).get("Content-Length"), String(bytes.length));
      assert.deepEqual(Buffer.from(await new Response(init.body).arrayBuffer()), bytes);
      return Response.json({id:"video-id"});
    }
    assert.match(url, /youtube\/v3\/videos\?/);
    return Response.json({items:[{status:{uploadStatus:statuses.shift(),privacyStatus:"private"}}]});
  });
  const post = {mediaUrl: source, body:"Description", providerOptions:{title:"Demo", privacyStatus:"private", madeForKids:false}};
  const receipt = await youtube.publish(post as Parameters<typeof youtube.publish>[0],{externalId:"channel",token:"credential"});
  assert.deepEqual(receipt,{id:"video-id",url:"https://www.youtube.com/watch?v=video-id",processing:true});
  assert.equal(network.mock.callCount(),2);
  assert.equal(await youtubeProcessing("credential",receipt.id,"private"),"processing");
  assert.equal(await youtubeProcessing("credential",receipt.id,"private"),"published");
  assert.equal(await youtubeProcessing("credential",receipt.id,"public"),"failed");
  assert.equal(await youtubeProcessing("credential",receipt.id,"private"),"failed");
});

test("YouTube distinguishes repeatable preparation and quota responses from an uncertain final upload", async (t) => {
  const {youtubeStatus, youtubeUpload} = await import("../lib/social/youtube");
  const statuses = [503, 503, 403, 401];
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    assert.ok(options.signal);
    return Response.json({error:{errors:[{reason:"quotaExceeded"}]}}, {status:statuses.shift(),headers:{"Retry-After":"90"}});
  });
  const upload = () => youtubeUpload("token","https://www.googleapis.com/upload/example","video",5,"video/mp4");
  await assert.rejects(youtubeStatus("token","id"), {message:/temporary/i});
  await assert.rejects(upload(), {message:/uncertain/i});
  await assert.rejects(upload(), {message:/quota/i,retryAfterMs:90000});
  await assert.rejects(upload(), {message:/permissions/i});
});
