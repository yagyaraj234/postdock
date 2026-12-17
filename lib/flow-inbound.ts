import { nextNode, renderMessage, type Flow } from "./flow";
import { createHash } from "node:crypto";
import { and, eq, gt, gte, inArray, sql } from "drizzle-orm";
import type { db } from "./db";
import { flowEvents, flowRuns, posts } from "./schema";

export const responseWindow = 24 * 60 * 60 * 1000;
export type FlowTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function suppressionId(accountId: string, participantId: string) {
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
}

export async function consumeResponse(tx: FlowTransaction, run: typeof flowRuns.$inferSelect, flow: Flow) {
  if (typeof run.state.sentAt !== "number" || +run.expiresAt <= Date.now()) return false;
  // A response during a rate-limited attempt cannot qualify the subsequent retry.
  const [response] = await tx.select({ id: flowEvents.eventId, expiresAt: flowEvents.expiresAt })
    .from(flowEvents).innerJoin(posts, and(
      eq(posts.runId, flowEvents.runId), eq(posts.status, "published"),
      sql`${posts.id}::text = ${flowEvents.data}->>'postId'`,
      sql`(${flowEvents.data}->>'quoted' is null or ${posts.remoteId} = ${flowEvents.data}->>'quoted')`,
    )).where(and(
      eq(flowEvents.runId, run.id), eq(flowEvents.nodeId, run.nodeId), eq(flowEvents.kind, "pending"),
      gt(flowEvents.expiresAt, new Date()), gte(flowEvents.expiresAt, new Date(run.state.sentAt + responseWindow)),
    )).orderBy(flowEvents.createdAt).limit(1);
  if (!response?.expiresAt) return false;
  await tx.update(flowEvents).set({ kind: "response", data: null })
    .where(and(eq(flowEvents.accountId, run.accountId), eq(flowEvents.eventId, response.id)));
  const next = nextNode(flow, run.nodeId, "reply");
  if (!next) return false;
  await tx.update(flowRuns).set({
    status: next.type === "end" ? "completed" : "queued", nodeId: next.id,
    updatedAt: new Date(), expiresAt: response.expiresAt,
  }).where(eq(flowRuns.id, run.id));
  if (next.type !== "message") return false;
  await tx.insert(posts).values({
    runId: run.id, accountId: run.accountId, nodeId: next.id, channel: "instagram",
    sourceMediaId: run.mediaId, body: renderMessage(next), kind: "private",
    status: "scheduled", scheduledAt: new Date(),
  });
  return true;
}
