import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { deleteR2Media, inspectR2Upload, prepareR2Upload, readR2Upload, signR2Media, verifyR2Upload } from "../lib/r2-media";

function useR2Fixture(endpoint: string) {
  process.env.AWS_ENDPOINT_URL_S3 = endpoint;
  process.env.AWS_ACCESS_KEY_ID = "test-key";
  process.env.AWS_SECRET_ACCESS_KEY = "test-secret";
  process.env.AWS_REGION = "auto";
  process.env.STORAGE_BUCKET = "uploads";
  process.env.ACCOUNT_KEY = "1".repeat(64);
}

const accountId = "00000000-0000-4000-8000-000000000001";

test("R2 uploads sign the exact type, length, and create-only condition for the chosen account", async () => {
  useR2Fixture("https://r2.example.test");
  const otherId = "00000000-0000-4000-8000-000000000002";
  const { uploadUrl, uploadHeaders, uploadToken, expiresAt } = await prepareR2Upload({
    accountId,
    contentType: "video/mp4",
    sizeBytes: 512,
  });
  const media = readR2Upload(uploadToken, accountId);
  const signedUpload = new URL(uploadUrl);
  const signedDownload = new URL(await signR2Media(media.id, media.locationId));

  assert.equal(signedUpload.origin, "https://r2.example.test");
  assert.equal(signedUpload.pathname, `/uploads/postdock/media/${media.id}`);
  assert.equal(signedUpload.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(signedUpload.searchParams.get("X-Amz-SignedHeaders"), "content-length;content-type;host;if-none-match");
  assert.deepEqual(uploadHeaders, {
    "Content-Type": "video/mp4",
    "Content-Length": "512",
    "If-None-Match": "*",
  });
  assert.equal(media.expiresAt.toISOString(), expiresAt);
  assert.equal(media.sizeBytes, 512);
  assert.equal(signedDownload.pathname, signedUpload.pathname);
  assert.equal(signedDownload.searchParams.get("X-Amz-Expires"), "3600");
  assert.notEqual(signedDownload.searchParams.get("X-Amz-Signature"), signedUpload.searchParams.get("X-Amz-Signature"));
  assert.throws(() => readR2Upload(uploadToken, otherId), /selected account/);
  assert.throws(() => readR2Upload("tampered", accountId), /selected account/);
});

test("R2 accepts a JPEG upload token only if the stored file has a JPEG header", async (t) => {
  const header = Buffer.alloc(16);
  header.set([0xff, 0xd8, 0xff]);
  const server = createServer((req, res) => {
    if (req.method === "HEAD") {
      res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": "512", ETag: '"jpeg"' }).end();
    } else if (req.method === "GET" && req.headers.range === "bytes=0-15" && req.headers["if-match"] === '"jpeg"') {
      res.writeHead(206, { "Content-Length": "16", "Content-Range": "bytes 0-15/512" }).end(header);
    } else {
      res.writeHead(400).end();
    }
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  useR2Fixture(`http://127.0.0.1:${address.port}`);

  const { uploadHeaders, uploadToken } = await prepareR2Upload({ accountId, contentType: "image/jpeg", sizeBytes: 512 });
  assert.equal(uploadHeaders["Content-Type"], "image/jpeg");
  await assert.rejects(prepareR2Upload({ accountId, contentType: "image/jpeg", sizeBytes: 8_000_001 }), /8 MB or smaller/);
  const upload = readR2Upload(uploadToken, accountId);
  assert.equal(upload.contentType, "image/jpeg");
  assert.deepEqual(await inspectR2Upload(upload), { status: "uploaded" });

  header.fill(0);
  await assert.rejects(verifyR2Upload(upload), /does not match the selected media format/);
});

test("a changed storage location blocks operations for an existing upload", async () => {
  useR2Fixture("https://r2.example.test");
  const { uploadToken } = await prepareR2Upload({ accountId, contentType: "video/mp4", sizeBytes: 512 });
  const media = readR2Upload(uploadToken, accountId);

  process.env.STORAGE_BUCKET = "another-bucket";
  assert.equal((await inspectR2Upload(media)).status, "storage_mismatch");
  await assert.rejects(signR2Media(media.id, media.locationId), /storage location changed/);
  await assert.rejects(deleteR2Media(media.id, media.locationId), /storage location changed/);

  process.env.STORAGE_BUCKET = "uploads";
  process.env.AWS_ENDPOINT_URL_S3 = "https://another.example.test";
  await assert.rejects(signR2Media(media.id, media.locationId), /storage location changed/);

  process.env.AWS_ENDPOINT_URL_S3 = "https://r2.example.test";
  process.env.AWS_ACCESS_KEY_ID = "rotated-test-key";
  await assert.rejects(deleteR2Media(media.id), /location is unknown/);
  assert.equal(new URL(await signR2Media(media.id, media.locationId)).pathname, `/uploads/postdock/media/${media.id}`);
});

test("upload verification distinguishes missing objects, permission failures, and storage outages", async (t) => {
  let status = 404;
  let missingBucket = false;
  const server = createServer((req, res) => {
    if (missingBucket && req.method === "HEAD") {
      res.writeHead(200, { "Content-Length": 512, "Content-Type": "image/jpeg" }).end();
    } else if (missingBucket) {
      res.writeHead(404, { "Content-Type": "application/xml" })
        .end("<Error><Code>NoSuchBucket</Code><Message>Bucket missing</Message></Error>");
    } else {
      res.writeHead(status).end();
    }
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  useR2Fixture(`http://127.0.0.1:${address.port}`);
  const { uploadToken } = await prepareR2Upload({ accountId, contentType: "image/jpeg", sizeBytes: 512 });
  const media = readR2Upload(uploadToken, accountId);

  await assert.rejects(verifyR2Upload(media), /not found/);
  assert.equal((await inspectR2Upload(media)).status, "missing");
  assert.equal((await inspectR2Upload({ ...media, expiresAt: new Date(0) })).status, "expired");
  status = 403;
  await assert.rejects(verifyR2Upload(media), /permission/);
  assert.equal((await inspectR2Upload(media)).status, "permission_denied");
  status = 503;
  await assert.rejects(verifyR2Upload(media), /temporarily unavailable/);
  assert.equal((await inspectR2Upload(media)).status, "temporary_error");
  missingBucket = true;
  const unavailable = await inspectR2Upload(media);
  assert.equal(unavailable.status, "unavailable");
  assert.match(unavailable.message, /could not find the configured bucket/);
});
