import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { eq } from "drizzle-orm";
import { resetDatabase, testDatabaseUrl } from "./database.mjs";

const target = process.env.TEST_DATABASE_URL;

test("workspace identity requires membership and enforces the absolute session cap", { skip: !target, timeout: 20000 }, async (t) => {
  process.env.DATABASE_URL = testDatabaseUrl(target).href;
  process.env.APP_URL = "http://localhost:3467";
  process.env.ACCOUNT_KEY = "e".repeat(64);
  process.env.BETTER_AUTH_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.SESSION_SECRET = process.env.BETTER_AUTH_SECRET;
  process.env.PUBLIC_SIGNUP_ENABLED = "0";
  const { db } = await import("../lib/db");
  const { authUsers, authSessions } = await import("../lib/schema");
  const { auth } = await import("../lib/auth-server");
  const headers = createRequire(import.meta.url)("next/headers");
  t.mock.method(headers, "headers", async () => new Headers());
  const { createWorkspace, currentWorkspace } = await import("../lib/workspace");
  t.after(async () => {
    await resetDatabase(db.$client);
    await db.$client.end();
  });
  await resetDatabase(db.$client);

  const member = { id: randomUUID(), email: "member@example.test" };
  const outsider = { id: randomUUID(), email: "outsider@example.test" };
  await db.insert(authUsers).values([
    { id: member.id, name: "Member", email: member.email, emailVerified: true },
    { id: outsider.id, name: "Outsider", email: outsider.email, emailVerified: true },
  ]);
  const workspace = await createWorkspace("Member workspace", {
    userId: member.id,
    email: member.email,
  });
  const session = {
    user: { id: member.id, email: member.email },
    session: { createdAt: new Date(), token: "current-token" },
  };
  const getSession = t.mock.method(auth.api, "getSession", async () => session);
  assert.equal((await currentWorkspace())?.id, workspace.id);

  getSession.mock.mockImplementation(async () => ({
    user: { id: outsider.id, email: outsider.email },
    session: { createdAt: new Date(), token: "outsider-token" },
  }));
  assert.equal(await currentWorkspace(), null);

  const expiredToken = "cap-token";
  await db.insert(authSessions).values({
    id: randomUUID(),
    token: expiredToken,
    userId: member.id,
    createdAt: new Date(Date.now() - 91 * 86400_000),
    expiresAt: new Date(Date.now() + 86400_000),
  });
  getSession.mock.mockImplementation(async () => ({
    user: { id: member.id, email: member.email },
    session: {
      createdAt: new Date(Date.now() - 91 * 86400_000),
      token: expiredToken,
    },
  }));
  assert.equal(await currentWorkspace(), null);
  assert.equal(await db.$count(authSessions, eq(authSessions.token, expiredToken)), 0);
});
