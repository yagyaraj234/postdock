import { randomInt } from "node:crypto";
import { and, count, eq, inArray, isNotNull, or } from "drizzle-orm";
import { matchRule, previewOpener } from "./flow";
import type { activeCandidates } from "./flow-candidates";
import { optedOut, type FlowTransaction } from "./flow-inbound";
import { requireFlowCapabilities } from "./flow-store";
import { flowRuns, posts } from "./schema";
import { InputError } from "./security";

type Comment = { id: string; text: string; media: { id: string }; from: { id: string }; parent_id?: string | null };

// The caller holds the account row lock from eligibility checks through enqueue.
export async function startComment(
  tx: FlowTransaction, accountId: string, profileId: string, c: Comment,
  matches: Awaited<ReturnType<typeof activeCandidates>>, expiresAt: Date,
) {
  if (c.from.id === profileId) return false;
  const winner = matchRule(c.parent_id ? matches.filter(m => m.flow.includeThreads) : matches, c.media.id, c.text);
  if (!winner || await optedOut(tx, accountId, c.from.id)) return false;
  if ("versionId" in winner) {
    if (winner.flow.oncePerPost) {
      const [previous] = await tx.select({ id: flowRuns.id }).from(flowRuns).where(and(
        eq(flowRuns.accountId, accountId), eq(flowRuns.mediaId, c.media.id), eq(flowRuns.participantId, c.from.id),
      )).limit(1);
      if (previous) return false;
    }
    try {
      await requireFlowCapabilities(winner.flow, tx);
    } catch (error) {
      if (error instanceof InputError) return false;
      throw error;
    }
  }
  const { dm, publicReplies } = previewOpener(winner.flow);
  let reply = publicReplies.length ? publicReplies[randomInt(publicReplies.length)] : null;
  if (reply && winner.flow.publicCap) {
    // A pending DM reserves a place until its receipt atomically queues the public reply.
    const [{ used }] = await tx.select({ used: count() }).from(posts).where(and(
      eq(posts.accountId, accountId), eq(posts.sourceMediaId, c.media.id),
      or(eq(posts.kind, "reply"), and(isNotNull(posts.publicReplyAfterDm),
        inArray(posts.status, ["scheduled", "preparing", "sending"]))),
    ));
    if (used >= winner.flow.publicCap) reply = null;
  }
  const kind = dm ? "private" : "reply";
  const body = dm ?? reply;
  if (!body) return false;
  const [run] = "rule" in winner ? [] : await tx.insert(flowRuns).values({
    accountId, versionId: winner.versionId, sourceEventId: c.id,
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
  return true;
}
