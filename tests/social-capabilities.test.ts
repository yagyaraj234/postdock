import assert from "node:assert/strict";
import test from "node:test";
import {socialCapabilities} from "../lib/social/capabilities";

test("expired YouTube account reports blocked upload and unavailable DMs", () => {
  const report = socialCapabilities("youtube", true, new Date(0))!;
  assert.deepEqual(report.formats, ["video"]);
  assert.equal(report.operations.publishing.status, "access-blocked");
  assert.equal(report.operations.directMessages.status, "unsupported");
});

test("active X and Bluesky accounts expose their attachable media and eligible messaging", () => {
  for (const channel of ["x", "bluesky"] as const) {
    const report = socialCapabilities(channel, true, null, "dm.write")!;
    assert.deepEqual(report.formats, channel === "x" ? ["text","image","video","carousel"] : ["text","image","carousel"]);
    assert.equal(report.operations.directMessages.status, channel === "bluesky" ? "unverified" : "supported");
  }
});

test("connected X account with a read-only scope reports write access blocked", () => {
  const report = socialCapabilities("x", true, null, "tweet.read users.read")!;
  assert.equal(report.operations.publishing.status, "access-blocked");
  assert.equal(report.operations.metrics.status, "supported");
  assert.equal(report.operations.directMessages.status, "access-blocked");
});

test("imported X credentials without granted scopes leave access unverified", () => {
  assert.equal(socialCapabilities("x", true, null)?.operations.publishing.status, "unverified");
});
