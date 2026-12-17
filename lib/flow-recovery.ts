import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { activeCredential, instagramSimulation } from "./accounts";
import { db } from "./db";
import { activeCandidates } from "./flow-candidates";
import { requireFlowCapabilities } from "./flow-store";
import { matchRule, previewOpener } from "./flow";
import { optedOut, suppressionId, type FlowTransaction } from "./flow-inbound";
import { wake } from "./queue";
import { commentWinner, publicCapReached, startComment, type Comment } from "./flow-public";
import { accounts, flowEvents, flowRuns, flows, posts } from "./schema";
import { InputError, open, seal } from "./security";

const day = 86400000;
const limit = 250;
const comments = eq(flowEvents.kind, "comment");

// Only signed, newly claimed comments. Never extend eligibility on webhook replay.
export async function retainComments(tx: FlowTransaction, accountId: string, profileId: string, fresh: Comment[], at?: Date) {
  if (!instagramSimulation()) return false;
  const now = Date.now();
  const rows = fresh.filter(c => c.id.length <= 64 && c.media.id.length <= 64).slice(-limit).map(c => {
    const eventId = "comment:" + c.id;
    const reason = c.from.id === profileId ? "self"
      : !at || !Number.isFinite(+at) || +at > now ? "unknown_age"
      : +at + 7 * day <= now ? "expired"
      : c.text.length > 2200 || c.from.id.length > 64 || (c.parent_id?.length ?? 0) > 64 ? "oversize" : null;
    const data = reason ? { reason } : { evidence: seal(JSON.stringify(c), accountId + eventId) };
    return { accountId, kind: "comment", eventId, data: { ...data, mediaId: c.media.id },
      expiresAt: new Date(reason ? now + day : +at! + 7 * day) };
  });
  if (!rows.length) return false;
  await tx.insert(flowEvents).values(rows);
  const older = tx.select({ id: flowEvents.eventId }).from(flowEvents)
    .where(and(comments, eq(flowEvents.accountId, accountId)))
    .orderBy(desc(flowEvents.createdAt), desc(flowEvents.eventId)).offset(limit);
  await tx.delete(flowEvents).where(and(eq(flowEvents.accountId, accountId), inArray(flowEvents.eventId, older)));
  return true;
}

export async function purgeExpiredComments() {
  const [next] = await db.select({ at: flowEvents.expiresAt }).from(flowEvents)
    .where(comments).orderBy(flowEvents.expiresAt).limit(1);
  if (next?.at && +next.at <= Date.now())
    await db.delete(flowEvents).where(and(comments, lte(flowEvents.expiresAt, new Date())));
  return next?.at;
}

function readComment(evidence: string, accountId: string, eventId: string): Comment {
  return JSON.parse(open(evidence, accountId + eventId));
}

// Reuse short-lived signed evidence. Never copy contact names to planner rows or run state.
export async function commentName(tx: FlowTransaction, run: typeof flowRuns.$inferSelect) {
  const id = run.sourceEventId.replace(/^rerun:/, "");
  if (!/^\d+$/.test(id)) return;
  const eventId = "comment:" + id;
  const [event] = await tx.select({ data: flowEvents.data }).from(flowEvents).where(and(
    comments, eq(flowEvents.accountId, run.accountId), eq(flowEvents.eventId, eventId), gt(flowEvents.expiresAt, new Date()),
  ));
  if (typeof event?.data?.evidence !== "string") return;
  const author = readComment(event.data.evidence, run.accountId, eventId).from;
  if (author.id === run.participantId) return author.username;
}

// Direct deliveries have no run. Without signed author evidence we cannot rule out a duplicate.
async function priorReplies(tx: FlowTransaction, accountId: string, mediaId: string, exceptRun?: string) {
  const legacy = alias(flowEvents, "legacy");
  const prior = await tx.select({
    subject: sql<string | null>`${legacy.data}->>'subject'`,
    status: posts.status, participant: flowRuns.participantId, eventId: flowEvents.eventId,
    evidence: sql<string | null>`case when ${posts.runId} is null then ${flowEvents.data}->>'evidence' end`,
  }).from(posts).leftJoin(flowRuns, eq(flowRuns.id, posts.runId))
    .leftJoin(legacy, and(isNull(posts.runId), eq(legacy.accountId, accountId), eq(legacy.kind, "legacy"),
      gt(legacy.expiresAt, new Date()), sql`${legacy.data}->>'mediaId' = ${mediaId}`,
      sql`${legacy.eventId} = 'legacy:' || ${posts.commentId}`))
    .leftJoin(flowEvents, and(eq(flowEvents.accountId, accountId), gt(flowEvents.expiresAt, new Date()),
      sql`${flowEvents.eventId} = 'comment:' || ${posts.commentId}`))
    .where(and(eq(posts.accountId, accountId), eq(posts.sourceMediaId, mediaId),
      or(isNotNull(posts.commentId), isNotNull(posts.runId)),
      exceptRun ? or(isNull(posts.runId), ne(posts.runId, exceptRun)) : undefined));
  const status = new Map<string, string>();
  for (const row of prior) {
    const participant = row.participant ?? (row.evidence && row.eventId && readComment(row.evidence, accountId, row.eventId).from.id);
    const subject = participant ? suppressionId(accountId, participant) : row.subject;
    if (!subject || !/^stop:[a-f0-9]{64}$/.test(subject)) status.set("unknown", "uncertain");
    else if (status.get(subject) !== "served") status.set(subject, row.status === "published" ? "served" : "uncertain");
  }
  return (participant: string) => status.get(suppressionId(accountId, participant)) ?? status.get("unknown");
}

export async function supersededRerun(tx: FlowTransaction, run: typeof flowRuns.$inferSelect, preparing: SQL) {
  const prior = await priorReplies(tx, run.accountId, run.mediaId!, run.id);
  if (!prior(run.participantId)) return false;
  const updatedAt = new Date();
  await tx.update(posts).set({ status: "cancelled", updatedAt, error: "A previous delivery to this participant cannot be ruled out." })
    .where(preparing);
  await tx.update(flowRuns).set({ status: "canceled", updatedAt }).where(eq(flowRuns.id, run.id));
  return true;
}

export async function recoverComments(accountId: string, id: string, revision: number, mediaId: string, confirmation?: string) {
  if (!instagramSimulation()) throw new InputError("Comment recovery is available only in simulation.");
  const result = await db.transaction(async tx => {
    const [profile] = await tx.select({ externalId: accounts.externalId }).from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.channel, "instagram"), activeCredential())).for("no key update");
    const [flow] = await tx.select({ versionId: flows.activeVersionId }).from(flows)
      .where(and(eq(flows.accountId, accountId), eq(flows.id, id), eq(flows.enabled, true), eq(flows.revision, revision))).for("share");
    if (!profile || !flow) throw new InputError("Review the current active flow.");
    const matches = await activeCandidates(accountId, tx);
    const target = matches.find(m => m.id === id && "versionId" in m && m.versionId === flow.versionId &&
      (m.flow.scope.type === "profile" || m.flow.scope.type === "media" && m.flow.scope.mediaId === mediaId));
    if (!target) throw new InputError("Review one published post target.");
    await requireFlowCapabilities(target.flow, tx);
    const identity = ["misses", accountId, mediaId, id, revision, flow.versionId].join(":");
    let reviewed: Set<string> | undefined;
    if (confirmation) {
      try {
        const token = JSON.parse(open(confirmation, identity));
        if (token.until > Date.now()) reviewed = new Set(token.eligible);
      } catch { /* Invalid or stale review. */ }
      if (!reviewed) throw new InputError("Preview missed comments again before confirming.");
    }
    const events = await tx.select().from(flowEvents).where(and(comments, eq(flowEvents.accountId, accountId),
      gt(flowEvents.expiresAt, new Date()), sql`${flowEvents.data}->>'mediaId' = ${mediaId}`))
      .orderBy(desc(flowEvents.createdAt), desc(flowEvents.eventId));
    const eligible: string[] = [];
    const suggestions = new Set<string>();
    const queued: string[] = [];
    const excluded: Record<string, number> = {};
    const prior = await priorReplies(tx, accountId, mediaId);
    const publicOnly = !previewOpener(target.flow).dm;
    const seen = new Set<string>();
    for (const { eventId, data, expiresAt } of events) {
      if (reviewed && !reviewed.has(eventId.slice("comment:".length))) continue;
      let reason = data?.reason;
      if (typeof data?.evidence === "string") {
        const c = readComment(data.evidence, accountId, eventId);
        const previous = prior(c.from.id);
        if (previous) reason = previous;
        else if (c.parent_id && !target.flow.includeThreads) reason = "thread";
        else if (await optedOut(tx, accountId, c.from.id)) reason = "opted_out";
        else if (commentWinner(c, matches) !== target) {
          reason = "no_match";
          // Suggest only common request words. Never surface free-form comment text.
          if (!reviewed && target.flow.trigger.type === "keywords" && !matchRule([target], mediaId, c.text)) {
            for (const word of c.text.toLowerCase().split(/\s+/))
              if (["jobs", "link", "apply", "details", "interested", "info"].includes(word)) suggestions.add(word);
          }
        } else if (publicOnly && await publicCapReached(tx, accountId, mediaId, target.flow.publicCap, reviewed ? 0 : eligible.length))
          reason = "public_cap";
        else if (seen.has(c.from.id)) reason = "duplicate";
        else if (!expiresAt || +expiresAt <= Date.now()) reason = "expired";
        else {
          seen.add(c.from.id);
          eligible.push(c.id);
          if (reviewed && await startComment(tx, accountId, profile.externalId, c, matches, expiresAt, true))
            queued.push(c.id);
        }
      }
      if (typeof reason === "string") excluded[reason] = (excluded[reason] ?? 0) + 1;
    }
    return { eligible, excluded, queued, suggestedKeywords: [...suggestions], confirmation: reviewed || !eligible.length ? undefined :
      seal(JSON.stringify({ eligible, until: Date.now() + 10 * 60000 }), identity) };
  });
  if (result.queued.length) wake();
  return result;
}
