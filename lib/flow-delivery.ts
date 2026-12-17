import { and, eq, type SQL } from "drizzle-orm";
import { supersededRerun } from "./flow-recovery";
import { requireAccount } from "./accounts";
import { requireFlowCapabilities } from "./flow-store";
import { nextNode } from "./flow";
import { consumeResponse, moveTo, optedOut, type FlowTransaction } from "./flow-inbound";
import { flowRuns, flowVersions, posts, type Post } from "./schema";

async function deliveryRun(tx: FlowTransaction, post: Post) {
  const [current] = await tx.select({ run: flowRuns, flow: flowVersions.flow })
    .from(flowRuns).innerJoin(flowVersions, eq(flowRuns.versionId, flowVersions.id))
    .where(and(eq(flowRuns.id, post.runId!), eq(flowRuns.accountId, post.accountId!),
      post.kind === "reply" ? undefined : and(eq(flowRuns.status, "queued"), eq(flowRuns.nodeId, post.nodeId!))))
    .for("update", { of: flowRuns });
  // A public acknowledgment may outlive its private step. STOP still suppresses its retries.
  if (post.kind === "reply" && current) {
    const { run } = current;
    if (run.status === "canceled" || run.status === "expired" || await optedOut(tx, run.accountId, run.participantId)) return;
  }
  return current;
}

export async function eligibleRun(tx: FlowTransaction, post: Post, claim: SQL, at: Date) {
  const current = await deliveryRun(tx, post);
  if (current && current.run.expiresAt > at) return current;
  const updatedAt = new Date();
  if (current && post.kind !== "reply") await tx.update(flowRuns).set({ status: "expired", updatedAt }).where(eq(flowRuns.id, current.run.id));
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
  if (run.sourceEventId.startsWith("rerun:") && run.status === "queued" && run.nodeId === flow.entry &&
    post.nodeId === flow.entry && post.commentId && !run.state.recoveryPost &&
    await supersededRerun(tx, run, preparing)) return;
  if (post.kind === "reply" && run.state.recoveryPost !== post.id) return { participantId: undefined };
  await tx.update(flowRuns).set({ state: { ...run.state, sentAt: +now, sentPost: post.id } }).where(eq(flowRuns.id, run.id));
  return { participantId: run.nodeId === flow.entry ? undefined : run.participantId };
}

export async function advanceAfterReceipt(tx: FlowTransaction, post: Post) {
  const current = await deliveryRun(tx, post);
  if (!current) return false;
  const { run, flow } = current;
  if (post.kind === "reply" && (run.status !== "queued" || run.nodeId !== post.nodeId)) return false;
  const check = flow.nodes.find(n => n.id === run.state.promptFor && n.type === "follow");
  const next = check ?? nextNode(flow, run.nodeId, "next");
  delete run.state.promptFor;
  const updated = await moveTo(tx, run, next, !!check);
  if (updated.status === "waiting") await consumeResponse(tx, updated, flow);
  return updated.status !== "expired";
}
