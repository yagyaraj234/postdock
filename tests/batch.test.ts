import test from "node:test";
import assert from "node:assert/strict";
import { newRow, prepareBatch } from "../lib/batch";

const accounts = [
  { id: "a", channel: "instagram" },
  { id: "b", channel: "telegram" },
] as const;
const post = {
  ...newRow(),
  accountId: "a",
  body: " New Reel ",
  time: "2099-03-04T18:35",
  kind: "video" as const,
  mediaUrl: "https://example.test/reel.mp4",
};

test("batch duplicates use independent IDs and keep the original request on retry", () => {
  const rows = [post, { ...newRow(post), accountId: "b" }];
  const first = prepareBatch(rows, [...accounts]);
  assert.notEqual(first[0].requestId, first[1].requestId);
  assert.deepEqual(
    first.map((r) => r.channel),
    ["instagram", "telegram"],
  );
  assert.equal(first[0].body, "New Reel");
  assert.equal(first[0].scheduledAt, new Date(post.time).toISOString());
  assert.deepEqual(prepareBatch([rows[1]], [...accounts]), [first[1]]);
  const batch = Array.from({ length: 30 }, (_, i) => ({ ...newRow(post), body: "Post " + i }));
  assert.equal(new Set(prepareBatch(batch, [...accounts]).map((r) => r.requestId)).size, 30);
});

test("batch review includes public covers only for Instagram Reels", () => {
  const reel = { ...post, coverUrl: " https://example.test/cover.jpg " };
  const rows = [reel, { ...newRow(reel), accountId: "b" }, { ...newRow(reel), kind: "image" as const }];
  assert.deepEqual(prepareBatch(rows, [...accounts]).map((item) => item.coverUrl),
    [reel.coverUrl.trim(), undefined, undefined]);
  for (const value of ["http://example.test/cover.jpg", "not a URL"]) {
    assert.throws(() => prepareBatch([{ ...reel, coverUrl: value }], [...accounts]), /HTTPS cover URL/);
    assert.throws(() => prepareBatch([{ ...reel, mediaUrl: value }], [...accounts]), /HTTPS media URL/);
  }
});

test("batch review rejects invalid destinations, dates, media, limits and duplicate posts", () => {
  for (const change of [
    { accountId: "gone" },
    { time: "" },
    { time: "2020-01-01T00:00" },
    { time: "2099-02-30T12:00" },
    { body: " " },
    { kind: "text" as const },
    { mediaUrl: "http://example.test/image.jpg" },
    { accountId: "b", body: "x".repeat(1025) },
    {},
  ])
    assert.throws(() => prepareBatch([post, { ...newRow(post), ...change }], [...accounts]), /Post 2/);
});

test("YouTube batches preserve destination metadata and allow a title without a description", () => {
  const options = {title:"Video title",privacyStatus:"private" as const,madeForKids:false};
  process.env.APP_URL = "https://example.test";
  const row = {...post,body:"",mediaUrl:"https://example.test/api/media/1000000000000-"+"a".repeat(48)+".mp4",providerOptions:options};
  const [result] = prepareBatch([row], [{id:"a",channel:"youtube"}]);
  assert.deepEqual(result.providerOptions,options);
  assert.equal(result.body,"");
});

test("batch preview counts Bluesky graphemes and X links and CJK characters", () => {
  const row = {...post,kind:"text" as const, mediaUrl:""};
  assert.doesNotThrow(() => prepareBatch([{...row,body:"👨‍👩‍👧".repeat(300)}],[{id:"a",channel:"bluesky"}]));
  assert.doesNotThrow(() => prepareBatch([{...row,body:"a".repeat(256)+" https://example.com/"+ "a".repeat(500)}],[{id:"a",channel:"x"}]));
  assert.throws(() => prepareBatch([{...row,body:"漢".repeat(141)}],[{id:"a",channel:"x"}]),/280/);
});
