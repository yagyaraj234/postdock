import assert from "node:assert/strict";
import { test } from "node:test";
import { createBetaAuthLimiter } from "../lib/beta-auth-limit";
import { betaEmail } from "../lib/beta-credentials";

const a = "a@example.test";
const b = "b@example.test";
const allow = async () => true;
const unexpected = async () => assert.fail("Throttled work must not start");

test("beta attempts are isolated by normalized email and action until expiry", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const limit = createBetaAuthLimiter();
  let calls = 0;
  for (let i = 0; i < 40; i++) {
    await limit("login", a, async () => { calls++; return false; });
  }
  assert.equal(calls, 40);
  assert.equal(await limit("login", betaEmail(" A@Example.Test ")!, unexpected), false);
  assert.ok(await limit("login", b, allow));
  assert.ok(await limit("signup", b, allow));
  assert.ok(await limit("signup", a, allow));
  assert.ok(await limit("reset", a, allow));
  t.mock.timers.tick(59_999);
  assert.equal(await limit("login", a, unexpected), false);
  t.mock.timers.tick(1);
  assert.ok(await limit("login", a, allow));
});

test("beta shares two slots across actions, reserves at most one per email and releases on errors", async () => {
  const limit = createBetaAuthLimiter();
  const pending = Promise.withResolvers<boolean>();
  const first = limit("login", a, () => pending.promise);
  assert.equal(await limit("signup", a, unexpected), false);
  const second = limit("signup", b, () => pending.promise);
  assert.equal(await limit("login", "third@example.test", unexpected), false);
  pending.resolve(true);
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  await assert.rejects(limit("login", a, async () => { throw Error("test failure"); }), /test failure/);
  assert.ok(await limit("login", a, allow));
});

test("beta evicts the oldest window at capacity without blocking a new address", async () => {
  const limit = createBetaAuthLimiter();
  for (let i = 0; i < 40; i++) await limit("login", a, allow);
  for (let i = 0; i < 1023; i++) assert.ok(await limit("login", `${i}@example.test`, allow));
  assert.equal(await limit("login", a, unexpected), false);
  assert.ok(await limit("login", b, allow));
  assert.ok(await limit("login", a, allow));
});
