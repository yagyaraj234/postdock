import test from "node:test";
import assert from "node:assert/strict";
import { seal, open } from "../lib/security";

test("sealed tokens are bound to the account", () => {
  process.env.ACCOUNT_KEY = "e".repeat(64);
  const encrypted = seal("secret", "instagram:1");
  assert.equal(open(encrypted, "instagram:1"), "secret");
  assert.throws(() => open(encrypted, "instagram:2"));
});
