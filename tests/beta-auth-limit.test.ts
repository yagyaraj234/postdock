import assert from "node:assert/strict";
import { test } from "node:test";
import { createBetaAuthLimiter } from "../lib/beta-auth-limit";
import { betaEmail, sessionToken } from "../lib/beta-credentials";

const a = "a@example.test";
const b = "b@example.test";
const allow = async () => true;
const unexpected = async () => assert.fail("Throttled work must not start");
const newBrowser = async () => sessionToken();

test("beta attempts are isolated by normalized email and action until expiry", async (t) => {
  let now = 1000;
  t.mock.method(performance, "now", () => now);
  const limit = createBetaAuthLimiter(newBrowser);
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
  now += 59_999;
  assert.equal(await limit("login", a, unexpected), false);
  now++;
  assert.ok(await limit("login", a, allow));
});

test("one browser cannot occupy both slots or spray across addresses", async () => {
  let browser = sessionToken();
  const limit = createBetaAuthLimiter(async () => browser);
  const pending = Promise.withResolvers<boolean>();
  const first = limit("login", a, () => pending.promise);
  assert.equal(await limit("login", b, unexpected), false);
  pending.resolve(false);
  await first;
  for (let i = 1; i < 15; i++) assert.ok(await limit("login", `${i}@example.test`, allow));
  assert.equal(await limit("login", b, unexpected), false);
  assert.ok(await limit("signup", b, allow));
  browser = sessionToken();
  assert.ok(await limit("login", b, allow));
});

test("beta shares two slots, bounds waits per action and releases on errors", async () => {
  const limit = createBetaAuthLimiter(newBrowser);
  const pending = Promise.withResolvers<boolean>();
  const first = limit("login", a, () => pending.promise);
  assert.equal(await limit("signup", a, unexpected), false);
  const second = limit("login", b, () => pending.promise);
  const starts: string[] = [];
  const wait = (email: string, action: "login" | "signup") => limit(action, email, async () => {
    starts.push(email);
    return true;
  });
  const waiting = [wait("c", "login"), wait("d", "login"), wait("e", "signup")];
  assert.equal(await limit("login", "f", unexpected), false);
  assert.equal(await limit("signup", "d", unexpected), false);
  assert.deepEqual(starts, []);
  pending.reject(Error("test failure"));
  await Promise.all([assert.rejects(first, /test failure/), assert.rejects(second, /test failure/)]);
  assert.deepEqual(await Promise.all(waiting), [true, true, true]);
  assert.deepEqual(starts, ["c", "d", "e"]);
  assert.ok(await limit("login", a, allow));
});

test("a full beta action bucket preserves live limits and leaves signup available", async (t) => {
  let now = 1000;
  t.mock.method(performance, "now", () => now);
  const limit = createBetaAuthLimiter(newBrowser);
  for (let i = 0; i < 40; i++) assert.ok(await limit("login", a, allow));
  for (let i = 0; i < 1003; i++) assert.ok(await limit("login", `${i}@example.test`, allow));
  assert.equal(await limit("login", b, unexpected), false);
  assert.equal(await limit("login", a, unexpected), false);
  assert.ok(await limit("signup", b, allow));
  now += 60_000;
  assert.ok(await limit("login", b, allow));
});
