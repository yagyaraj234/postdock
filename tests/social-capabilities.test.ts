import assert from "node:assert/strict";
import test from "node:test";
import {socialCapabilities} from "../lib/social/capabilities";

test("expired YouTube account reports blocked upload and unavailable DMs", () => {
  const report = socialCapabilities("youtube", true, new Date(0))!;
  assert.deepEqual(report.formats, ["video"]);
  assert.equal(report.operations.publishing.status, "access-blocked");
  assert.equal(report.operations.directMessages.status, "unsupported");
});
