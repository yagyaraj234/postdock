import { createHash } from "node:crypto";
import { campaignEligible } from "./flow-campaigns";
import { conflictingFaq } from "./flow-faq";
import { trackLinks } from "./flow-clicks";
import { eligibleReminder, reminderNode, scheduleReminder } from "./flow-reminders";
import { and, eq, type SQL } from "drizzle-orm";
import { commentName, supersededRerun } from "./flow-recovery";
import { requireAccount } from "./accounts";
import { requireFlowCapabilities } from "./flow-store";
import { prepareRichMessage } from "./flow-rich";
import { personalize } from "./flow-variation";
import { nextNode, profilePrompt, renderMessage } from "./flow";
import { consumeResponse, moveTo, optedOut, type FlowTransaction } from "./flow-inbound";
import { accounts, flowRuns, flowVersions, posts, type Post } from "./schema";

// Neither a campaign nor a reminder can advance the conversation or mark a reply as read.
export function standaloneReply(post: Post) {
  return post.nodeId === reminderNode || post.nodeId?.startsWith(":campaign:");
}

async function deliveryRun(tx: FlowTransaction, post: Post) {
  const [current] = await tx.select({ run: flowRuns, flow: flowVersions.flow })
    .from(flowRuns).innerJoin(flowVersions, eq(flowRuns.versionId, flowVersions.id))
    .where(and(eq(flowRuns.id, post.runId!), eq(flowRuns.accountId, post.accountId!),
      post.kind === "reply" || standaloneReply(post) ? undefined : and(eq(flowRuns.status, "queued"), eq(flowRuns.nodeId, post.nodeId!))))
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
  if (post.nodeId?.startsWith(":campaign:")) {
    if (current && await campaignEligible(tx, post, current.run, at)) return current;
    await tx.update(posts).set({
      status: "cancelled", updatedAt: new Date(), retryAt: null, error: "Campaign consent or window expired.",
    }).where(claim);
    return;
  }
  const reminder = post.nodeId === reminderNode;
  const expired = current && current.run.expiresAt <= at;
  if (current && !expired) {
    const path = post.requestId?.startsWith("unclickedLink:") ? "unclickedLink" : "incompleteFollow";
    if (!reminder || await eligibleReminder(tx, current.run, current.flow, path)) return current;
  }
  const updatedAt = new Date();
  if (expired && !reminder && post.kind !== "reply")
    await tx.update(flowRuns).set({ status: "expired", updatedAt }).where(eq(flowRuns.id, current.run.id));
  await tx.update(posts).set({
    status: "cancelled", updatedAt, retryAt: null,
    // A timer superseded by an in-flight step has not spent the reminder opportunity.
    requestId: reminder && !expired && current?.run.status === "queued" ? null : undefined,
    error: expired ? "The conversation window expires before delivery."
      : reminder ? "Reminder no longer eligible." : "Conversation cancelled.",
  }).where(claim);
}

export async function flowRecipient(tx: FlowTransaction, post: Post, preparing: SQL, now: Date) {
  await requireAccount(post.accountId!, "instagram", tx);
  const current = await eligibleRun(tx, post, preparing, now);
  if (!current) return;
  const { run, flow } = current;
  await requireFlowCapabilities(flow, tx);
  if (await conflictingFaq(tx, run, flow, preparing)) return;
  if (run.sourceEventId.startsWith("rerun:") && run.status === "queued" && run.nodeId === flow.entry &&
    post.nodeId === flow.entry && post.commentId && !run.state.recoveryPost &&
    await supersededRerun(tx, run, preparing)) return;
  if (post.kind === "reply" && run.state.recoveryPost !== post.id) return { participantId: undefined };
  if (standaloneReply(post)) return { participantId: run.participantId };
  const node = flow.nodes.find(n => n.id === post.nodeId);
  if (post.kind === "private" && node?.type === "message") {
    if (node.alternate) {
      const key = [run.accountId, run.versionId, run.participantId].join(":");
      run.state.variant = createHash("sha256").update(key).digest()[0] < 128 ? "A" : "B";
      if (run.state.variant === "B") node.text = node.alternate;
    }
    if (node.alternate || node.text.includes("{{")) {
      const [account] = await tx.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, run.accountId));
      const name = node.text.includes("{{name|") ? await commentName(tx, run) : undefined;
      node.text = personalize(node.text, account.name, name);
      if (run.state.promptFor) node.text = profilePrompt(node.text, account.name);
      post.body = renderMessage(node);
    }
    if (node.links?.length) trackLinks(post, node);
  }
  if (post.kind === "private") await prepareRichMessage(post, flow);
  await tx.update(flowRuns).set({ state: { ...run.state, sentAt: +now, sentPost: post.id } }).where(eq(flowRuns.id, run.id));
  return { participantId: post.commentId ? undefined : run.participantId };
}

export async function advanceAfterReceipt(tx: FlowTransaction, post: Post) {
  if (standaloneReply(post)) return false;
  const current = await deliveryRun(tx, post);
  if (!current) return false;
  const { run, flow } = current;
  if (post.kind === "reply" && (run.status !== "queued" || run.nodeId !== post.nodeId)) return false;
  const check = flow.nodes.find(n => n.id === run.state.promptFor && (n.type === "follow" || n.type === "question"));
  const next = check ?? nextNode(flow, run.nodeId, "next");
  delete run.state.promptFor;
  if (post.kind === "private" && post.nodeId !== flow.entry &&
      flow.nodes.some(n => n.id === post.nodeId && n.type === "message" && n.links?.length))
    run.state.linkSentAt = Date.now();
  const updated = await moveTo(tx, run, next, !!check);
  if (check?.type === "follow") await scheduleReminder(tx, updated, flow, "incompleteFollow");
  else if (updated.state.linkSentAt)
    await scheduleReminder(tx, updated, flow, "unclickedLink");
  if (updated.status === "waiting") await consumeResponse(tx, updated, flow);
  return updated.status !== "expired";
}
