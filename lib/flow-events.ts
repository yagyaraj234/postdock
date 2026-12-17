import { and, eq, inArray, gt } from "drizzle-orm";
import { z } from "zod";
import { requireInstagramCapabilities } from "./accounts";
import { nextNode } from "./flow";
import { consumeResponse, responseWindow, stopParticipant, type FlowTransaction } from "./flow-inbound";
import { flowEvents, flowRuns, flowVersions, posts } from "./schema";
import { InputError } from "./security";

const actor = z.object({ id: z.string().regex(/^\d+$/) });
const mid = z.string().min(1).max(512);
const incoming = z.object({
  sender: actor, recipient: actor, timestamp: z.int().positive(),
  message: z.object({
    mid, text: z.string().trim(), is_echo: z.boolean().optional(), reply_to: z.object({ mid }).optional(),
    quick_reply: z.unknown().optional(),
  }).optional(),
  postback: z.object({ mid, payload: z.string() }).optional(),
});

export async function receive(tx: FlowTransaction, accountId: string, profileId: string, event: unknown) {
  const { data } = incoming.safeParse(event);
  if (!data || data.recipient.id !== profileId || data.sender.id === profileId || data.message?.is_echo) return;
  const { postback, message, timestamp, sender } = data;
  if (message && /^(stop|unsubscribe|opt out)$/i.test(message.text))
    return stopParticipant(tx, accountId, sender.id);
  if (message?.quick_reply !== undefined) return;
  if ((postback ? !!message : !message?.text) || timestamp > Date.now() || timestamp + responseWindow <= Date.now()) return;
  const eventId = "in:" + (postback ?? message)!.mid;
  const [claimed] = await tx.insert(flowEvents).values({
    accountId, eventId, kind: "ignored", expiresAt: new Date(timestamp + responseWindow),
  }).onConflictDoNothing().returning();
  if (!claimed) return;
  try {
    await requireInstagramCapabilities(accountId, [postback ? "buttonOpener" : "typedReplies", "consent"], tx);
  } catch (error) {
    if (error instanceof InputError) return;
    throw error;
  }
  // Lock the run before reading post status. A concurrent receipt can move it from sending to waiting.
  const candidates = await tx.select({ run: flowRuns, flow: flowVersions.flow })
    .from(flowRuns).innerJoin(flowVersions, eq(flowRuns.versionId, flowVersions.id))
    .where(and(eq(flowRuns.accountId, accountId), eq(flowRuns.participantId, sender.id),
      inArray(flowRuns.status, ["waiting", "queued"]), gt(flowRuns.expiresAt, new Date())))
    .for("update", { of: flowRuns });
  if (!candidates.length) return;
  const sent = await tx.select({ id: posts.id, remoteId: posts.remoteId, runId: posts.runId, nodeId: posts.nodeId, status: posts.status, kind: posts.kind })
    .from(posts).where(and(inArray(posts.runId, candidates.map(c => c.run.id)),
      inArray(posts.status, ["sending", "published"])));
  const quoted = message?.reply_to?.mid;
  const knownQuote = quoted && sent.some(post => post.remoteId === quoted);
  const targets = candidates.flatMap(({ run, flow }) => {
    const early = run.status === "queued";
    const next = early ? nextNode(flow, run.nodeId, "next") : flow.nodes.find(n => n.id === run.nodeId);
    const check = early ? run.state.promptFor : next?.type === "follow" ? next.id : null;
    const waitId = typeof check === "string" ? check : next?.type === "wait" ? next.id : null;
    if (!waitId || typeof run.state.sentAt !== "number" || run.state.sentAt > timestamp) return [];
    // The keyword opens recovery. Typed rechecks use that receipt until a private prompt replaces it.
    const recovery = run.state.recoveryPost && run.state.recoveryPost === run.state.sentPost;
    if (recovery && (quoted || !message || (!check && message.text.toLowerCase() !== flow.recovery?.keyword.toLowerCase()))) return [];
    const match = sent.find(post => post.runId === run.id &&
      (recovery ? post.id === run.state.recoveryPost : post.kind === "private") && (!postback || postback.payload === "flow:" + post.id)
      && (!quoted || quoted === post.remoteId || (early && !knownQuote))
      && (early ? post.status === "sending" && post.nodeId === run.nodeId
        : post.status === "published" && (check ? post.id === run.state.sentPost : nextNode(flow, post.nodeId!, "next")?.id === waitId)));
    return match ? [{ run, flow, waitId, early, postId: match.id }] : [];
  });
  if (targets.length !== 1) return;
  const { run, flow, waitId, early, postId } = targets[0];
  await tx.update(flowEvents).set({ kind: "pending", runId: run.id, nodeId: waitId, data: { postId, quoted } })
    .where(and(eq(flowEvents.accountId, accountId), eq(flowEvents.eventId, eventId)));
  if (!early) return consumeResponse(tx, run, flow);
}
