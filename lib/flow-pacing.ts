import { and, desc, eq, gt, inArray, lte, sql, type SQL } from "drizzle-orm";
import type { Pacing } from "./flow-store";
import { activeCredential } from "./accounts";
import { db } from "./db";
import { eligibleRun } from "./flow-delivery";
import { suppressionId, type FlowTransaction } from "./flow-inbound";
import { wake } from "./queue";
import { accounts, flowEvents, flowRuns, posts, type Post } from "./schema";
import { InputError } from "./security";

const defaults = { revision: 1, hourlyLimit: 0, publicHourlyLimit: 0, delaySeconds: 0, cooldownSeconds: 0, markRead: false };
const hour = 3600000;
const reasons = { public: "Waiting for public reply capacity.", cooldown: "Waiting for participant cooldown.", delay: "Waiting between replies.", hourly: "Waiting for hourly reply capacity." };

export async function managePacing(accountId: string, revision?: number, settings?: Pacing) {
  const result = await db.transaction(async tx => {
    const [account] = await tx.select({ pacing: accounts.pacing }).from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.channel, "instagram"), activeCredential())).for("no key update");
    if (!account) throw new InputError("Choose a connected Instagram profile.");
    let pacing = account.pacing ?? defaults;
    const replies = and(eq(posts.accountId, accountId), inArray(posts.kind, ["reply", "private"]));
    if (settings) {
      if (revision !== pacing.revision) throw new InputError("Stale pacing revision. Reload and review.");
      pacing = { ...settings, revision: revision + 1 };
      await tx.update(accounts).set({ pacing }).where(eq(accounts.id, accountId));
      // Re-evaluate only pacing holds. Never shorten a provider backoff.
      await tx.update(posts).set({ retryAt: null, error: null })
        .where(and(replies, eq(posts.status, "scheduled"), inArray(posts.error, Object.values(reasons))));
    }
    const scheduled = eq(posts.status, "scheduled");
    const due = sql`coalesce(${posts.retryAt}, ${posts.scheduledAt})`;
    const total = (predicate: SQL) => sql`count(*) filter (where ${predicate})`.mapWith(Number);
    const held = (reason: string) => total(sql`${scheduled} and ${posts.error} = ${reason}`);
    const [queue] = await tx.select({
      queued: total(inArray(posts.status, ["scheduled", "preparing", "sending"])),
      due: total(sql`${scheduled} and ${due} <= now()`),
      nextDue: sql`min(${due}) filter (where ${scheduled})`.mapWith(posts.scheduledAt),
      expired: total(sql`${posts.status} = 'cancelled' and ${posts.error} ilike '%expir%'`),
      reasons: { public: held(reasons.public), hourly: held(reasons.hourly), delay: held(reasons.delay), cooldown: held(reasons.cooldown) },
    }).from(posts).where(replies);
    return { pacing, queue };
  });
  if (settings) wake();
  return result;
}

export async function directEligibility(tx: FlowTransaction, accountId: string, commentId: string) {
  const [legacy] = await tx.select().from(flowEvents).where(and(
    eq(flowEvents.accountId, accountId), eq(flowEvents.eventId, "legacy:" + commentId),
  ));
  if (!legacy) return {}; // Legacy posts queued before participant binding.
  const subject = String(legacy.data?.subject);
  const [stop] = await tx.select({ id: flowEvents.eventId }).from(flowEvents).where(and(
    eq(flowEvents.accountId, accountId), eq(flowEvents.eventId, subject),
  ));
  const deadline = legacy.expiresAt;
  const error = stop ? "Conversation cancelled." : !deadline || +deadline <= Date.now() ? "Comment window expired." : undefined;
  return { deadline, subject, error };
}

export async function deferReply(tx: FlowTransaction, post: Post, preparing: SQL, now: Date) {
  const [account] = await tx.select({ pacing: accounts.pacing }).from(accounts)
    .where(eq(accounts.id, post.accountId!)).for("no key update");
  const pacing = account.pacing;
  const accountId = post.accountId!;
  const event = (id: string) => and(eq(flowEvents.accountId, accountId), eq(flowEvents.eventId, id));
  let subject: string | undefined;
  let deadline: Date | null = null;
  if (!post.runId && post.commentId) {
    const direct = await directEligibility(tx, accountId, post.commentId);
    if (direct.error) {
      await tx.update(posts).set({ status: "cancelled", error: direct.error }).where(preparing);
      return true;
    }
    deadline = direct.deadline ?? null;
    subject = direct.subject;
  } else if (post.runId && pacing?.cooldownSeconds) {
    const [run] = await tx.select({ participant: flowRuns.participantId }).from(flowRuns)
      .where(and(eq(flowRuns.accountId, accountId), eq(flowRuns.id, post.runId)));
    if (run) subject = suppressionId(accountId, run.participant);
  }
  if (!pacing) return false;
  let until = +now;
  let reason = "";
  async function check(limit: number, window: number, label: string, condition?: SQL) {
    if (!limit || !window) return;
    const [previous] = await tx.select({ at: posts.replyStartedAt }).from(posts)
      .where(and(eq(posts.accountId, post.accountId!), gt(posts.replyStartedAt, new Date(+now - window)), condition))
      .orderBy(desc(posts.replyStartedAt)).offset(limit - 1).limit(1);
    if (previous?.at && +previous.at + window > until) {
      until = +previous.at + window;
      reason = label;
    }
  }
  await check(pacing.hourlyLimit, hour, reasons.hourly);
  if (post.kind === "reply") await check(pacing.publicHourlyLimit, hour, reasons.public, eq(posts.kind, "reply"));
  await check(1, pacing.delaySeconds * 1000, reasons.delay);
  if (subject && pacing.cooldownSeconds) {
    const eventId = "cooldown:" + subject;
    const [last] = await tx.select({ at: flowEvents.createdAt }).from(flowEvents).where(event(eventId));
    if (last && +last.at + pacing.cooldownSeconds * 1000 > until) {
      until = +last.at + pacing.cooldownSeconds * 1000;
      reason = reasons.cooldown;
    }
    if (!reason) return async () => {
      const stamp = { createdAt: now, expiresAt: new Date(+now + 24 * hour) };
      await tx.insert(flowEvents).values({ accountId, eventId, kind: "cooldown", ...stamp })
        .onConflictDoUpdate({ target: [flowEvents.accountId, flowEvents.eventId], set: stamp });
    };
  }
  if (!reason) return false;
  const retryAt = new Date(until);
  if (deadline && deadline <= retryAt)
    await tx.update(posts).set({ status: "cancelled", error: "Comment window expires before delivery." }).where(preparing);
  else if (!post.runId || await eligibleRun(tx, post, preparing, retryAt))
    await tx.update(posts).set({ status: "scheduled", retryAt, error: reason }).where(preparing);
  return true;
}

export async function purgePacing() {
  const expired = and(inArray(flowEvents.kind, ["legacy", "cooldown"]), lte(flowEvents.expiresAt, new Date()));
  await db.delete(flowEvents).where(and(expired, sql`(${flowEvents.kind} = 'cooldown' or not exists (
    select 1 from ${posts} where ${posts.accountId} = ${flowEvents.accountId}
      and 'legacy:' || ${posts.commentId} = ${flowEvents.eventId}
      and ${posts.status} in ('scheduled', 'preparing', 'sending')
  ))`));
}
