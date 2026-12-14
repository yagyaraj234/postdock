import assert from "node:assert/strict";
import test from "node:test";
import { instagramInsights } from "../lib/analytics";
import { facebookGraph, instagram } from "../lib/providers";

const account = { token: "test", externalId: "101", graph: instagram };

test("Instagram analytics keep unavailable insights distinct from zero", async (t) => {
  const requests: URL[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(new Headers(options.headers).has("Authorization"), true);
    const request = new URL(url);
    requests.push(request);
    if (request.pathname.endsWith("/me")) return Response.json({ followers_count: 82 });
    return Response.json({
      data: [
        { name: "saved", values: [{ value: 0 }] },
        { name: "views", values: [{ value: 314 }] },
      ],
    });
  });
  await assert.rejects(instagramInsights(account, "123/../me"));
  assert.equal(requests.length, 0);
  assert.deepEqual(await instagramInsights(account, "123"), {
    Views: 314, Reach: null, Likes: null, Shares: null, Saves: 0, Followers: 82, failed: false,
  });
  assert.equal(requests.length, 2);
  assert.ok(requests[0].pathname.endsWith("/123/insights"));
  assert.equal(requests[0].search, "?metric=views,reach,likes,shares,saved");
  assert.equal(requests[1].search, "?fields=followers_count");
});

test("a denied media insights request leaves profile counts available", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) =>
    url === facebookGraph + "/101?fields=followers_count"
      ? Response.json({ followers_count: 0 }) : new Response(null, { status: 403 }),
  );
  const metrics = await instagramInsights({ ...account, graph: facebookGraph }, "123");
  assert.equal(metrics.failed, true);
  assert.equal(metrics.Followers, 0);
  assert.equal(metrics.Views, null);
});
