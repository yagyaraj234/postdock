import { and, desc, eq, gt, lt } from "drizzle-orm";
import { cookies } from "next/headers";
import { betaEmail, betaInviteEmail, betaSecret, passwordHash, sessionToken, tokenHash, validInvite, validPassword, validToken, verifyPassword } from "./beta-credentials";
import { db } from "./db";
import { appOrigin } from "./origin";
import { betaDrafts, betaSessions, betaUsers, betaWorkspaces } from "./schema";

const cookie = "postdock_beta";
const life = 7 * 86400;
export const draftLimit = 50;
const runtime = globalThis as typeof globalThis & {
  postdockBetaAuth?: { reset: number; attempts: number; active: number };
};
const auth = (runtime.postdockBetaAuth ??= { reset: 0, attempts: 0, active: 0 });

async function limited(work: () => Promise<boolean>) {
  const now = Date.now();
  if (now >= auth.reset) {
    auth.reset = now + 60_000;
    auth.attempts = 0;
  }
  if (auth.attempts >= 40 || auth.active >= 2) return false;
  auth.attempts++;
  auth.active++;
  try { return await work(); }
  finally { auth.active--; }
}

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
  return limited(async () => {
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
  return limited(async () => {
    const [user] = await db.select({ id: betaUsers.id, hash: betaUsers.passwordHash })
      .from(betaUsers).where(eq(betaUsers.email, email));
    if (!(await verifyPassword(password, user?.hash)) || !user) return false;
    await startSession(user.id);
    return true;
  });
}

export async function betaLogout() {
  if (!betaSecret()) return;
  const jar = await cookies();
  const token = jar.get(cookie)?.value;
  if (validToken(token)) await db.delete(betaSessions).where(eq(betaSessions.tokenHash, tokenHash(token)));
  jar.set(cookie, "", { path: "/beta", maxAge: 0 });
}

async function betaWorkspace() {
  if (!betaSecret()) return;
  const token = (await cookies()).get(cookie)?.value;
  if (!validToken(token)) return;
  const [workspace] = await db.select({ id: betaWorkspaces.id, name: betaWorkspaces.name })
    .from(betaSessions)
    .innerJoin(betaUsers, eq(betaUsers.id, betaSessions.userId))
    .innerJoin(betaWorkspaces, eq(betaWorkspaces.id, betaUsers.workspaceId))
    .where(and(eq(betaSessions.tokenHash, tokenHash(token)), gt(betaSessions.expiresAt, new Date())));
  return workspace;
}

export async function betaPlanner() {
  const workspace = await betaWorkspace();
  if (!workspace) return;
  const drafts = await db.select({ id: betaDrafts.id, caption: betaDrafts.caption })
    .from(betaDrafts).where(eq(betaDrafts.workspaceId, workspace.id))
    .orderBy(desc(betaDrafts.createdAt), desc(betaDrafts.id)).limit(draftLimit);
  return { id: workspace.id, name: workspace.name, drafts };
}

export async function saveBetaDraft(expectedWorkspaceId: string, caption: string) {
  const workspace = await betaWorkspace();
  if (!workspace || workspace.id !== expectedWorkspaceId) return "workspace";
  if (!caption || caption.length > 2200) return "draft";
  return db.transaction(async (tx) => {
    // Serialize the quota check with other saves in this workspace.
    await tx.select({ id: betaWorkspaces.id }).from(betaWorkspaces)
      .where(eq(betaWorkspaces.id, workspace.id)).for("no key update");
    if (await tx.$count(betaDrafts, eq(betaDrafts.workspaceId, workspace.id)) >= draftLimit) return "full" as const;
    await tx.insert(betaDrafts).values({ workspaceId: workspace.id, caption });
  });
}

export async function deleteBetaDraft(id: string) {
  const workspace = await betaWorkspace();
  if (!workspace || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return false;
  const [draft] = await db.delete(betaDrafts)
    .where(and(eq(betaDrafts.workspaceId, workspace.id), eq(betaDrafts.id, id)))
    .returning({ id: betaDrafts.id });
  return Boolean(draft);
}
