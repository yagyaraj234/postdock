import { and, eq, isNull, lt, sql } from "drizzle-orm";
import type { db } from "./db";
import { flowEvents, flows, flowVersions, posts } from "./schema";
import { recentMedia, verifyInstagramMedia } from "./accounts";
import { InputError } from "./security";

export function postPath(link: string) {
  return /^https:\/\/(?:www\.)?instagram\.com\/(p\/[\w-]+|reel\/[\w-]+)\/?(?:[?#].*)?$/.exec(link)?.[1];
}

export async function resolvePermalink(accountId: string, permalink: string) {
  const path = postPath(permalink);
  const media = path && (await recentMedia(accountId)).find(item => postPath(item.permalink) === path);
  if (!media || !/^\d{1,100}$/.test(media.id) || postPath(await verifyInstagramMedia(accountId, media.id)) !== path)
    throw new InputError("Could not verify permalink ownership. Choose a recent post from this profile or use its numeric ID.");
  return { type: "media" as const, mediaId: media.id };
}

// The account and immutable version are the unique claim key, even after a pause.
export const nextMediaId = sql<string | null>`(select ${flowEvents.data}->>'mediaId' from ${flowEvents}
  where ${flowEvents.accountId} = ${flows.accountId}
  and ${flowEvents.eventId} = 'next:' || ${flows.activeVersionId}::text)`;

const waiting = and(
  eq(flows.accountId, posts.accountId), eq(flows.enabled, true), isNull(flows.archivedAt),
  lt(flows.enabledAt, posts.instagramPublishStartedAt), eq(posts.instagramDispatchDisconnected, false),
  sql`${flowVersions.flow}->'scope'->>'type' = 'next'`, isNull(nextMediaId),
);

export const pendingNextPost = sql`exists (select 1 from ${flows}
  join ${flowVersions} on ${flows.activeVersionId} = ${flowVersions.id} where ${waiting})`;

export async function bindNextPost(tx: Pick<typeof db, "select" | "insert">, postId: string, mediaId: string) {
  const targets = await tx.select({ accountId: flows.accountId, versionId: flowVersions.id })
    .from(flows).innerJoin(flowVersions, eq(flows.activeVersionId, flowVersions.id))
    .innerJoin(posts, eq(posts.id, postId))
    .where(waiting)
    .orderBy(flows.id).for("share", { of: flows });
  if (targets.length) await tx.insert(flowEvents).values(targets.map(({ accountId, versionId }) => ({
    accountId, eventId: "next:" + versionId, kind: "next-post", data: { mediaId },
  }))).onConflictDoNothing();
}
