import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { betaEmail, betaInviteEmail, betaCodeHash, passwordHash, sessionToken, tokenHash, validPassword, validToken, verifyPassword } from "../lib/beta-credentials";

const secret = "af".repeat(32);
test("beta codes bind the normalized address, purpose, secret and random value", () => {
  const email = betaEmail("  Beta@Example.Test ")!;
  assert.equal(email, "beta@example.test");
  const code = sessionToken();
  const hash = betaCodeHash(secret, "invite", email, code);
  assert.notEqual(hash, code);
  assert.notEqual(hash, betaCodeHash(secret, "reset", email, code));
  assert.notEqual(hash, betaCodeHash(secret, "invite", "other@example.test", code));
  assert.notEqual(hash, betaCodeHash("ab".repeat(32), "invite", email, code));
  assert.notEqual(hash, betaCodeHash(secret, "invite", email, sessionToken()));
  assert.equal(betaEmail("not an address"), undefined);
});

test("invite addresses must be usable in the beta email input", () => {
  assert.equal(betaInviteEmail("creator@example..test"), undefined);
  assert.equal(betaInviteEmail("creator@-bad.test"), undefined);
  assert.equal(betaInviteEmail("creator@localhost"), undefined);
  assert.equal(betaInviteEmail(" Creator+beta@Example.test "), "creator+beta@example.test");
});

test("beta invite CLI rejects the normalized owner email without printing a code", () => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/beta-invite.ts", " Owner@Example.test "], {
    encoding: "utf8",
    env: { NODE_ENV: "test", OWNER_EMAIL: "owner@example.test", POSTDOCK_BETA_INVITE_SECRET: secret },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /OWNER_EMAIL/);
  assert.equal(result.stdout, "");
});

test("beta passwords are salted and verified without storing plaintext", async () => {
  const password = "synthetic test password";
  const stored = await passwordHash(password);
  assert.notEqual(stored, await passwordHash(password));
  assert.ok(await verifyPassword(password, stored));
  assert.ok(!(await verifyPassword("incorrect password", stored)));
  assert.ok(!(await verifyPassword(password)));
});

test("beta password limits match the form's UTF-16 length checks", () => {
  assert.ok(validPassword("क".repeat(256)));
  assert.ok(validPassword("🔑".repeat(6)));
  assert.ok(!validPassword("🔑".repeat(129)));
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
