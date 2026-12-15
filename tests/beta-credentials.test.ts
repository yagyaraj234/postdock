import assert from "node:assert/strict";
import { test } from "node:test";
import { betaEmail, inviteCode, passwordHash, sessionToken, tokenHash, validInvite, validPassword, validToken, verifyPassword } from "../lib/beta-credentials";

const secret = "af".repeat(32);
const now = Date.UTC(2026, 11, 15);

test("beta invite binds normalized email, secret and expiry", () => {
  const email = betaEmail("  Beta@Example.Test ")!;
  assert.equal(email, "beta@example.test");
  const code = inviteCode(secret, email, now + 1000);
  assert.ok(validInvite(secret, email, code, now));
  assert.ok(!validInvite(secret, "other@example.test", code, now));
  assert.ok(!validInvite("ab".repeat(32), email, code, now));
  assert.ok(!validInvite(secret, email, code, now + 1000));
  assert.ok(!validInvite(secret, email, code + ".extra", now));
  assert.equal(betaEmail("not an address"), undefined);
});

test("beta passwords are salted and verified without storing plaintext", async () => {
  const password = "synthetic test password";
  const stored = await passwordHash(password);
  assert.notEqual(stored, await passwordHash(password));
  assert.ok(await verifyPassword(password, stored));
  assert.ok(!(await verifyPassword("incorrect password", stored)));
  assert.ok(!(await verifyPassword(password)));
  assert.ok(!validPassword("a".repeat(257)));
  assert.ok(!validPassword("too short"));
});

test("beta sessions use opaque tokens and distinct lookup hashes", () => {
  const token = sessionToken();
  assert.ok(validToken(token));
  assert.ok(!validToken(token + "0"));
  assert.notEqual(token, sessionToken());
  assert.notEqual(token, tokenHash(token));
});
