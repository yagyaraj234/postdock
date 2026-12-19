import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { desc, eq } from "drizzle-orm";
import { resetDatabase, testDatabaseUrl } from "./database.mjs";

const target = process.env.TEST_DATABASE_URL;

test("an interrupted migration reruns and the recovered beta user can sign in", { skip: !target }, async (t) => {
  process.env.DATABASE_URL = testDatabaseUrl(target).href;
  process.env.APP_URL = "http://localhost:3467";
  process.env.OWNER_EMAIL = "owner@example.test";
  process.env.OWNER_PASSWORD = "owner-password-123";
  process.env.ACCOUNT_KEY = "e".repeat(64);
  process.env.BETTER_AUTH_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.SESSION_SECRET = process.env.BETTER_AUTH_SECRET;
  process.env.PUBLIC_SIGNUP_ENABLED = "0";
  process.env.AUTH_EMAIL_SIMULATION = "0";
  delete process.env.RESEND_API_KEY;

  const { db } = await import("../lib/db");
  const {
    authSessions,
    authUsers,
    authVerifications,
    betaDrafts,
    betaUsers,
    betaWorkspaces,
    posts,
    workspaceMembers,
    workspaces,
  } = await import("../lib/schema");
  const { migrateWorkspaces } = await import("../scripts/migrate-workspaces");
  const { auth } = await import("../lib/auth-server");
  t.after(async () => {
    await resetDatabase(db.$client);
    await db.$client.end();
  });
  await resetDatabase(db.$client);

  const betaWorkspaceId = randomUUID();
  const betaUserId = randomUUID();
  await db.insert(betaWorkspaces).values({ id: betaWorkspaceId, name: "Beta workspace" });
  await db.insert(betaUsers).values({
    id: betaUserId,
    email: "beta@example.test",
    passwordHash: "not-used-by-migration",
    workspaceId: betaWorkspaceId,
  });
  await db.insert(betaDrafts).values({
    id: randomUUID(),
    workspaceId: betaWorkspaceId,
    caption: "Beta caption",
  });

  await assert.rejects(migrateWorkspaces(), /Auth email delivery failed/);
  assert.equal(process.env.AUTH_MIGRATION_MODE, undefined);
  assert.equal(await db.$count(authUsers), 2);
  assert.equal(await db.$count(workspaces), 2);
  assert.equal(await db.$count(workspaceMembers), 2);

  process.env.AUTH_EMAIL_SIMULATION = "1";
  process.env.RESEND_API_KEY = "simulated";
  await migrateWorkspaces();
  assert.equal(await db.$count(authUsers), 2);
  assert.equal(await db.$count(workspaces), 2);
  assert.equal(await db.$count(workspaceMembers), 2);
  assert.equal(await db.$count(posts), 1);
  const [beta] = await db.select().from(authUsers)
    .where(eq(authUsers.email, "beta@example.test"));
  assert.equal(beta.emailVerified, false);

  const [reset] = await db.select().from(authVerifications)
    .orderBy(desc(authVerifications.createdAt))
    .limit(1);
  assert.ok(reset.identifier.startsWith("reset-password:"));
  const newPassword = "beta-recovered-password-123";
  await auth.api.resetPassword({
    body: { newPassword, token: reset.identifier.slice("reset-password:".length) },
  });
  const [verifiedBeta] = await db.select().from(authUsers).where(eq(authUsers.id, beta.id));
  assert.equal(verifiedBeta.emailVerified, true);
  await auth.api.signInEmail({ body: { email: beta.email, password: newPassword } });
  assert.equal(await db.$count(authSessions, eq(authSessions.userId, beta.id)), 1);
});
