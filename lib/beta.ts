import { and, desc, eq, gt, lt, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { betaEmail, betaInviteEmail, betaSecret, passwordHash, sessionToken, tokenHash, validInvite, validPassword, validToken, verifyPassword } from "./beta-credentials";
import { createBetaAuthLimiter } from "./beta-auth-limit";
import { db } from "./db";
import { appOrigin } from "./origin";
import { betaDrafts, betaSessions, betaUsers, betaWorkspaces } from "./schema";

const cookie = "postdock_beta";
const life = 7 * 86400;
// Next.js can load multiple server bundles in one process.
const runtime = globalThis as typeof globalThis & {
  postdockBetaAuthLimit?: ReturnType<typeof createBetaAuthLimiter>;
};
const limited = (runtime.postdockBetaAuthLimit ??= createBetaAuthLimiter());

async function startSession(userId: string) {
  const token = sessionToken();
  const expiresAt = new Date(Date.now() + life * 1000);
  await db.transaction(async (tx) => {
    await tx.delete(betaSessions).where(and(eq(betaSessions.userId, userId), lt(betaSessions.expiresAt, new Date())));
    await tx.insert(betaSessions).values({ tokenHash: tokenHash(token), userId, expiresAt });
  });
  (await cookies()).set(cookie, token, {
    httpOnly: true, sameSite: "lax",
    secure: appOrigin(process.env.APP_URL ?? "")?.protocol !== "http:",
    path: "/beta", maxAge: life,
  });
}

export async function betaSignup(rawEmail: string, password: string, name: string, code: string) {
  const secret = betaSecret();
  const email = betaInviteEmail(rawEmail);
  if (!secret || !email ||
      !validPassword(password) || !name || name.length > 80 ||
      !validInvite(secret, email, code)) return false;
  return limited("signup", email, async () => {
    const hash = await passwordHash(password);
    const user = await db.transaction(async (tx) => {
      const [workspace] = await tx.insert(betaWorkspaces).values({ name }).returning({ id: betaWorkspaces.id });
      const [user] = await tx.insert(betaUsers).values({ email, passwordHash: hash, workspaceId: workspace.id })
        .onConflictDoNothing({ target: betaUsers.email }).returning({ id: betaUsers.id });
      if (!user) await tx.delete(betaWorkspaces).where(eq(betaWorkspaces.id, workspace.id));
      return user;
    });
    if (!user) return false;
    await startSession(user.id);
    return true;
  });
}

export async function betaLogin(rawEmail: string, password: string) {
  const email = betaEmail(rawEmail);
  if (!betaSecret() || !email || !validPassword(password)) return false;
  return limited("login", email, async () => {
    const [user] = await db.select({ id: betaUsers.id, hash: betaUsers.passwordHash })
      .from(betaUsers).where(eq(betaUsers.email, email));
    if (!(await verifyPassword(password, user?.hash)) || !user) return false;
    await startSession(user.id);
    return true;
  });
}

// Resolve membership and use it in one short transaction. Take locks in the
// same order as a password reset so revocation cannot race the draft operation.
async function withBetaWorkspace<T>(
  work: (tx: Pick<typeof db, "select" | "insert" | "delete">, workspace: typeof betaWorkspaces.$inferSelect, hash: string) => Promise<T>,
  lock: "share" | "update" = "share",
) {
  if (!betaSecret()) return;
  const token = (await cookies()).get(cookie)?.value;
  if (!validToken(token)) return;
  const hash = tokenHash(token);
  return db.transaction(async (tx) => {
    const [workspace] = await tx.select({ id: betaWorkspaces.id, name: betaWorkspaces.name })
      .from(betaUsers)
      .innerJoin(betaSessions, eq(betaSessions.userId, betaUsers.id))
      .innerJoin(betaWorkspaces, eq(betaWorkspaces.id, betaUsers.workspaceId))
      .where(and(eq(betaSessions.tokenHash, hash), gt(betaSessions.expiresAt, sql`clock_timestamp()`)))
      .for(lock, { of: [betaUsers, betaSessions] });
    if (workspace) return work(tx, workspace, hash);
  });
}

export async function betaLogout(expectedWorkspaceId: string) {
  const ended = await withBetaWorkspace(async (tx, workspace, hash) => {
    if (workspace.id !== expectedWorkspaceId) return false;
    await tx.delete(betaSessions).where(eq(betaSessions.tokenHash, hash));
    return true;
  }, "update");
  if (!ended) return false;
  (await cookies()).set(cookie, "", { path: "/beta", maxAge: 0 });
  return true;
}

export async function betaPlanner() {
  return withBetaWorkspace(async (tx, workspace) => {
    const drafts = await tx.select({ id: betaDrafts.id, caption: betaDrafts.caption })
      .from(betaDrafts).where(eq(betaDrafts.workspaceId, workspace.id))
      .orderBy(desc(betaDrafts.createdAt), desc(betaDrafts.id)).limit(50);
    return { id: workspace.id, name: workspace.name, drafts };
  });
}

export async function saveBetaDraft(expectedWorkspaceId: string, caption: string) {
  const result = await withBetaWorkspace(async (tx, workspace) => {
    if (workspace.id !== expectedWorkspaceId) return "workspace";
    if (!caption || caption.length > 2200) return "draft";
    await tx.insert(betaDrafts).values({ workspaceId: workspace.id, caption });
    return "saved";
  });
  if (result !== "saved") return result ?? "workspace";
}

export async function deleteBetaDraft(id: string) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return false;
  return await withBetaWorkspace(async (tx, workspace) => {
    const [draft] = await tx.delete(betaDrafts)
      .where(and(eq(betaDrafts.workspaceId, workspace.id), eq(betaDrafts.id, id)))
      .returning({ id: betaDrafts.id });
    return Boolean(draft);
  }) ?? false;
}
