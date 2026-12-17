import { and, eq, type SQL } from "drizzle-orm";
import { requireAccount } from "./accounts";
import { requireFlowCapabilities } from "./flow-store";
import { nextNode } from "./flow";
import { consumeResponse, type FlowTransaction } from "./flow-inbound";
import { flowRuns, flowVersions, posts, type Post } from "./schema";

async function queuedRun(tx: FlowTransaction, post: Post) {
  const [current] = await tx.select({ run: flowRuns, flow: flowVersions.flow })
    .from(flowRuns).innerJoin(flowVersions, eq(flowRuns.versionId, flowVersions.id))
    .where(and(eq(flowRuns.id, post.runId!), eq(flowRuns.accountId, post.accountId!),
      eq(flowRuns.status, "queued"), eq(flowRuns.nodeId, post.nodeId!)))
    .for("update", { of: flowRuns });
  return current;
}

export async function eligibleRun(tx: FlowTransaction, post: Post, claim: SQL, at: Date) {
  const current = await queuedRun(tx, post);
  if (current && current.run.expiresAt > at) return current;
  const updatedAt = new Date();
  if (current) await tx.update(flowRuns).set({ status: "expired", updatedAt }).where(eq(flowRuns.id, current.run.id));
  await tx.update(posts).set({
    status: "cancelled", updatedAt, retryAt: null,
    error: current ? "The conversation window expires before delivery." : "Conversation cancelled.",
  }).where(claim);
}

export async function flowRecipient(tx: FlowTransaction, post: Post, preparing: SQL, now: Date) {
  await requireAccount(post.accountId!, "instagram", tx);
  const current = await eligibleRun(tx, post, preparing, now);
  if (!current) return;
  const { run, flow } = current;
  await requireFlowCapabilities(flow, tx);
  await tx.update(flowRuns).set({ state: { ...run.state, sentAt: +now } }).where(eq(flowRuns.id, run.id));
  return { participantId: run.nodeId === flow.entry ? undefined : run.participantId };
}

export async function advanceAfterReceipt(tx: FlowTransaction, post: Post) {
  const current = await queuedRun(tx, post);
  if (!current) return false;
  const { run, flow } = current;
  const next = nextNode(flow, run.nodeId, "next");
  const [updated] = await tx.update(flowRuns).set({
    nodeId: next?.id ?? run.nodeId,
    status: next?.type === "wait" ? "waiting" : "completed",
    updatedAt: new Date(),
  }).where(eq(flowRuns.id, run.id)).returning();
  if (updated.status === "waiting") await consumeResponse(tx, updated, flow);
  return true;
}
