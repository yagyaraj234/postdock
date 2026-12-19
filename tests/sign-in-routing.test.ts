import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import test from "node:test";
import { resetDatabase, testDatabaseUrl } from "./database.mjs";

const target = process.env.TEST_DATABASE_URL;

test("Better Auth sign-in is independent of the legacy owner limiter", { skip: !target }, async (t) => {
  process.env.DATABASE_URL = testDatabaseUrl(target).href;
  process.env.APP_URL = "http://localhost:3467";
  process.env.OWNER_EMAIL = "owner@example.test";
  process.env.OWNER_PASSWORD = "owner-password-123";
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.BETTER_AUTH_SECRET = process.env.SESSION_SECRET;
  process.env.ACCOUNT_KEY = "e".repeat(64);
  const require = createRequire(import.meta.url);
  const nextHeaders = require("next/headers");
  const nextCache = require("next/cache");
  const jar = new NextResponse().cookies;
  t.mock.method(nextHeaders, "cookies", async () => jar);
  t.mock.method(nextHeaders, "headers", async () => new Headers());
  t.mock.method(nextCache, "revalidatePath", () => {});

  const { db } = await import("../lib/db");
  t.after(async () => {
    await resetDatabase(db.$client);
    await db.$client.end();
  });
  await resetDatabase(db.$client);
  const { login } = await import("../lib/auth");
  for (let attempt = 0; attempt < 15; attempt++) {
    assert.equal(await login("owner@example.test", "wrong-password"), "Check your email and password.");
  }
  assert.match(await login("owner@example.test", "wrong-password") ?? "", /^Too many attempts/);

  const { auth } = await import("../lib/auth-server");
  const betterLogin = t.mock.method(auth.api, "signInEmail", async () => ({}));
  const { signIn } = await import("../app/actions");
  const form = (email: string) => {
    const data = new FormData();
    data.set("email", email);
    data.set("password", "user-password-123");
    return data;
  };

  assert.equal(await signIn("", form("user@example.test")), "");
  assert.equal(betterLogin.mock.callCount(), 1);

  assert.equal(await signIn("", form("owner@example.test")), "");
  assert.equal(betterLogin.mock.callCount(), 2);

  betterLogin.mock.mockImplementation(async () => { throw new Error("Invalid login"); });
  assert.match(
    await signIn("", form("owner@example.test")) ?? "",
    /^Too many attempts/,
  );

  betterLogin.mock.mockImplementation(async () => ({}));
  for (let attempt = 3; attempt < 20; attempt++) {
    assert.equal(await signIn("", form(`user-${attempt}@example.test`)), "");
  }
  assert.equal(betterLogin.mock.callCount(), 20);
  assert.match(
    await signIn("", form("over-the-ip-limit@example.test")) ?? "",
    /^Too many attempts/,
  );
  assert.equal(betterLogin.mock.callCount(), 20);

  const { POST } = await import("../app/api/auth/[...all]/route");
  const httpLimited = await POST(new Request("http://localhost:3467/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "http-over-the-ip-limit@example.test", password: "user-password-123" }),
  }));
  assert.equal(httpLimited.status, 429);
  assert.ok(Number(httpLimited.headers.get("retry-after")) > 0);
});
