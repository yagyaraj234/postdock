import assert from "node:assert/strict";
import test from "node:test";
import { youtubeAuthorize } from "../lib/social/youtube.ts";

test("YouTube authorization keeps state and requests offline access", () => {
  const url = new URL(youtubeAuthorize("client", "https://example.org/callback", "state-value"));
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("state"), "state-value");
  assert.equal(url.searchParams.get("access_type"), "offline");
});
