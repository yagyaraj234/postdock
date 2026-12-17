import { recordConversion } from "./flow-ads";
import { conditionExit, splitExit } from "./flow-branches";
import { acceptAnswer, eraseAnswers, knownAnswer } from "./flow-audience";
import { followCheckLimit, questionPrompt, nextNode, renderMessage, type Flow, type FlowNode } from "./flow";
import { createHash } from "node:crypto";
import { and, eq, gt, gte, inArray, sql } from "drizzle-orm";
import type { db } from "./db";
import { flowEvents, flowRuns, flowVersions, posts } from "./schema";

export const responseWindow = 24 * 60 * 60 * 1000;
export type FlowTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function suppressionId(accountId: string, participantId: string) {
  return "stop:" + createHash("sha256").update(accountId + ":" + participantId).digest("hex");
}

export async function optedOut(tx: FlowTransaction, accountId: string, participantId: string) {
  const [stop] = await tx.select({ id: flowEvents.eventId }).from(flowEvents).where(and(
    eq(flowEvents.accountId, accountId), eq(flowEvents.eventId, suppressionId(accountId, participantId)),
  ));
  return !!stop;
}

export async function stopParticipant(tx: FlowTransaction, accountId: string, participantId: string) {
  await tx.insert(flowEvents).values({
    accountId, eventId: suppressionId(accountId, participantId), kind: "opt_out",
  }).onConflictDoNothing();
  await tx.update(flowRuns).set({ status: "canceled", updatedAt: new Date() }).where(and(
    eq(flowRuns.accountId, accountId), eq(flowRuns.participantId, participantId),
    inArray(flowRuns.status, ["queued", "waiting"]),
  ));
  await eraseAnswers(tx, { accountId, participantId });
}

export async function consumeResponse(tx: FlowTransaction, run: typeof flowRuns.$inferSelect, flow: Flow) {
  if (typeof run.state.sentAt !== "number" || +run.expiresAt <= Date.now()) return false;
  // A response during a rate-limited attempt cannot qualify the subsequent retry.
  const [response] = await tx.select({ id: flowEvents.eventId, expiresAt: flowEvents.expiresAt,
    adConsent: sql<boolean>`${flowEvents.data}->>'adConsent' = 'true'`, body: posts.body, nodeId: posts.nodeId })
    .from(flowEvents).innerJoin(posts, and(
      eq(posts.runId, flowEvents.runId), eq(posts.status, "published"),
      sql`${posts.id}::text = ${flowEvents.data}->>'postId'`,
      sql`(${flowEvents.data}->>'quoted' is null or ${posts.remoteId} = ${flowEvents.data}->>'quoted')`,
    )).where(and(
      eq(posts.id, String(run.state.sentPost)),
      eq(flowEvents.runId, run.id), eq(flowEvents.nodeId, run.nodeId), eq(flowEvents.kind, "pending"),
      gt(flowEvents.expiresAt, new Date()), gte(flowEvents.expiresAt, new Date(run.state.sentAt + responseWindow)),
    )).orderBy(flowEvents.createdAt).limit(1);
  if (!response?.expiresAt) return false;
  await tx.update(flowEvents).set({ kind: "response", data: null })
    .where(and(eq(flowEvents.accountId, run.accountId), eq(flowEvents.eventId, response.id)));
  if (response.adConsent && response.nodeId === flow.entry)
    await recordConversion(tx, run, flow, response.body);
  const current = flow.nodes.find(n => n.id === run.nodeId);
  if (current?.type === "question") {
    const result = await acceptAnswer(tx, run, current, response.id);
    const retry = result === "retry" && run.state.retryFor !== current.id;
    if (retry) run.state.retryFor = current.id;
    const next = retry ? current : nextNode(flow, current.id, result === "answered" ? "answered" : "skip");
    return (await moveTo(tx, { ...run, expiresAt: response.expiresAt }, next)).status === "queued";
  }
  const check = current?.type === "follow" ? current : undefined;
  if (check && Number(run.state.checks) >= followCheckLimit) return false;
  const next = check ?? nextNode(flow, run.nodeId, "reply");
  if (!next) return false;
  const moved = await moveTo(tx, check ? run : { ...run, expiresAt: response.expiresAt }, next);
  return moved.status === "queued";
}

export type Run = typeof flowRuns.$inferSelect;

export async function moveTo(tx: FlowTransaction, run: Run, next?: FlowNode, recheck = false): Promise<Run> {
  if (next?.type === "condition" || next?.type === "split") {
    const exit = next.type === "split" ? splitExit(next, run.accountId, run.participantId)
      : conditionExit(next, await knownAnswer(tx, run.accountId, run.participantId, next.field, next.purpose));
    const [version] = await tx.select().from(flowVersions).where(eq(flowVersions.id, run.versionId));
    return moveTo(tx, run, nextNode(version.flow, next.id, exit));
  }
  if (next?.type === "question" && !recheck) {
    const retry = run.state.retryFor === next.id;
    const known = !retry && await knownAnswer(tx, run.accountId, run.participantId, next.field, next.purpose);
    if (known && (!next.choices || next.choices.includes(known))) {
      const [version] = await tx.select().from(flowVersions).where(eq(flowVersions.id, run.versionId));
      return moveTo(tx, run, nextNode(version.flow, next.id, "answered"));
    }
    run.state.promptFor = next.id;
    next = { id: retry ? "retry:" + next.id : next.id, type: "message", text: questionPrompt(next, retry) };
  }
  const status = +run.expiresAt <= Date.now() ? "expired" : recheck || next?.type === "wait" ? "waiting"
    : !next || next.type === "end" ? "completed" : "queued";
  if (next?.type === "delay") run.state.wakeAt = Math.min(+run.expiresAt, Date.now() + next.minutes * 60_000);
  const pendingFollow = next?.type === "follow" && status === "queued";
  if (pendingFollow && run.nodeId !== next?.id)
    run.state = { ...run.state, checks: 0, prompted: false };
  const [updated] = await tx.update(flowRuns).set({
    status, nodeId: next?.id ?? run.nodeId, expiresAt: run.expiresAt,
    state: { ...run.state, pendingFollow }, updatedAt: new Date(),
  }).where(eq(flowRuns.id, run.id)).returning();
  if (status === "queued" && next?.type === "message") await tx.insert(posts).values({
    runId: run.id, accountId: run.accountId, nodeId: next.id, channel: "instagram",
    sourceMediaId: run.mediaId, body: renderMessage(next), kind: "private",
    status: "scheduled", scheduledAt: new Date(),
  });
  return updated;
}
