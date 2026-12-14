import { and, asc, eq, isNotNull, lte } from "drizzle-orm";
import { db } from "./db";
import { deleteR2Media, R2StorageLocationError } from "./r2-media";
import { posts } from "./schema";

const publishedMedia = and(
  eq(posts.status, "published"), isNotNull(posts.remoteId),
  isNotNull(posts.r2Media), isNotNull(posts.r2CleanupAt),
);

export async function nextR2Cleanup() {
  const [row] = await db
    .select({ id: posts.id, media: posts.r2Media, at: posts.r2CleanupAt })
    .from(posts)
    .where(publishedMedia)
    .orderBy(asc(posts.r2CleanupAt))
    .limit(1);
  if (row?.media && row.at) return { id: row.id, media: row.media, at: row.at };
}

export async function cleanR2Media(job: NonNullable<Awaited<ReturnType<typeof nextR2Cleanup>>>) {
  const deletions = await Promise.allSettled(job.media.map(({ id, locationId }) => deleteR2Media(id, locationId)));
  const locationMismatch = deletions.some((result) => result.status === "rejected" && result.reason instanceof R2StorageLocationError);
  const error = locationMismatch
    ? "The original R2 storage location is unavailable. Restore its configuration to resume cleanup."
    : deletions.some((result) => result.status === "rejected") ? "R2 deletion failed. Postdock will retry." : null;
  if (error) console.warn("Could not clean up media for post %s. Retrying in 15 minutes.", job.id);
  const now = new Date();
  await db.update(posts).set({
    r2CleanupAt: error ? new Date(+now + 15 * 60_000) : null,
    r2CleanupError: error,
    r2CleanupCompletedAt: error ? null : now,
  }).where(and(
    publishedMedia, eq(posts.id, job.id), eq(posts.r2Media, job.media),
    lte(posts.r2CleanupAt, now),
  ));
}
