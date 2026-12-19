import assert from "node:assert/strict";
import test from "node:test";
import { desc, eq } from "drizzle-orm";
import { resetDatabase, testDatabaseUrl } from "./database.mjs";

const target = process.env.TEST_DATABASE_URL;

test("Better Auth signup, workspace, verification, login, and reset flow", { skip: !target, timeout: 30000 }, async (t) => {
  process.env.DATABASE_URL = testDatabaseUrl(target).href;
  process.env.APP_URL = "http://localhost:3467";
  process.env.BETTER_AUTH_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.SESSION_SECRET = process.env.BETTER_AUTH_SECRET;
  process.env.ACCOUNT_KEY = "e".repeat(64);
  process.env.RESEND_API_KEY = "simulated";
  process.env.AUTH_EMAIL_SIMULATION = "1";
  process.env.PUBLIC_SIGNUP_ENABLED = "1";
  const { db } = await import("../lib/db");
  const {
    authSessions,
    authUsers,
    authVerifications,
    workspaceMembers,
    workspaces,
  } = await import("../lib/schema");
  const { auth } = await import("../lib/auth-server");
  t.after(async () => {
    process.env.PUBLIC_SIGNUP_ENABLED = "0";
    await resetDatabase(db.$client);
    await db.$client.end();
  });
  await resetDatabase(db.$client);

  const email = "flow@example.test";
  const password = "initial-password-123";
  const acceptance = {
    ageConfirmed: true,
    termsVersion: "foundation-1",
    privacyVersion: "foundation-1",
  };
  await assert.rejects(auth.api.signUpEmail({
    body: {
      name: "Flow Test",
      email,
      password,
      ageConfirmed: false,
      termsVersion: "foundation-1",
      privacyVersion: "foundation-1",
      callbackURL: process.env.APP_URL,
    },
  }), (error: unknown) => {
    assert.equal((error as { statusCode?: number }).statusCode, 400);
    return true;
  });
  assert.equal(await db.$count(authUsers, eq(authUsers.email, email)), 0);
  assert.equal(await db.$count(workspaces), 0);

  await auth.api.signUpEmail({
    body: {
      name: "Flow Test",
      email,
      password,
      ...acceptance,
      callbackURL: process.env.APP_URL,
    },
  });
  const [user] = await db.select().from(authUsers).where(eq(authUsers.email, email));
  assert.ok(user);
  assert.equal(user.emailVerified, false);
  assert.equal(user.ageConfirmed, true);
  assert.equal(user.termsVersion, "foundation-1");
  assert.equal(user.privacyVersion, "foundation-1");
  assert.ok(user.termsAcceptedAt instanceof Date);
  assert.equal(await db.$count(workspaceMembers, eq(workspaceMembers.userId, user.id)), 1);
  assert.equal(await db.$count(workspaces), 1);

  // Duplicate signup gets a synthetic response and cannot provision another workspace.
  await auth.api.signUpEmail({
    body: {
      name: "Duplicate Identity",
      email,
      password: "different-password-123",
      ...acceptance,
      callbackURL: process.env.APP_URL,
    },
  });
  assert.equal(await db.$count(workspaces), 1);
  const [unchangedUser] = await db.select().from(authUsers).where(eq(authUsers.id, user.id));
  assert.equal(unchangedUser.name, "Flow Test");

  await assert.rejects(auth.api.signInEmail({ body: { email, password } }));
  await db.update(authUsers).set({ emailVerified: true }).where(eq(authUsers.id, user.id));
  const signedIn = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  const headers = new Headers({ cookie: signedIn.headers.getSetCookie().map(cookie => cookie.split(";")[0]).join("; ") });
  await assert.rejects(auth.api.updateUser({ body: { name: "   " }, headers }));
  await auth.api.updateUser({ body: { name: " Updated Name " }, headers });
  const [updated] = await db.select().from(authUsers).where(eq(authUsers.id, user.id));
  assert.equal(updated.name, "Updated Name");
  assert.equal(updated.email, email);
  assert.equal(await db.$count(workspaceMembers, eq(workspaceMembers.userId, user.id)), 1);
  const sessions = await db.select().from(authSessions).where(eq(authSessions.userId, user.id));
  assert.equal(sessions.length, 1);
  const createdAt = new Date(sessions[0].createdAt).getTime();
  const expiresAt = new Date(sessions[0].expiresAt).getTime();
  assert.ok(expiresAt > createdAt + 29 * 86400_000);
  assert.ok(expiresAt <= createdAt + 90 * 86400_000);

  const changedPassword = "changed-password-789";
  await assert.rejects(auth.api.changePassword({
    body: { currentPassword: "wrong-password", newPassword: changedPassword, revokeOtherSessions: true }, headers,
  }));
  await auth.api.changePassword({
    body: { currentPassword: password, newPassword: changedPassword, revokeOtherSessions: true }, headers,
  });
  assert.equal(await db.$count(authSessions, eq(authSessions.userId, user.id)), 1);
  await assert.rejects(auth.api.signInEmail({ body: { email, password } }));
  await auth.api.signInEmail({ body: { email, password: changedPassword } });

  await auth.api.requestPasswordReset({
    body: { email, redirectTo: process.env.APP_URL + "/reset-password" },
  });
  const verifications = await db.select().from(authVerifications)
    .orderBy(desc(authVerifications.createdAt));
  const reset = verifications.find((row) => row.identifier.startsWith("reset-password:"));
  const resetToken = reset?.identifier.slice("reset-password:".length);
  assert.ok(resetToken);
  const newPassword = "replacement-password-456";
  await auth.api.resetPassword({ body: { newPassword, token: resetToken } });
  assert.equal(await db.$count(authSessions, eq(authSessions.userId, user.id)), 0);
  await assert.rejects(auth.api.signInEmail({ body: { email, password: changedPassword } }));
  await auth.api.signInEmail({ body: { email, password: newPassword } });
  assert.equal(await db.$count(authSessions, eq(authSessions.userId, user.id)), 1);
});
