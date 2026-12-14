import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkReelCover, listMedia, serveMedia, uploadMedia } from "../lib/media";

const base = "https://example.test/api/media";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
function upload(type: string, chunks: Uint8Array[], length?: number) {
  const headers = new Headers({ "content-type": type });
  if (length) headers.set("content-length", String(length));
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  const init = { method: "POST", headers, duplex: "half", body };
  return new Request(base, init);
}

test("uploads validate signatures and actual bytes, then serve only completed files by opaque URL", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "postdock-media-"));
  process.env.APP_URL = "https://example.test";
  process.env.MEDIA_DIR = dir;
  t.after(() => rm(dir, { recursive: true, force: true }));
  const huge = 100 * 1024 * 1024 + 1;
  const declared = upload("image/png", [png], huge);
  assert.equal((await uploadMedia(declared)).status, 413);
  assert.equal(declared.bodyUsed, false);
  assert.equal((await uploadMedia(upload("image/png", [new Uint8Array(huge)], 1))).status, 413);
  for (const type of ["video/mp4", "video/quicktime", "image/jpeg", "text/plain", "image/svg+xml"])
    assert.equal((await uploadMedia(upload(type, [png]))).status, 415);
  assert.deepEqual(await readdir(dir), []);

  const response = await uploadMedia(upload("image/png", [png.subarray(0, 2), png.subarray(2)]));
  assert.equal(response.status, 201);
  const { url } = await response.json();
  const id = url.split("/").pop();
  assert.match(id, /^\d{13}-[0-9a-f]{48}\.png$/);
  assert.equal(url, base + "/" + id);
  const page = await listMedia(new Request(base + "?kind=image"));
  assert.equal((await page.json()).items[0].url, url);
  assert.equal((await (await listMedia(new Request(base + "?kind=video"))).json()).total, 0);
  assert.equal((await listMedia(new Request(base + "?kind=image&offset=-1"))).status, 400);
  const jpeg = Buffer.alloc(16);
  jpeg.set([0xff, 0xd8, 0xff]);
  const uploadedJpeg = await uploadMedia(upload("image/jpeg", [jpeg]));
  assert.equal(uploadedJpeg.status, 201);
  const jpegPage = await listMedia(new Request(base + "?kind=jpeg"));
  const jpegItems = (await jpegPage.json()).items;
  assert.deepEqual(jpegItems.map((item: { url: string }) => item.url), [(await uploadedJpeg.json()).url]);
  await checkReelCover(jpegItems[0].url);
  await assert.rejects(checkReelCover(url), /JPEG/);
  await assert.rejects(checkReelCover("https://user@example.test/cover.jpg"), /credentials/);

  const get = (range: string) => serveMedia(new Request(url, { headers: { range } }), id);
  const head = await serveMedia(new Request(url, { method: "HEAD" }), id);
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String(png.length));
  assert.equal(head.body, null);
  const file = await serveMedia(new Request(url), id);
  assert.equal(file.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
  for (const [range, start, end] of [
    ["bytes=3-8", 3, 8],
    ["bytes=-5", png.length - 5, png.length - 1],
    ["bytes=20-", 20, png.length - 1],
  ] as const) {
    const res = await get(range);
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("content-range"), "bytes " + start + "-" + end + "/" + png.length);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), png.subarray(start, end + 1));
  }
  for (const range of ["bytes=1000-", "bytes=2-1", "bytes=-", "x", "bytes=1-3,4-6"])
    assert.equal((await get(range)).status, 416);
  for (const bad of ["../" + id, id + ".part", id.replace(".png", ".txt")])
    assert.equal((await serveMedia(new Request(url), bad)).status, 404);
  const link = id.replace(".png", ".mp4");
  await symlink(join(dir, id), join(dir, link));
  assert.equal((await serveMedia(new Request(url), link)).status, 404);
});

test("only recognized MP4 and QuickTime signatures enter the video library", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "postdock-media-"));
  process.env.MEDIA_DIR = dir;
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [type, brand] of [
    ["video/mp4", "isom"],
    ["video/quicktime", "qt  "],
  ]) {
    const bytes = Buffer.from("\x00\x00\x00\x10ftyp" + brand + "\x00\x00\x00\x00");
    assert.equal((await uploadMedia(upload(type, [bytes]))).status, 201);
  }
  const page = await listMedia(new Request(base + "?kind=video"));
  assert.equal((await page.json()).total, 2);
});
