import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { eq, isNull, or, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db } from "./db";
import { signedIn as legacySignedIn } from "./auth";
import { InputError } from "./security";
import {
  authSessions,
  workspaceMembers,
  workspaces,
} from "./schema";
import { createEncryptedWorkspaceKey } from "./workspace-crypto";

const absoluteSessionCapMs = 90 * 86400_000;

export type WorkspaceContext = {
  id: string;
  name: string;
  legacyKey: string | null;
  encryptedKey: string;
  keyVersion: number;
  mode: "legacy" | "user" | "system";
  userId?: string;
  email?: string;
  displayName?: string;
};

type WorkspaceRow = typeof workspaces.$inferSelect;

function context(
  row: WorkspaceRow,
  mode: WorkspaceContext["mode"],
  identity: { userId?: string; email?: string; displayName?: string } = {},
): WorkspaceContext {
  return {
    id: row.id,
    name: row.name,
    legacyKey: row.legacyKey,
    encryptedKey: row.encryptedKey,
    keyVersion: row.keyVersion,
    mode,
    ...identity,
  };
}

/** Null workspace_id is visible only to the initial owner's migration context. */
export function workspaceCondition(column: PgColumn, workspace: WorkspaceContext): SQL | undefined {
  return workspace.mode === "legacy"
    ? or(eq(column, workspace.id), isNull(column))
    : eq(column, workspace.id);
}

export async function getWorkspace(id: string): Promise<WorkspaceContext | null> {
  const [row] = await db.select().from(workspaces).where(eq(workspaces.id, id)).limit(1);
  if (!row) return null;
  return context(row, row.legacyKey === "owner" ? "legacy" : "system");
}

export async function ensureLegacyWorkspace(): Promise<WorkspaceContext> {
  const existing = await db.select().from(workspaces).where(eq(workspaces.legacyKey, "owner")).limit(1);
  if (existing[0]) {
    return context(existing[0], "legacy", {
      email: process.env.OWNER_EMAIL,
    });
  }
  const id = randomUUID();
  await db.insert(workspaces).values({
    id,
    name: "Owner workspace",
    legacyKey: "owner",
    encryptedKey: createEncryptedWorkspaceKey(id),
  }).onConflictDoNothing({ target: workspaces.legacyKey });
  const [row] = await db.select().from(workspaces).where(eq(workspaces.legacyKey, "owner")).limit(1);
  if (!row) throw Error("Could not initialize the owner workspace.");
  return context(row, "legacy", { email: process.env.OWNER_EMAIL });
}

export async function createWorkspace(
  name: string,
  member?: { userId: string; email: string },
  options: { legacyKey?: string } = {},
): Promise<WorkspaceContext> {
  const id = randomUUID();
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(workspaces).values({
      id,
      name: name.trim().slice(0, 80) || "Personal workspace",
      legacyKey: options.legacyKey ?? null,
      encryptedKey: createEncryptedWorkspaceKey(id),
    }).returning();
    if (member) {
      await tx.insert(workspaceMembers).values({
        workspaceId: id,
        userId: member.userId,
        role: "owner",
      });
    }
    return context(row, member ? "user" : "system", member);
  });
}

export async function currentWorkspace(): Promise<WorkspaceContext | null> {
  const { auth } = await import("./auth-server");
  const requestHeaders = await headers();
  const session = await auth.api.getSession({ headers: requestHeaders }).catch(() => null);
  if (session?.user) {
    const createdAt = new Date(session.session.createdAt).getTime();
    if (!Number.isFinite(createdAt) || Date.now() - createdAt >= absoluteSessionCapMs) {
      await db.delete(authSessions).where(eq(authSessions.token, session.session.token));
      return null;
    }
    const [membership] = await db.select({ workspace: workspaces })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, session.user.id))
      .limit(1);
    if (!membership) return null;
    return context(membership.workspace, "user", {
      userId: session.user.id,
      email: session.user.email,
      displayName: session.user.name,
    });
  }
  if (!(await legacySignedIn())) return null;
  return ensureLegacyWorkspace();
}

export async function requireWorkspace() {
  const workspace = await currentWorkspace();
  if (!workspace) throw new InputError("Session expired. Reload to sign in.");
  return workspace;
}

export function sameWorkspace(left: WorkspaceContext, right: WorkspaceContext) {
  return left.id === right.id;
}
