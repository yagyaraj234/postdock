import { and, count, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { activeAccount, instagramSimulation, requireInstagramCapabilities } from "./accounts";
import { db } from "./db";
import { triggerDecision, type Flow } from "./flow";
import { responseWindow } from "./flow-inbound";
import { api } from "./providers";
import { accounts, flowEvents } from "./schema";
import { InputError } from "./security";

const id = z.string().regex(/^\d{1,100}$/);
const catalog = z.object({ data: z.array(z.object({
  id, owner: z.object({ id }), timestamp: z.iso.datetime({ offset: true }),
})) });

export function requireStorySupport() {
  if (!instagramSimulation()) throw new InputError("Story messaging is unverified. Only simulation is available.");
}

export async function listStories(accountId: string) {
  requireStorySupport();
  await requireInstagramCapabilities(accountId, ["messages", "typedReplies", "consent"]);
  const { graph, externalId, token } = await activeAccount(accountId, "instagram");
  const result = await api(graph + "/" + externalId + "/stories?fields=id,owner,timestamp", token,
    { signal: AbortSignal.timeout(2000) }).catch(() => null);
  const { data } = catalog.safeParse(result);
  if (!data) throw new InputError("Stories unavailable. Check the profile and try again.");
  const now = Date.now();
  return data.data.flatMap(item => {
    const posted = Date.parse(item.timestamp);
    const expiresAt = posted + responseWindow;
    return item.owner.id === externalId && posted <= now && expiresAt > now ? [{ id: item.id, expiresAt }] : [];
  });
}

export async function verifyStory(accountId: string, storyId?: string) {
  if (storyId && !(await listStories(accountId)).some(item => item.id === storyId))
    throw new InputError("Story expired or unavailable on this profile. Choose another Story.");
}

export async function storyIssues(accountId: string) {
  const rows = await db.select({ kind: flowEvents.kind, total: count() }).from(flowEvents).where(and(
    eq(flowEvents.accountId, accountId), gt(flowEvents.createdAt, new Date(Date.now() - responseWindow)),
    inArray(flowEvents.kind, ["story_unsupported", "story_expired", "story_unavailable"]),
  )).groupBy(flowEvents.kind);
  return Object.fromEntries(rows.map(row => [row.kind.slice("story_".length), row.total]));
}

const envelope = z.object({
  reaction: z.object({ mid: z.unknown(), action: z.unknown().optional(), emoji: z.unknown().optional(),
    story: z.unknown().optional() }).nullable().catch(null).optional(),
  message: z.object({
    mid: z.unknown(), text: z.unknown().optional(), is_echo: z.unknown().optional(), quick_reply: z.unknown().optional(),
    is_unsupported: z.unknown().optional(), is_deleted: z.unknown().optional(),
    reply_to: z.object({ story: z.unknown().optional(), mid: z.unknown().optional() }).nullable().catch(null).optional(),
    attachments: z.array(z.object({ type: z.string(), payload: z.unknown().optional() })).nullable().catch(null).optional(),
  }).optional(),
});
const reference = z.object({ id });
const emoji = z.string().regex(new RegExp("^\\p{RGI_Emoji}$", "v"));

export type StoryEvent = Extract<Flow["scope"], { type: "story" }>["event"];

// Keep unsupported Story payloads out of generic replies, including their replays.
export function readStory(event: unknown) {
  const { data } = envelope.safeParse(event);
  if (!data) return;
  const { message, reaction } = data;
  const unsupported = {
    storyId: undefined, event: "unsupported" as const,
    message: { mid: message?.mid ?? reaction?.mid, is_echo: message?.is_echo,
      text: typeof message?.text === "string" ? message.text : "" },
  };
  if (reaction === null || message?.attachments === null || message?.reply_to === null) return unsupported;
  if (reaction) {
    const story = reference.safeParse(reaction.story).data;
    if (message || !story || reaction.action !== "react" || !emoji.safeParse(reaction.emoji).success) return unsupported;
    return { event: "reaction" as const, storyId: story.id, message: { mid: reaction.mid, text: reaction.emoji } };
  }
  if (!message) return;
  const { reply_to, attachments, ...payload } = message;
  if (attachments?.some(item => item.type.startsWith("story_"))) {
    if (attachments.length !== 1 || attachments[0].type !== "story_mention" || reply_to || !reference.safeParse(attachments[0].payload).success) return unsupported;
    return { event: "mention" as const, message: { ...payload, text: payload.text ?? "" } };
  }
  if (reply_to?.story === undefined) return;
  const story = reference.safeParse(reply_to.story).data;
  if (!story || reply_to.mid || typeof payload.text !== "string" || !payload.text.trim() || attachments) return unsupported;
  const kind: StoryEvent = emoji.safeParse(payload.text.trim()).success ? "reaction" : "reply";
  return { event: kind, storyId: story.id, message: payload };
}

export async function storyCatalog(profileId: string, events: unknown[]) {
  if (!instagramSimulation() || !events.some(event => readStory(event)?.storyId)) return [];
  const [profile] = await db.select({ id: accounts.id }).from(accounts)
    .where(and(eq(accounts.channel, "instagram"), eq(accounts.externalId, profileId)));
  if (!profile) return [];
  return listStories(profile.id).catch(() => []);
}

export function matchStory<T extends { flow: Flow }>(candidates: T[], event: StoryEvent, storyId: string | undefined, text: string) {
  let fallback: T | undefined;
  for (const candidate of candidates) {
    const { scope, trigger } = candidate.flow;
    if (scope.type !== "story" || scope.event !== event || !triggerDecision(trigger, text).matched) continue;
    if (scope.storyId === storyId) return candidate;
    if (!scope.storyId) fallback ??= candidate;
  }
  return fallback;
}
