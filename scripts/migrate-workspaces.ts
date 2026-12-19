import "dotenv/config";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { and, eq, isNull, sql } from "drizzle-orm";
import { auth } from "../lib/auth-server";
import { db } from "../lib/db";
import { publicSignupEnabled } from "../lib/public-signup";
import { withAuthEmailDeliveryCapture } from "../lib/auth-email-delivery";
import {
  accounts,
  authSessions,
  authUsers,
  betaDrafts,
  betaUsers,
  betaWorkspaces,
  mcpOAuthGrants,
  posts,
  workspaceMembers,
  workspaces,
} from "../lib/schema";
import {
  createWorkspace,
  ensureLegacyWorkspace,
  type WorkspaceContext,
} from "../lib/workspace";
import {
  openWorkspaceCredential,
  sealWorkspaceCredential,
} from "../lib/workspace-crypto";

const ownerTables = [
  "accounts",
  "audience_answers",
  "audience_segments",
  "export_mappings",
  "flow_events",
  "flow_runs",
  "flow_versions",
  "flows",
  "form_exports",
  "instagram_comments",
  "mcp_oauth_grants",
  "posts",
  "r2_media_discards",
  "rule_requests",
  "rules",
  "social_reply_events",
  "social_reply_rules",
] as const;

async function findUser(email: string) {
  const [user] = await db.select().from(authUsers)
    .where(eq(authUsers.email, email.toLowerCase()))
    .limit(1);
  return user;
}

async function findBetaWorkspace(betaUserId: string) {
  const [workspace] = await db.select().from(workspaces)
    .where(eq(workspaces.legacyKey, `beta:${betaUserId}`))
    .limit(1);
  return workspace;
}

async function createAuthUser(email: string, name: string, password: string, verified: boolean) {
  const normalized = email.toLowerCase();
  const existing = await findUser(normalized);
  if (existing) return { user: existing, created: false };
  // Migration mode suppresses the automatic verification message. Owner users
  // are marked verified below; beta recovery is sent after membership exists.
  await auth.api.signUpEmail({
    body: {
      name: name.slice(0, 80) || "Postdock user",
      email: normalized,
      password,
      callbackURL: process.env.APP_URL,
    },
  });
  const user = await findUser(normalized);
  if (!user) throw Error("Better Auth user creation did not persist.");
  await db.update(authUsers).set({ emailVerified: verified })
    .where(eq(authUsers.id, user.id));
  await db.delete(authSessions).where(eq(authSessions.userId, user.id));
  return { user: { ...user, emailVerified: verified }, created: true };
}

async function ensureMembership(workspaceId: string, userId: string) {
  await db.insert(workspaceMembers).values({ workspaceId, userId, role: "owner" })
    .onConflictDoNothing();
  const [membership] = await db.select().from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId))
    .limit(1);
  if (!membership || membership.workspaceId !== workspaceId)
    throw Error("Explicit account merge required for an existing workspace membership.");
}

function andTokenUnchanged(id: string, token: string | null, refreshToken: string | null) {
  return and(
    eq(accounts.id, id),
    token === null ? isNull(accounts.token) : eq(accounts.token, token),
    refreshToken === null ? isNull(accounts.refreshToken) : eq(accounts.refreshToken, refreshToken),
  );
}

async function backfillOwner(owner: WorkspaceContext, ownerUserId: string) {
  for (const table of ownerTables) {
    // Fixed whitelist only; no table name comes from user input.
    await db.execute(sql`update ${sql.raw(`"${table}"`)}
      set "workspace_id" = ${owner.id} where "workspace_id" is null`);
  }
  await db.update(mcpOAuthGrants).set({ userId: ownerUserId })
    .where(eq(mcpOAuthGrants.workspaceId, owner.id));

  const rows = await db.select().from(accounts)
    .where(eq(accounts.workspaceId, owner.id));
  let reencrypted = 0;
  for (const account of rows) {
    const changes: { token?: string; refreshToken?: string | null } = {};
    if (account.token) {
      const plain = openWorkspaceCredential(
        owner, account.id, account.channel, account.externalId, account.token,
      );
      changes.token = sealWorkspaceCredential(
        owner, account.id, account.channel, account.externalId, plain,
      );
    }
    if (account.refreshToken) {
      const plain = openWorkspaceCredential(
        owner, account.id, account.channel, account.externalId, account.refreshToken, "refresh",
      );
      changes.refreshToken = sealWorkspaceCredential(
        owner, account.id, account.channel, account.externalId, plain, "refresh",
      );
    }
    if (Object.keys(changes).length) {
      await db.update(accounts).set(changes)
        .where(andTokenUnchanged(account.id, account.token, account.refreshToken));
      reencrypted++;
    }
  }
  return reencrypted;
}

async function findMembership(userId: string) {
  const [membership] = await db.select().from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId))
    .limit(1);
  return membership;
}

async function preflightOwner() {
  const email = process.env.OWNER_EMAIL!.toLowerCase();
  const existing = await findUser(email);
  if (!existing) return;
  const [owner] = await db.select().from(workspaces)
    .where(eq(workspaces.legacyKey, "owner"))
    .limit(1);
  const membership = await findMembership(existing.id);
  if (!owner || membership?.workspaceId !== owner.id)
    throw Error(`Explicit merge required for owner email ${email}.`);
}

async function preflightBeta() {
  const betaRows = await db.select({ user: betaUsers }).from(betaUsers);
  for (const { user } of betaRows) {
    const email = user.email.toLowerCase();
    const mapping = await findBetaWorkspace(user.id);
    const existing = await findUser(email);
    if (!mapping && existing)
      throw Error(`Explicit merge required for beta email ${email}.`);
    if (mapping && existing) {
      const membership = await findMembership(existing.id);
      if (membership?.workspaceId !== mapping.id)
        throw Error(`Explicit merge required for beta email ${email}.`);
    }
  }
}

async function migrateBeta() {
  const betaRows = await db.select({
    user: betaUsers,
    workspace: betaWorkspaces,
  }).from(betaUsers)
    .innerJoin(betaWorkspaces, eq(betaWorkspaces.id, betaUsers.workspaceId));

  let migrated = 0;
  for (const { user: betaUser, workspace: betaWorkspace } of betaRows) {
    const email = betaUser.email.toLowerCase();
    const existingMapping = await findBetaWorkspace(betaUser.id);
    const existingUser = await findUser(email);
    const user = existingUser ?? (await createAuthUser(
      email,
      betaWorkspace.name,
      randomBytes(32).toString("base64url"),
      false,
    )).user;
    const workspaceId = existingMapping?.id ?? (await createWorkspace(
      betaWorkspace.name,
      { userId: user.id, email },
      { legacyKey: `beta:${betaUser.id}` },
    )).id;
    await ensureMembership(workspaceId, user.id);

    const drafts = await db.select().from(betaDrafts)
      .where(eq(betaDrafts.workspaceId, betaWorkspace.id));
    for (const draft of drafts) {
      await db.insert(posts).values({
        workspaceId,
        accountId: null,
        channel: "instagram",
        kind: "text",
        body: draft.caption,
        status: "draft",
        requestId: `beta:${draft.id}`,
        updatedAt: draft.createdAt,
      }).onConflictDoNothing({ target: posts.requestId });
    }
    // Beta passwords are intentionally unknown. Every unverified migrated user
    // receives a fresh reset path on an explicit migration rerun.
    if (!user.emailVerified) {
      await withAuthEmailDeliveryCapture(() => auth.api.requestPasswordReset({
        body: { email, redirectTo: process.env.APP_URL + "/reset-password" },
      }));
    }
    migrated++;
  }
  return migrated;
}

export async function migrateWorkspaces() {
  if (publicSignupEnabled())
    throw Error("Disable PUBLIC_SIGNUP_ENABLED before running workspace migration.");
  if (!process.env.APP_URL || !process.env.OWNER_EMAIL || !process.env.OWNER_PASSWORD)
    throw Error("APP_URL, OWNER_EMAIL and OWNER_PASSWORD are required for initial migration.");

  const previousMode = process.env.AUTH_MIGRATION_MODE;
  process.env.AUTH_MIGRATION_MODE = "1";
  try {
    // Conflict preflight happens before any owner or beta write.
    await preflightOwner();
    await preflightBeta();
    const email = process.env.OWNER_EMAIL.toLowerCase();
    const { user: ownerUser } = await createAuthUser(
      email,
      "Postdock owner",
      process.env.OWNER_PASSWORD,
      true,
    );
    const owner = await ensureLegacyWorkspace();
    await ensureMembership(owner.id, ownerUser.id);
    const reencrypted = await backfillOwner(owner, ownerUser.id);
    const betaMigrated = await migrateBeta();
    console.log(JSON.stringify({
      ownerWorkspaceId: owner.id,
      reencrypted,
      betaMigrated,
      publicSignupEnabled: false,
    }));
  } finally {
    if (previousMode === undefined) delete process.env.AUTH_MIGRATION_MODE;
    else process.env.AUTH_MIGRATION_MODE = previousMode;
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  migrateWorkspaces().catch((error) => {
    console.error("Workspace migration failed:", error instanceof Error ? error.message : "Unknown error");
    process.exitCode = 1;
  });
}
