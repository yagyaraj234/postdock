import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { NextResponse } from "next/server";

test("failed logins isolate browsers and bound attempts without cookies", async (t) => {
  const email = "owner@example.test", password = randomUUID();
  Object.assign(process.env, {
    APP_URL: "https://postdock.example.test",
    OWNER_EMAIL: email,
    OWNER_PASSWORD: password,
    SESSION_SECRET: randomUUID(),
  });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const first = new NextResponse().cookies, second = new NextResponse().cookies;
  let current = first;
  const headers = createRequire(import.meta.url)("next/headers");
  t.mock.method(headers, "cookies", async () => current);
  const { login } = await import("../lib/auth");
  function attempt(browser: typeof first, value = "wrong") {
    current = browser;
    return login(email, value);
  }
  const invalid = "Check your email and password.";
  first.set("postdock_attempt", "untrusted");
  assert.equal(await attempt(first), invalid);
  assert.notEqual(first.get("postdock_attempt")?.value, "untrusted");
  assert.equal(first.get("postdock_attempt")?.httpOnly, true);
  assert.equal(await attempt(second), invalid);
  const failures = await Promise.all(Array.from({ length: 14 }, () => attempt(first)));
  assert.ok(failures.every((message) => message === invalid));
  const otherBundle = await import(new URL("../lib/auth.ts?bundle=other", import.meta.url).href);
  assert.notEqual(otherBundle.login, login);
  const otherBlocked = await otherBundle.login(email, password);
  const [blocked, success] = await Promise.all([attempt(first, password), attempt(second, password)]);
  assert.equal(blocked, "Too many attempts. Try again in 60 seconds.");
  assert.equal(otherBlocked, blocked);
  assert.equal(success, undefined);
  assert.ok(second.get("postdock")?.secure);
  assert.equal(second.get("postdock_attempt")?.value, "");

  for (let i = 16; i < 60; i++) assert.equal(await attempt(new NextResponse().cookies), invalid);
  now += 59_100;
  assert.equal(await attempt(second, password), "Too many attempts. Try again in 1 second.");
  assert.equal(await otherBundle.login(email, password), "Too many attempts. Try again in 1 second.");
  now += 900;
  assert.equal(await attempt(first, password), undefined);
  assert.ok(first.has("postdock"));
});
