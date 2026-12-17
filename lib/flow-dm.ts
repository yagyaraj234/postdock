import { faqFallback } from "./flow-faq";
import { z } from "zod";
import { and, eq, gt } from "drizzle-orm";
import { triggerDecision, type Flow } from "./flow";
import { moveTo, optedOut, responseWindow, type FlowTransaction } from "./flow-inbound";
import { publishedFlows, requireFlowCapabilities } from "./flow-store";
import { flowEvents, flowRuns } from "./schema";
import { InputError } from "./security";

export const directShare = z.tuple([z.object({
  type: z.literal("share"), payload: z.object({ id: z.string().regex(/^\d{1,100}$/) }),
})]);

export function matchDM<T extends { flow: Flow }>(candidates: T[], text: string, mediaId?: string) {
  if (/^(stop|unsubscribe|opt out)$/i.test(text.trim()) || (!mediaId && !text.trim())) return;
  // Only the exact media ID verified at publication can match a signed share.
  let fallback: T | undefined;
  for (const candidate of candidates) {
    const { scope, trigger } = candidate.flow;
    if (mediaId ? scope.type !== "share" || scope.mediaId !== mediaId : scope.type !== "dm") continue;
    if (!triggerDecision(trigger, text).matched) continue;
    if (trigger.type === "keywords") return candidate;
    fallback ??= candidate;
  }
  return fallback;
}

export type Inbound = { accountId: string; participantId: string; eventId: string; timestamp: number };

export async function startDM(tx: FlowTransaction, input: Inbound, text: string, mediaId?: string) {
  const { accountId, participantId, timestamp } = input;
  if (await optedOut(tx, accountId, participantId)) return;
  const winner = matchDM(await publishedFlows(accountId, tx, new Date(timestamp)), text, mediaId);
  if (!winner) {
    const faq = !mediaId && await faqFallback(tx, input, text);
    if (faq) return startInbound(tx, input, faq, "faq");
    return;
  }
  if (winner.flow.scope.type === "dm" && winner.flow.trigger.type === "any_comment") {
    // The webhook holds the profile lock through this check and the new run insert.
    const cooldown = (winner.flow.scope.cooldownSeconds ?? 86400) * 1000;
    const [prior] = await tx.select({ id: flowRuns.id }).from(flowRuns)
      .innerJoin(flowEvents, eq(flowRuns.id, flowEvents.runId))
      .where(and(eq(flowRuns.accountId, accountId), eq(flowRuns.participantId, participantId),
        eq(flowEvents.kind, "dm_catchall"), gt(flowRuns.updatedAt, new Date(timestamp - cooldown)))).limit(1);
    if (prior) return;
    return startInbound(tx, input, winner, "dm_catchall");
  }
  return startInbound(tx, input, winner, mediaId ? "share" : "dm", mediaId);
}

export async function startInbound(tx: FlowTransaction, input: Inbound,
  winner: { flow: Flow; versionId: string; deadline?: number; faqId?: string }, kind: string, mediaId?: string) {
  const { accountId, eventId, participantId, timestamp } = input;
  try {
    await requireFlowCapabilities(winner.flow, tx);
  } catch (error) {
    if (error instanceof InputError) return;
    throw error;
  }
  const [run] = await tx.insert(flowRuns).values({
    accountId, versionId: winner.versionId, sourceEventId: eventId, participantId, mediaId,
    state: winner.faqId ? { faqId: winner.faqId } : undefined,
    nodeId: winner.flow.entry, status: "queued", expiresAt: new Date(Math.min(timestamp + responseWindow, winner.deadline ?? Infinity)),
  }).returning();
  await tx.update(flowEvents).set({ kind, runId: run.id })
    .where(and(eq(flowEvents.accountId, accountId), eq(flowEvents.eventId, eventId)));
  await moveTo(tx, run, winner.flow.nodes.find(n => n.id === run.nodeId));
  return true;
}

export function skippedDM(flow: Flow, event: "dm" | "share", text: string, mediaId: string, winner?: Flow) {
  if (event !== flow.scope.type) return "Different event.";
  if (flow.scope.type === "share" && flow.scope.mediaId !== mediaId) return "Different media.";
  if (!text.trim() && event === "dm") return "Empty message.";
  if (/^(stop|unsubscribe|opt out)$/i.test(text.trim())) return "Opt-out takes priority.";
  const decision = triggerDecision(flow.trigger, text);
  if (!decision.matched) return decision.reason;
  if (winner?.trigger.type === "keywords" && flow.trigger.type === "any_comment") return "Keyword takes priority.";
  return "Newer match takes priority.";
}
