import { and, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { followCheckLimit, type Flow } from "./flow";
import { optedOut, type FlowTransaction, type Run } from "./flow-inbound";
import { flowEvents, posts } from "./schema";

// Colons are invalid in user node IDs. Both paths share the unique (run, node, kind) claim.
export const reminderNode = ":reminder";

async function consent(tx: FlowTransaction, run: Run) {
  const [response] = await tx.select({ id: flowEvents.eventId }).from(flowEvents).where(and(
    eq(flowEvents.accountId, run.accountId), eq(flowEvents.runId, run.id),
    eq(flowEvents.kind, "response"), gt(flowEvents.expiresAt, new Date()),
  )).limit(1);
  return response && !await optedOut(tx, run.accountId, run.participantId);
}

type Path = keyof NonNullable<Flow["reminders"]>;

export async function eligibleReminder(tx: FlowTransaction, run: Run, flow: Flow, path: Path) {
  if (path === "unclickedLink") {
    if (!run.state.linkSentAt || !["waiting", "completed"].includes(run.status)) return false;
    const [click] = await tx.select({ id: flowEvents.eventId }).from(flowEvents).where(and(
      eq(flowEvents.accountId, run.accountId), eq(flowEvents.runId, run.id), eq(flowEvents.kind, "click"),
    )).limit(1);
    return !click && await consent(tx, run);
  }
  return run.status === "waiting" && flow.nodes.some(n => n.id === run.nodeId && n.type === "follow" && n.strict)
    && (run.state.follow === "no" || run.state.follow === "unknown")
    && Number(run.state.checks) < followCheckLimit && await consent(tx, run);
}

export async function scheduleReminder(tx: FlowTransaction, run: Run, flow: Flow, path: Path) {
  const reminder = flow.reminders?.[path];
  if (!reminder || !await eligibleReminder(tx, run, flow, path)) return;
  const from = path === "unclickedLink" ? Number(run.state.linkSentAt) : Date.now();
  const scheduledAt = new Date(from + reminder.delayMinutes * 60_000);
  if (scheduledAt >= run.expiresAt) return;
  const requestId = path + ":" + run.id;
  const pending = { requestId, scheduledAt, status: "scheduled" as const, body: reminder.text };
  await tx.insert(posts).values({
    runId: run.id, accountId: run.accountId, nodeId: reminderNode, channel: "instagram",
    sourceMediaId: run.mediaId, kind: "private", ...pending,
  }).onConflictDoUpdate({
    target: [posts.runId, posts.nodeId, posts.kind],
    // Invalidate a previous worker's preparation, never a dispatched request.
    set: { ...pending, retryAt: null, error: null, revision: sql`${posts.revision} + 1`, updatedAt: new Date() },
    setWhere: or(
      and(ne(posts.requestId, requestId), inArray(posts.status, ["scheduled", "preparing"])),
      and(eq(posts.status, "cancelled"), isNull(posts.requestId)),
    ),
  });
}
