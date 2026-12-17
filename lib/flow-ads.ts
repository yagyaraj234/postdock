import { z } from "zod";
import { triggerDecision, type Flow } from "./flow";
import { eq } from "drizzle-orm";
import { instagramSimulation, requireInstagramCapabilities } from "./accounts";
import { db } from "./db";
import { accounts } from "./schema";
import { InputError } from "./security";

type Reader = Pick<typeof db, "select">;

export async function listAds(accountId: string, tx: Reader = db) {
  if (!instagramSimulation()) throw new InputError("Instagram ads are available in simulation only.");
  await requireInstagramCapabilities(accountId, ["messages", "consent"], tx);
  const [account] = await tx.select({ profile: accounts.externalId, config: accounts.instagramConfigId })
    .from(accounts).where(eq(accounts.id, accountId));
  if (!account?.config) throw new InputError("Simulated ads require Unified Login.");
  return simulatedAds(account.profile);
}

function simulatedAds(profile: string) {
  // Synthetic catalog only. Neither owner input nor a signed referral establishes ownership.
  return [{ id: profile + "01", mediaId: profile + "77" }];
}

export async function verifyAd(accountId: string, adId: string, tx: Reader = db) {
  const ad = (await listAds(accountId, tx)).find(item => item.id === adId);
  if (!ad) throw new InputError("Cannot verify ad ownership for this profile.");
  return ad;
}

const referral = z.object({ source: z.literal("ADS"), ad_id: z.string().regex(/^\d{1,100}$/) });
const envelope = z.object({
  referral: z.unknown().optional(),
  message: z.object({ referral: z.unknown().optional() }).optional(),
});

// Preserve unknown referral markers so they cannot fall through to a generic DM.
export function readReferral(event: unknown) {
  const data = envelope.safeParse(event).data;
  const refs = [data?.referral, data?.message?.referral].filter(ref => ref !== undefined);
  if (!refs.length) return;
  return refs.length === 1 ? referral.safeParse(refs[0]).data?.ad_id ?? null : null;
}

export function matchAd<T extends { flow: Flow }>(candidates: T[], event: "referral" | "comment", adId: string, text: string) {
  if (event === "referral" && (!text.trim() || /^(stop|unsubscribe|opt out)$/i.test(text.trim()))) return;
  return candidates.find(({ flow: { scope, trigger } }) =>
    scope.type === "ad" && scope.event === event && scope.adId === adId && triggerDecision(trigger, text).matched);
}


export function commentAd(profile: string, comment: {
  ad_id?: unknown; media: { id: string; ad_id?: unknown };
}) {
  const refs = [comment.ad_id, comment.media.ad_id].filter(id => id !== undefined);
  if (!refs.length) return;
  return simulatedAds(profile).find(ad => refs.every(id => id === ad.id) && comment.media.id === ad.mediaId)?.id ?? null;
}
