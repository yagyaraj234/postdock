import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import test from "node:test";

test("Instagram checks signature format before reading and limits streamed bytes", async () => {
  process.env.DATABASE_URL = "postgres://127.0.0.1:1/postdock_test";
  const secret = (process.env.INSTAGRAM_APP_SECRET = randomBytes(32).toString("hex"));
  const { POST } = await import("../app/api/instagram/route");
  const url = "https://example.org/api/instagram";
  const header = "x-hub-signature-256";
  for (const signature of ["", "sha256=invalid", "sha1=" + "0".repeat(64)]) {
    const headers = new Headers();
    if (signature) headers.set(header, signature);
    const request = new Request(url, { method: "POST", headers, body: "{" });
    assert.equal((await POST(request)).status, 403);
    assert.equal(request.bodyUsed, false);
  }
  const max = 1024 * 1024;
  const event = Buffer.from('{"object":"instagram","entry":[],"caption":"🦊"}');
  for (const length of [max, max + 1]) {
    const bytes = Buffer.concat([event, Buffer.alloc(length - event.length, 32)]);
    const signature = "sha256=" + createHmac("sha256", secret).update(bytes).digest("hex");
    for (const declared of [undefined, length, 1]) {
      const headers = new Headers({ [header]: signature });
      if (declared) headers.set("content-length", String(declared));
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, max - 1));
          controller.enqueue(bytes.subarray(max - 1));
          controller.close();
        },
      });
      const options = { method: "POST", headers, body, duplex: "half" };
      const request = new Request(url, options);
      assert.equal((await POST(request)).status, length === max ? 200 : 413);
      if (declared && declared > max) assert.equal(request.bodyUsed, false);
    }
  }
});
