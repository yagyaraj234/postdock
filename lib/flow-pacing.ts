import { reminderNode } from "./flow-reminders";
import { and, desc, eq, gt, inArray, lte, sql, type SQL } from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";
import type { Pacing } from "./flow-store";
import { api, json } from "./providers";
import { activeAccount, activeCredential, instagramSimulation, withAccountLock } from "./accounts";
import { db } from "./db";
import { eligibleRun } from "./flow-delivery";
import { optedOut, suppressionId, type FlowTransaction } from "./flow-inbound";
import { wake } from "./queue";
import { accounts, flowEvents, flowRuns, posts, type Post } from "./schema";
import { InputError } from "./security";

function readSupported(profile: Pick<typeof accounts.$inferSelect, "instagramEvidence" | "refreshFailedAt">) {
  return !!(instagramSimulation() && !profile.refreshFailedAt &&
    profile.instagramEvidence?.simulated && profile.instagramEvidence.messages);
}

const defaults = { revision: 1, hourlyLimit: 0, publicHourlyLimit: 0, delaySeconds: 0, cooldownSeconds: 0, markRead: false };
const hour = 3600000;
const reasons = {
  public: "Waiting for public reply capacity.",
  cooldown: "Waiting for participant cooldown.",
  delay: "Waiting between replies.",
  hourly: "Waiting for hourly reply capacity.",
};

export async function managePacing(accountId: string, revision?: number, settings?: Pacing) {
  const result = await db.transaction(async tx => {
    const [account] = await tx.select({ pacing: accounts.pacing, instagramEvidence: accounts.instagramEvidence, refreshFailedAt: accounts.refreshFailedAt }).from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.channel, "instagram"), activeCredential())).for("no key update");
    if (!account) throw new InputError("Choose a connected Instagram profile.");
    let pacing = account.pacing ?? defaults;
    const replies = and(eq(posts.accountId, accountId), inArray(posts.kind, ["reply", "private"]));
    if (settings) {
      if (revision !== pacing.revision) throw new InputError("Stale pacing revision. Reload and review.");
      if (settings.markRead && !readSupported(account)) throw new InputError("Mark read is unavailable on this profile.");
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
    const failed = eq(posts.status, "failed");
    const uncertain = sql`${posts.error} ~* 'uncertain|interrupted'`;
    const rejected = sql`${posts.error} ~* 'provider returned|recipient rejected|temporary provider'`;
    const [queue] = await tx.select({
      queued: total(inArray(posts.status, ["scheduled", "preparing", "sending"])),
      due: total(sql`${scheduled} and ${due} <= now()`),
      nextDue: sql`min(${due}) filter (where ${scheduled})`.mapWith(posts.scheduledAt),
      expired: total(sql`${posts.status} = 'cancelled' and ${posts.error} ilike '%expir%'`),
      failed: total(failed),
      reasons: {
        uncertain: total(and(failed, uncertain)!),
        rejected: total(and(failed, rejected)!),
        preparation: total(sql`${failed} and not (${uncertain} or ${rejected})`),
        retry: total(sql`${scheduled} and ${posts.retryAt} is not null and ${posts.error} not in ${Object.values(reasons)}`),
        public: held(reasons.public), hourly: held(reasons.hourly), delay: held(reasons.delay), cooldown: held(reasons.cooldown),
      },
    }).from(posts).where(replies);
    return { pacing, queue, readSupported: readSupported(account) };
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
  async function check(limit: number, window: number, label: string, publicOnly = false) {
    if (!limit || !window) return;
    const since = new Date(+now - window);
    const starts = tx.select({ at: posts.replyStartedAt }).from(posts).where(and(
      eq(posts.accountId, accountId), gt(posts.replyStartedAt, since), publicOnly ? eq(posts.kind, "reply") : undefined,
    ));
    const retries = tx.select({ at: flowEvents.createdAt }).from(flowEvents).where(and(
      eq(flowEvents.accountId, accountId), eq(flowEvents.kind, "previous_start"), gt(flowEvents.createdAt, since),
      publicOnly ? sql`${flowEvents.data}->>'public' = 'true'` : undefined,
    ));
    const [previous] = await unionAll(starts, retries).orderBy(desc(posts.replyStartedAt)).offset(limit - 1).limit(1);
    if (previous?.at && +previous.at + window > until) {
      until = +previous.at + window;
      reason = label;
    }
  }
  await check(pacing.hourlyLimit, hour, reasons.hourly);
  if (post.kind === "reply") await check(pacing.publicHourlyLimit, hour, reasons.public, true);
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

// A retry replaces the post's latest dispatch time. Retain the previous start through its rolling hour.
export async function retainPreviousStart(tx: FlowTransaction, post: Post) {
  if (!post.replyStartedAt || +post.replyStartedAt + hour <= Date.now()) return;
  await tx.insert(flowEvents).values({
    accountId: post.accountId!, eventId: "attempt:" + post.id + ":" + post.revision,
    kind: "previous_start", data: { public: post.kind === "reply" },
    createdAt: post.replyStartedAt, expiresAt: new Date(+post.replyStartedAt + hour),
  });
}

export async function purgePacing() {
  const discardable = and(inArray(flowEvents.kind, ["legacy", "cooldown", "previous_start"]),
    sql`(${flowEvents.kind} <> 'legacy' or not exists (
      select 1 from ${posts} where ${posts.accountId} = ${flowEvents.accountId}
        and 'legacy:' || ${posts.commentId} = ${flowEvents.eventId}
        and ${posts.status} in ('scheduled', 'preparing', 'sending')
    ))`);
  const [next] = await db.select({ at: flowEvents.expiresAt }).from(flowEvents)
    .where(discardable).orderBy(flowEvents.expiresAt).limit(1);
  if (!next?.at) return;
  if (+next.at > Date.now()) return +next.at - Date.now();
  await db.delete(flowEvents).where(and(discardable, lte(flowEvents.expiresAt, new Date())));
  return 0;
}

// A read receipt is best effort and tied to one consumed inbound message. Never retry a read or the reply.
export async function markHandled(post: Post) {
  if (!instagramSimulation() || !post.runId || post.kind !== "private" || post.commentId || post.nodeId === reminderNode) return;
  const accountId = post.accountId!;
  const runId = post.runId;
  const started = await withAccountLock(accountId, async () => {
    const [response] = await db.select({
      pacing: accounts.pacing, instagramEvidence: accounts.instagramEvidence, refreshFailedAt: accounts.refreshFailedAt,
      participant: flowRuns.participantId, eventId: flowEvents.eventId, data: flowEvents.data,
    }).from(flowEvents).innerJoin(flowRuns, eq(flowRuns.id, flowEvents.runId))
      .innerJoin(accounts, eq(accounts.id, flowEvents.accountId))
      .innerJoin(posts, and(eq(posts.runId, flowRuns.id), eq(posts.id, post.id), eq(posts.status, "published")))
      .where(and(eq(flowEvents.accountId, accountId), eq(flowEvents.runId, runId),
        inArray(flowEvents.kind, ["response", "dm", "dm_catchall", "share", "ad_referral", "story_reply", "story_mention", "story_reaction"]),
        gt(flowEvents.expiresAt, new Date()), activeCredential(),
        lte(flowEvents.createdAt, posts.replyStartedAt)))
      .orderBy(desc(flowEvents.createdAt)).limit(1);
    if (!response?.pacing?.markRead || !readSupported(response) || response.data?.readClaimed) return;
    const { participant, eventId } = response;
    const { graph, token, externalId } = await activeAccount(accountId, "instagram");
    const claimed = await db.transaction(async tx => {
      if (await optedOut(tx, accountId, participant)) return false;
      const rows = await tx.update(flowEvents).set({ data: { ...response.data, readClaimed: true } })
        .where(and(eq(flowEvents.accountId, accountId), eq(flowEvents.eventId, eventId),
          sql`${flowEvents.data}->>'readClaimed' is null`)).returning({ id: flowEvents.eventId });
      return rows.length > 0;
    });
    if (claimed) return { pending: api(graph + "/" + externalId + "/messages", token, json({
      sender_action: "mark_seen", recipient: { id: participant }, message_id: eventId.slice(3),
    })) };
  });
  await started?.pending;
}
