import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq } from "drizzle-orm";
import { resetDatabase, testDatabaseUrl } from "./database.mjs";

const target = process.env.TEST_DATABASE_URL;

test("workspace migration preflights conflicts, backfills owner, migrates beta, and reruns safely", { skip: !target, timeout: 30000 }, async (t) => {
  process.env.DATABASE_URL = testDatabaseUrl(target).href;
  process.env.APP_URL = "http://localhost:3467";
  process.env.OWNER_EMAIL = "owner@example.test";
  process.env.OWNER_PASSWORD = "owner-password-123";
  process.env.ACCOUNT_KEY = "e".repeat(64);
  process.env.BETTER_AUTH_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.SESSION_SECRET = process.env.BETTER_AUTH_SECRET;
  process.env.PUBLIC_SIGNUP_ENABLED = "0";
  process.env.RESEND_API_KEY = "simulated";
  process.env.AUTH_EMAIL_SIMULATION = "1";
  const { db } = await import("../lib/db");
  const {
    accounts,
    authUsers,
    betaDrafts,
    betaUsers,
    betaWorkspaces,
    posts,
    workspaceMembers,
    workspaces,
  } = await import("../lib/schema");
  const { credentialIdentity, open, seal } = await import("../lib/security");
  const { ensureLegacyWorkspace } = await import("../lib/workspace");
  const { openWorkspaceCredential } = await import("../lib/workspace-crypto");
  const { migrateWorkspaces } = await import("../scripts/migrate-workspaces");
  t.after(async () => {
    await resetDatabase(db.$client);
    await db.$client.end();
  });
  await resetDatabase(db.$client);

  const betaWorkspaceId = randomUUID();
  const betaUserId = randomUUID();
  const betaDraftId = randomUUID();
  await db.insert(betaWorkspaces).values({ id: betaWorkspaceId, name: "Beta workspace" });
  await db.insert(betaUsers).values({
    id: betaUserId,
    email: "beta@example.test",
    passwordHash: "not-used-by-migration",
    workspaceId: betaWorkspaceId,
  });
  await db.insert(betaDrafts).values({
    id: betaDraftId,
    workspaceId: betaWorkspaceId,
    caption: "Beta caption",
  });
  await db.insert(authUsers).values({
    id: randomUUID(),
    name: "Conflicting identity",
    email: "beta@example.test",
    emailVerified: true,
  });

  await assert.rejects(migrateWorkspaces(), /Explicit merge required/);
  assert.equal(await db.$count(workspaces), 0);
  assert.equal(await db.$count(authUsers, eq(authUsers.email, "owner@example.test")), 0);

  // Owner-email conflicts also stop before any workspace write.
  await db.delete(authUsers).where(eq(authUsers.email, "beta@example.test"));
  await db.insert(authUsers).values({
    id: randomUUID(),
    name: "Independent owner-identity conflict",
    email: "owner@example.test",
    emailVerified: true,
  });
  await assert.rejects(migrateWorkspaces(), /owner email/);
  assert.equal(await db.$count(workspaces), 0);
  await db.delete(authUsers).where(eq(authUsers.email, "owner@example.test"));

  // Remove the conflicts, then seed legacy-owner rows that need backfill.
  const ownerAccountId = randomUUID();
  const ownerPostId = randomUUID();
  const legacyToken = seal(
    "owner-access",
    credentialIdentity("linkedin", "owner-profile").access,
  );
  await db.insert(accounts).values({
    id: ownerAccountId,
    workspaceId: null,
    channel: "linkedin",
    externalId: "owner-profile",
    name: "Owner profile",
    token: legacyToken,
  });
  await db.insert(posts).values({
    id: ownerPostId,
    workspaceId: null,
    accountId: ownerAccountId,
    channel: "linkedin",
    kind: "text",
    body: "Owner draft",
    status: "draft",
  });

  await migrateWorkspaces();
  const owner = await ensureLegacyWorkspace();
  const [ownerAccount] = await db.select().from(accounts).where(eq(accounts.id, ownerAccountId));
  assert.equal(ownerAccount.workspaceId, owner.id);
  assert.notEqual(ownerAccount.token, legacyToken);
  assert.equal(
    openWorkspaceCredential(owner, ownerAccountId, "linkedin", "owner-profile", ownerAccount.token!),
    "owner-access",
  );
  assert.throws(() => open(ownerAccount.token!, credentialIdentity("linkedin", "owner-profile").access));
  const [ownerPost] = await db.select().from(posts).where(eq(posts.id, ownerPostId));
  assert.equal(ownerPost.workspaceId, owner.id);
  assert.ok(await db.$count(workspaceMembers, eq(workspaceMembers.workspaceId, owner.id)));

  const [betaMapping] = await db.select().from(workspaces)
    .where(eq(workspaces.legacyKey, `beta:${betaUserId}`));
  assert.ok(betaMapping);
  const [betaAuthUser] = await db.select().from(authUsers)
    .where(eq(authUsers.email, "beta@example.test"));
  assert.equal(betaAuthUser.emailVerified, false);
  assert.ok(await db.$count(workspaceMembers, eq(workspaceMembers.workspaceId, betaMapping.id)));
  const [betaPost] = await db.select().from(posts)
    .where(eq(posts.requestId, `beta:${betaDraftId}`));
  assert.equal(betaPost.workspaceId, betaMapping.id);
  assert.equal(betaPost.status, "draft");
  assert.equal(betaPost.accountId, null);

  const workspaceCount = await db.$count(workspaces);
  const postCount = await db.$count(posts);
  await migrateWorkspaces();
  assert.equal(await db.$count(workspaces), workspaceCount);
  assert.equal(await db.$count(posts), postCount);
  const [rerunAccount] = await db.select().from(accounts).where(eq(accounts.id, ownerAccountId));
  assert.equal(
    openWorkspaceCredential(owner, ownerAccountId, "linkedin", "owner-profile", rerunAccount.token!),
    "owner-access",
  );

  process.env.AUTH_EMAIL_SIMULATION = "0";
  delete process.env.RESEND_API_KEY;
  await assert.rejects(migrateWorkspaces(), /Auth email delivery failed/);
});
