import { and, desc, eq, gt, lt, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { betaEmail, betaInviteEmail, betaSecret, passwordHash, sessionToken, tokenHash, betaCodeHash, type BetaCodePurpose, validPassword, validToken, verifyPassword } from "./beta-credentials";
import { createBetaAuthLimiter } from "./beta-auth-limit";
import { db } from "./db";
import { appOrigin } from "./origin";
import { betaCodes, betaDrafts, betaSessions, betaUsers, betaWorkspaces } from "./schema";

const cookie = "postdock_beta";
const life = 7 * 86400;
export const draftLimit = 50;
const runtime = globalThis as typeof globalThis & {
  postdockBetaAuthLimit?: ReturnType<typeof createBetaAuthLimiter>;
};
const limited = (runtime.postdockBetaAuthLimit ??= createBetaAuthLimiter(async () => {
  const jar = await cookies();
  const previous = jar.get("postdock_beta_attempt")?.value;
  const id = validToken(previous) ? previous : sessionToken();
  jar.set("postdock_beta_attempt", id, {
    httpOnly: true, sameSite: "lax",
    secure: appOrigin(process.env.APP_URL ?? "")?.protocol !== "http:",
    path: "/beta", maxAge: 60,
  });
  return id;
}));

// Recheck the exact credential under a shared user lock before issuing a
// session. A concurrent reset either removes this session or changes the hash
// before this transaction can create one.
async function startSession(userId: string, expectedHash: string) {
  const token = sessionToken();
  const expiresAt = sql`clock_timestamp() + ${life} * interval '1 second'`;
  const started = await db.transaction(async (tx) => {
    const [current] = await tx.select({ id: betaUsers.id }).from(betaUsers)
      .where(and(eq(betaUsers.id, userId), eq(betaUsers.passwordHash, expectedHash))).for("share");
    if (!current) return false;
    await tx.delete(betaSessions).where(and(eq(betaSessions.userId, userId), lt(betaSessions.expiresAt, sql`clock_timestamp()`)));
    await tx.insert(betaSessions).values({ tokenHash: tokenHash(token), userId, expiresAt });
    return true;
  });
  if (!started) return false;
  (await cookies()).set(cookie, token, {
    httpOnly: true, sameSite: "lax",
    secure: appOrigin(process.env.APP_URL ?? "")?.protocol !== "http:",
    path: "/beta", maxAge: life,
  });
  return true;
}

// Reject invalid codes before scrypt. Recheck the same conditions after hashing
// so revocation, replacement or expiry during the hash still prevents redemption.
async function prepareCode(secret: string, purpose: BetaCodePurpose, email: string, code: string, password: string) {
  const matches = and(
    eq(betaCodes.email, email), eq(betaCodes.purpose, purpose),
    eq(betaCodes.codeHash, betaCodeHash(secret, purpose, email, code)),
    gt(betaCodes.expiresAt, sql`clock_timestamp()`),
  );
  const [valid] = await db.select({ email: betaCodes.email }).from(betaCodes).where(matches);
  if (!valid) return;
  return {
    hash: await passwordHash(password),
    async consume(tx: Pick<typeof db, "delete">) {
      const [grant] = await tx.delete(betaCodes).where(matches).returning({ userId: betaCodes.userId });
      return grant;
    },
  };
}

export async function betaSignup(rawEmail: string, password: string, name: string, code: string) {
  const secret = betaSecret();
  const email = betaInviteEmail(rawEmail);
  if (!secret || !email || !validPassword(password) || !name || name.length > 80 || !validToken(code)) return false;
  return limited("signup", email, async () => {
    const invite = await prepareCode(secret, "invite", email, code, password);
    if (!invite) return false;
    const user = await db.transaction(async (tx) => {
      if (!await invite.consume(tx)) return;
      const [workspace] = await tx.insert(betaWorkspaces).values({ name }).returning({ id: betaWorkspaces.id });
      const [user] = await tx.insert(betaUsers).values({ email, passwordHash: invite.hash, workspaceId: workspace.id })
        .onConflictDoNothing({ target: betaUsers.email }).returning({ id: betaUsers.id });
      if (!user) {
        await tx.delete(betaWorkspaces).where(eq(betaWorkspaces.id, workspace.id));
        return;
      }
      return user;
    });
    return user ? startSession(user.id, invite.hash) : false;
  });
}

export async function betaReset(rawEmail: string, password: string, code: string) {
  const secret = betaSecret();
  const email = betaInviteEmail(rawEmail);
  if (!secret || !email || !validPassword(password) || !validToken(code)) return false;
  return limited("reset", email, async () => {
    const reset = await prepareCode(secret, "reset", email, code, password);
    if (!reset) return false;
    return db.transaction(async (tx) => {
      const grant = await reset.consume(tx);
      if (!grant?.userId) return false;
      const [user] = await tx.update(betaUsers).set({ passwordHash: reset.hash })
        .where(and(eq(betaUsers.id, grant.userId), eq(betaUsers.email, email))).returning({ id: betaUsers.id });
      if (!user) return false;
      await tx.delete(betaSessions).where(eq(betaSessions.userId, user.id));
      return true;
    });
  });
}

export async function betaLogin(rawEmail: string, password: string) {
  const email = betaEmail(rawEmail);
  if (!betaSecret() || !email || !validPassword(password)) return false;
  return limited("login", email, async () => {
    const [user] = await db.select({ id: betaUsers.id, hash: betaUsers.passwordHash })
      .from(betaUsers).where(eq(betaUsers.email, email));
    if (!(await verifyPassword(password, user?.hash)) || !user) return false;
    return startSession(user.id, user.hash);
  });
}

export async function hasBetaCookie() {
  return (await cookies()).has(cookie);
}

// Draft changes hold membership and session locks. Reads share a single snapshot without blocking revocation.
async function withBetaWorkspace<T>(
  work: (tx: Pick<typeof db, "select" | "insert" | "delete" | "$count">, workspace: typeof betaWorkspaces.$inferSelect, hash: string) => Promise<T>,
  mode: "draft" | "logout" | "read" = "draft",
) {
  if (!betaSecret()) return;
  const token = (await cookies()).get(cookie)?.value;
  if (!validToken(token)) return;
  const hash = tokenHash(token);
  return db.transaction(async (tx) => {
    const membership = tx.select({ id: betaWorkspaces.id, name: betaWorkspaces.name })
      .from(betaUsers)
      .innerJoin(betaSessions, eq(betaSessions.userId, betaUsers.id))
      .innerJoin(betaWorkspaces, eq(betaWorkspaces.id, betaUsers.workspaceId))
      .where(and(eq(betaSessions.tokenHash, hash), gt(betaSessions.expiresAt, sql`clock_timestamp()`)));
    if (mode === "draft") membership.for("share", { of: [betaUsers, betaSessions] });
    if (mode === "logout") membership.for("update", { of: betaSessions });
    const [workspace] = await membership;
    if (workspace) return work(tx, workspace, hash);
  }, mode === "read" ? { isolationLevel: "repeatable read", accessMode: "read only" } : undefined);
}

export async function betaLogout(expectedWorkspaceId: string) {
  const ended = await withBetaWorkspace(async (tx, workspace, hash) => {
    if (workspace.id !== expectedWorkspaceId) return false;
    await tx.delete(betaSessions).where(eq(betaSessions.tokenHash, hash));
    return true;
  }, "logout");
  if (ended === false) return false;
  (await cookies()).set(cookie, "", { path: "/beta", maxAge: 0 });
  return true;
}

export async function betaPlanner() {
  return withBetaWorkspace(async (tx, workspace) => {
    const drafts = await tx.select({ id: betaDrafts.id, caption: betaDrafts.caption })
      .from(betaDrafts).where(eq(betaDrafts.workspaceId, workspace.id))
      .orderBy(desc(betaDrafts.createdAt), desc(betaDrafts.id)).limit(draftLimit);
    return { id: workspace.id, name: workspace.name, drafts };
  }, "read");
}

export async function saveBetaDraft(expectedWorkspaceId: string, caption: string) {
  const result = await withBetaWorkspace(async (tx, workspace) => {
    if (workspace.id !== expectedWorkspaceId) return "workspace";
    if (!caption || caption.length > 2200) return "draft";
    // Serialize the quota check with other saves in this workspace.
    await tx.select({ id: betaWorkspaces.id }).from(betaWorkspaces)
      .where(eq(betaWorkspaces.id, workspace.id)).for("no key update");
    if (await tx.$count(betaDrafts, eq(betaDrafts.workspaceId, workspace.id)) >= draftLimit) return "full";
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
