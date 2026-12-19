import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import test from "node:test";
import { resetDatabase, testDatabaseUrl } from "./database.mjs";

const target = process.env.TEST_DATABASE_URL;

test("legacy owner cookie is disabled by owner membership or a second workspace", { skip: !target }, async (t) => {
  process.env.DATABASE_URL = testDatabaseUrl(target).href;
  process.env.APP_URL = "http://localhost:3467";
  process.env.OWNER_EMAIL = "owner@example.test";
  process.env.OWNER_PASSWORD = "owner-password-123";
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.BETTER_AUTH_SECRET = process.env.SESSION_SECRET;
  process.env.ACCOUNT_KEY = "e".repeat(64);
  const jar = new NextResponse().cookies;
  const headers = createRequire(import.meta.url)("next/headers");
  t.mock.method(headers, "cookies", async () => jar);
  t.mock.method(headers, "headers", async () => new Headers());
  const { login, signedIn } = await import("../lib/auth");
  const { createWorkspace, currentWorkspace, ensureLegacyWorkspace } = await import("../lib/workspace");
  const { db } = await import("../lib/db");
  const { authUsers, workspaceMembers } = await import("../lib/schema");
  t.after(async () => {
    await resetDatabase(db.$client);
    await db.$client.end();
  });
  await resetDatabase(db.$client);

  assert.equal(await login("owner@example.test", "owner-password-123"), undefined);
  assert.equal(await signedIn(), true);
  assert.equal((await currentWorkspace())?.mode, "legacy");

  const owner = await ensureLegacyWorkspace();
  const userId = "legacy-cutover-user";
  await db.insert(authUsers).values({ id: userId, name: "Owner", email: "owner-auth@example.test" });
  await db.insert(workspaceMembers).values({ workspaceId: owner.id, userId });
  assert.equal(await signedIn(), false);
  assert.equal(await currentWorkspace(), null);
  await db.delete(workspaceMembers);
  assert.equal(await signedIn(), true);

  await createWorkspace("Second workspace");
  assert.equal(await signedIn(), false);
  assert.equal(await currentWorkspace(), null);
});
