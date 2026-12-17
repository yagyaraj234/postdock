import { matchAd } from "./flow-ads";
import { randomInt } from "node:crypto";
import { and, count, eq, gt, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { matchRule, nextNode, previewOpener } from "./flow";
import type { activeCandidates } from "./flow-candidates";
import { optedOut, suppressionId, type FlowTransaction } from "./flow-inbound";
import { requireFlowCapabilities } from "./flow-store";
import { accounts, flowEvents, flowRuns, flowVersions, posts, type Post } from "./schema";
import { InputError } from "./security";

export type Comment = { adId?: string | null; id: string; text: string; media: { id: string }; from: { id: string; username?: string }; parent_id?: string | null };

export function commentWinner(c: Comment, matches: Awaited<ReturnType<typeof activeCandidates>>) {
  const eligible = c.parent_id ? matches.filter(m => m.flow.includeThreads) : matches;
  if (c.adId !== undefined) return c.adId ? matchAd(eligible, "comment", c.adId, c.text) : undefined;
  return matchRule(eligible, c.media.id, c.text);
}

// The caller holds the account row lock from eligibility checks through enqueue.
export async function startComment(
  tx: FlowTransaction, accountId: string, profileId: string, c: Comment,
  matches: Awaited<ReturnType<typeof activeCandidates>>, expiresAt: Date, rerun = false,
) {
  if (c.from.id === profileId) return false;
  const winner = commentWinner(c, matches);
  if (!winner) return false;
  const recordSkip = async (reason: string) => {
    if ("versionId" in winner) await tx.insert(flowEvents).values({
      accountId, eventId: "skip:" + c.id, kind: "skip",
      data: { versionId: winner.versionId, mediaId: c.media.id, reason },
    }).onConflictDoNothing();
    return false;
  };
  if (await optedOut(tx, accountId, c.from.id)) return recordSkip("Opted out");
  if ("versionId" in winner) {
    if (winner.flow.oncePerPost) {
      const [previous] = await tx.select({ id: flowRuns.id }).from(flowRuns).where(and(
        eq(flowRuns.accountId, accountId), eq(flowRuns.mediaId, c.media.id), eq(flowRuns.participantId, c.from.id),
      )).limit(1);
      if (previous) return recordSkip("Repeat on post");
    }
    try {
      await requireFlowCapabilities(winner.flow, tx);
    } catch (error) {
      if (error instanceof InputError) return recordSkip("Capability unavailable");
      throw error;
    }
  }
  const { dm, publicReplies } = previewOpener(winner.flow);
  let reply = publicReplies.length ? publicReplies[randomInt(publicReplies.length)] : null;
  if (reply && await publicCapReached(tx, accountId, c.media.id, winner.flow.publicCap)) reply = null;
  const kind = dm ? "private" : "reply";
  const body = dm ?? reply;
  if (!body) return recordSkip("Public reply limit");
  const [run] = "rule" in winner ? [] : await tx.insert(flowRuns).values({
    accountId, versionId: winner.versionId, sourceEventId: rerun ? "rerun:" + c.id : c.id,
    participantId: c.from.id, mediaId: c.media.id, nodeId: winner.flow.entry,
    status: "queued", expiresAt,
  }).returning({ id: flowRuns.id });
  await tx.insert(posts).values({
    body,
    kind,
    accountId,
    runId: run?.id,
    nodeId: run ? winner.flow.entry : null,
    channel: "instagram",
    commentId: c.id,
    ruleId: winner.id,
    sourceMediaId: c.media.id,
    status: "scheduled",
    scheduledAt: new Date(),
    requestId: [profileId, c.id, kind].join(":"),
    publicReplyAfterDm: dm ? reply : null,
  }).onConflictDoNothing();
  if (!run) await tx.insert(flowEvents).values({
    accountId, eventId: "legacy:" + c.id, kind: "legacy", expiresAt,
    data: { subject: suppressionId(accountId, c.from.id), mediaId: c.media.id },
  }).onConflictDoNothing();
  return true;
}

export async function publicCapReached(tx: FlowTransaction, accountId: string, mediaId: string, cap?: number, reserved = 0) {
  if (!cap) return false;
  // A pending DM reserves a place until its receipt atomically queues the public reply.
  const [{ used }] = await tx.select({ used: count() }).from(posts).where(and(
    eq(posts.accountId, accountId), eq(posts.sourceMediaId, mediaId),
    or(
      and(eq(posts.kind, "reply"), or(ne(posts.status, "cancelled"), isNotNull(posts.replyStartedAt),
        isNotNull(posts.remoteId), gt(posts.retryCount, 0))),
      and(isNotNull(posts.publicReplyAfterDm), inArray(posts.status, ["scheduled", "preparing", "sending"])),
    ),
  ));
  return used + reserved >= cap;
}

// Commit failure and the mutually exclusive fallback together, under the failed post's claim.
export async function queueRecovery(tx: FlowTransaction, post: Post) {
  if (!post.commentId || !post.requestId || !post.sourceMediaId) return false;
  await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, post.accountId!)).for("no key update");
  const [current] = await tx.select({ run: flowRuns, flow: flowVersions.flow }).from(flowRuns)
    .innerJoin(flowVersions, eq(flowVersions.id, flowRuns.versionId))
    .where(and(eq(flowRuns.id, post.runId!), eq(flowRuns.accountId, post.accountId!), eq(flowRuns.status, "queued")))
    .for("update", { of: flowRuns });
  if (!current) return false;
  const { run, flow } = current;
  const wait = nextNode(flow, flow.entry, "next");
  if (!flow.recovery || wait?.type !== "wait" || run.nodeId !== flow.entry || run.expiresAt <= new Date()) return false;
  if (await publicCapReached(tx, run.accountId, post.sourceMediaId, flow.publicCap)) return false;
  const [open] = await tx.select({ id: flowRuns.id }).from(flowRuns).where(and(
    eq(flowRuns.accountId, run.accountId), eq(flowRuns.participantId, run.participantId),
    eq(flowRuns.versionId, run.versionId), gt(flowRuns.expiresAt, new Date()),
    sql`${flowRuns.state}->>'recoveryPost' is not null`,
    or(and(eq(flowRuns.status, "queued"), eq(flowRuns.nodeId, flow.entry)),
      and(eq(flowRuns.status, "waiting"), eq(flowRuns.nodeId, wait.id))),
  )).limit(1);
  if (open) return false;
  const [reply] = await tx.insert(posts).values({
    accountId: run.accountId, channel: "instagram", kind: "reply", body: flow.recovery.text,
    runId: run.id, nodeId: flow.entry, commentId: post.commentId, ruleId: post.ruleId, sourceMediaId: run.mediaId,
    status: "scheduled", scheduledAt: new Date(), requestId: post.requestId.replace(/:private$/, ":reply"),
  }).onConflictDoNothing().returning({ id: posts.id });
  if (!reply) return false;
  await tx.update(flowRuns).set({
    updatedAt: new Date(),
    state: { ...run.state, recoveryPost: reply.id, sentPost: reply.id },
  }).where(eq(flowRuns.id, run.id));
  return true;
}
