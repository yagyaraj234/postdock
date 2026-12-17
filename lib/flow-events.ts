import { matchAd, readReferral, simulatedAds } from "./flow-ads";
import { and, eq, inArray, gt } from "drizzle-orm";
import { z } from "zod";
import { requireInstagramCapabilities } from "./accounts";
import { stageAnswer } from "./flow-audience";
import { nextNode } from "./flow";
import { matchStory, readStory } from "./flow-story";
import { directShare, startDM, startInbound } from "./flow-dm";
import { publishedFlows } from "./flow-store";
import { optedOut, consumeResponse, responseWindow, stopParticipant, type FlowTransaction } from "./flow-inbound";
import { flowEvents, flowRuns, flowVersions, posts } from "./schema";
import { InputError } from "./security";

const actor = z.object({ id: z.string().regex(/^\d+$/) });
const mid = z.string().min(1).max(512);
const incoming = z.object({
  sender: actor, recipient: actor, timestamp: z.int().positive(),
  message: z.object({
    mid, text: z.string().trim().default(""), attachments: z.unknown().optional(), is_echo: z.boolean().optional(), reply_to: z.object({ mid }).optional(),
    quick_reply: z.unknown().optional(), is_unsupported: z.boolean().optional(), is_deleted: z.boolean().optional(),
  }).optional(),
  postback: z.object({ mid, payload: z.string() }).optional(),
});

export async function receive(tx: FlowTransaction, accountId: string, profileId: string, event: unknown, stories: { id: string; expiresAt: number }[]) {
  const story = readStory(event);
  const { data } = incoming.safeParse(story ? { ...event as object, message: story.message } : event);
  if (!data || data.recipient.id !== profileId || data.sender.id === profileId || data.message?.is_echo) return;
  const { postback, message, timestamp, sender } = data;
  if (message && /^(stop|unsubscribe|opt out)$/i.test(message.text))
    return stopParticipant(tx, accountId, sender.id);
  if (message?.quick_reply !== undefined) return;
  if (postback ? !!message : !message?.text && !story && message?.attachments === undefined) return;
  const expired = timestamp > Date.now() || timestamp + responseWindow <= Date.now();
  if (!story && expired) return;
  const issue = story?.event === "unsupported" ? "story_unsupported" : expired ? "story_expired"
    : story?.storyId && !stories.some(s => s.id === story.storyId && s.expiresAt > Date.now()
      && s.expiresAt - responseWindow <= timestamp) ? "story_unavailable" : null;
  const eventId = "in:" + (postback ?? message)!.mid;
  const [claimed] = await tx.insert(flowEvents).values({
    accountId, eventId, kind: issue ?? "ignored", expiresAt: new Date((issue ? Date.now() : timestamp) + responseWindow),
  }).onConflictDoNothing().returning();
  if (!claimed || issue || story?.event === "unsupported" || message?.is_unsupported || message?.is_deleted) return;
  try {
    await requireInstagramCapabilities(accountId, [postback ? "buttonOpener" : "typedReplies", "consent"], tx);
  } catch (error) {
    if (error instanceof InputError) return;
    throw error;
  }
  const input = { accountId, eventId, participantId: sender.id, timestamp };
  const adId = readReferral(event);
  if (adId !== undefined && (!adId || story || !message?.text || message.attachments !== undefined || message.reply_to)) return;
  if (story && message) {
    const mediaId = story.storyId;
    if (await optedOut(tx, accountId, sender.id)) return;
    const winner = matchStory(await publishedFlows(accountId, tx, new Date(timestamp)), story.event, mediaId, message.text);
    if (!winner) return;
    return startInbound(tx, input, winner, "story_" + story.event, mediaId);
  }
  const shared = directShare.safeParse(message?.attachments).data?.[0].payload.id;
  if (message?.attachments !== undefined && !shared) return;
  // Lock the run before reading post status. A concurrent receipt can move it from sending to waiting.
  const candidates = await tx.select({ run: flowRuns, flow: flowVersions.flow })
    .from(flowRuns).innerJoin(flowVersions, eq(flowRuns.versionId, flowVersions.id))
    .where(and(eq(flowRuns.accountId, accountId), eq(flowRuns.participantId, sender.id),
      inArray(flowRuns.status, ["waiting", "queued"]), gt(flowRuns.expiresAt, new Date())))
    .for("update", { of: flowRuns });
  const expectsReply = candidates.some(({ run, flow }) => run.status === "waiting" ||
    run.state.promptFor || nextNode(flow, run.nodeId, "next")?.type === "wait");
  if (adId && message) {
    if (expectsReply || await optedOut(tx, accountId, sender.id)) return;
    const winner = matchAd(await publishedFlows(accountId, tx, new Date(timestamp)), "referral", adId, message.text);
    const ad = simulatedAds(profileId).find(item => item.id === adId);
    if (winner && ad) return startInbound(tx, input, winner, "ad_referral", ad.mediaId);
    return;
  }
  if (!expectsReply) {
    if (message && !message.reply_to) return startDM(tx, input, message.text, shared);
    return;
  }
  // A shared post and its caption cannot answer a private prompt.
  if (shared) return;
  const sent = await tx.select({ id: posts.id, remoteId: posts.remoteId, runId: posts.runId, nodeId: posts.nodeId, status: posts.status, kind: posts.kind })
    .from(posts).where(and(inArray(posts.runId, candidates.map(c => c.run.id)),
      inArray(posts.status, ["sending", "published"])));
  const quoted = message?.reply_to?.mid;
  const knownQuote = quoted && sent.some(post => post.remoteId === quoted);
  const targets = candidates.flatMap(({ run, flow }) => {
    const early = run.status === "queued";
    const next = early ? nextNode(flow, run.nodeId, "next") : flow.nodes.find(n => n.id === run.nodeId);
    const check = early ? run.state.promptFor : next?.type === "follow" || next?.type === "question" ? next.id : null;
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
  const question = flow.nodes.find(n => n.id === waitId);
  if (question?.type === "question") {
    if (!message) return;
    await stageAnswer(tx, run, question, eventId, message.text);
  }
  const adConsent = flow.scope.type === "ad" && flow.scope.conversion && /^YES TRACK$/i.test(message?.text ?? "");
  await tx.update(flowEvents).set({ kind: "pending", runId: run.id, nodeId: waitId, data: { postId, quoted, adConsent: adConsent || undefined } })
    .where(and(eq(flowEvents.accountId, accountId), eq(flowEvents.eventId, eventId)));
  if (!early && await consumeResponse(tx, run, flow)) return true;
  // A terminal answer still needs its expiry scheduled.
  return question?.type === "question";
}
