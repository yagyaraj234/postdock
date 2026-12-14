import { and, asc, eq, isNotNull, lte } from "drizzle-orm";
import { db } from "./db";
import { deleteR2Media } from "./r2-media";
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
  let next: Date | null = null;
  const deletions = await Promise.allSettled(job.media.map(({ id, locationId }) => deleteR2Media(id, locationId)));
  if (deletions.some((deletion) => deletion.status === "rejected")) {
    console.warn("Could not clean up media for post %s. Retrying in 15 minutes.", job.id);
    next = new Date(Date.now() + 15 * 60_000);
  }
  await db.update(posts).set({ r2CleanupAt: next }).where(and(
    publishedMedia, eq(posts.id, job.id), eq(posts.r2Media, job.media),
    lte(posts.r2CleanupAt, new Date()),
  ));
}
