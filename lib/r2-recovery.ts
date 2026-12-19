import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requireAccount } from "./accounts";
import { db } from "./db";
import { deleteR2Media, readR2Upload, R2StorageLocationError } from "./r2-media";
import { posts, r2MediaDiscards, type Post } from "./schema";
import { InputError } from "./security";

const accountId = z.uuid().toLowerCase();
export const recoverPostMediaInput = z.strictObject({
  id: z.uuid().toLowerCase(),
  accountId,
  revision: z.int().positive(),
  requestId: z.uuid().toLowerCase(),
});
export const discardMediaUploadInput = z.strictObject({
  accountId,
  mediaUploadToken: z.string().min(1).max(2048),
});

const r2UploadGraceMs = 60_000;
export async function lockR2Media(tx: Pick<typeof db, "execute">, ids: string[]) {
  // Match scheduling lock order so discard and attachment cannot race.
  for (const id of [...ids].sort())
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'r2:' + id}, 0))`);
}

function canRecoverPostMedia(post: Post) {
  return post.channel === "instagram" && (post.status === "failed" || post.status === "cancelled") &&
    !post.remoteId && !post.instagramReconcileAt && !!post.r2Media?.length &&
    post.r2Media.every(({ locationId }) => !!locationId) &&
    ((post.r2MediaRecoverable && !post.instagramPublishStartedAt && !post.instagramContainerId &&
      !post.instagramContainerStatus) || post.instagramContainerStatus === "REJECTED" ||
      post.instagramContainerStatus === "EXPIRED" || post.instagramContainerStatus === "ERROR");
}

export async function recoverPostMedia({ id, accountId, revision, requestId }: z.infer<typeof recoverPostMediaInput>) {
  const requestHash = createHash("sha256").update(JSON.stringify(["recover_post_media", id, accountId, revision])).digest("hex");
  return db.transaction(async (tx) => {
    await requireAccount(accountId, "instagram", tx, { allowInactive: true });
    async function replay() {
      const [existing] = await tx.select().from(posts).where(eq(posts.requestId, requestId));
      if (existing && (existing.requestHash !== requestHash || existing.accountId !== accountId))
        throw new InputError("This request ID belongs to a different post. Check the original before retrying.");
      return existing;
    }
    const existing = await replay();
    if (existing) return existing;
    const source = and(eq(posts.id, id), eq(posts.accountId, accountId), eq(posts.revision, revision));
    const [candidate] = await tx.select().from(posts).where(source);
    if (candidate?.r2Media?.length) await lockR2Media(tx, candidate.r2Media.map(({ id }) => id));
    const [original] = await tx.select().from(posts).where(source).for("update");
    if (!original || !canRecoverPostMedia(original)) {
      const retry = await replay();
      if (retry) return retry;
      throw new InputError("Assets can only be recovered from the reviewed, definitively unpublished post. Refresh list_posts.");
    }
    const [draft] = await tx.insert(posts).values({
      accountId,
      channel: "instagram",
      kind: original.kind,
      body: original.body,
      mediaUrl: original.mediaUrl,
      coverUrl: original.coverUrl,
      isAiGenerated: original.isAiGenerated,
      isTrialReel: original.isTrialReel,
      r2Media: original.r2Media,
      r2UploadExpiresAt: original.r2UploadExpiresAt,
      status: "draft",
      requestId,
      requestHash,
    }).onConflictDoNothing().returning();
    if (!draft) throw new InputError("This request ID belongs to a different post. Check the original before retrying.");
    await tx.update(posts).set({
      r2Media: null, r2UploadExpiresAt: null, r2MediaRecoverable: false,
      revision: original.revision + 1, updatedAt: new Date(),
    }).where(source);
    return draft;
  });
}

export async function discardMediaUpload({ accountId, mediaUploadToken }: z.infer<typeof discardMediaUploadInput>) {
  const { id, locationId, expiresAt } = readR2Upload(mediaUploadToken, accountId);
  if (Date.now() < expiresAt.getTime() + r2UploadGraceMs)
    throw new InputError("Wait until the upload URL expires and allow one more minute before discarding the file.");
  const deleted = await db.transaction(async (tx) => {
    await requireAccount(accountId, "instagram", tx, { allowInactive: true });
    await lockR2Media(tx, [id]);
    const [existing] = await tx.select().from(r2MediaDiscards).where(eq(r2MediaDiscards.id, id));
    if (existing) {
      if (existing.accountId !== accountId || existing.locationId !== locationId)
        throw new InputError("This upload belongs to a different account or storage location.");
      return !!existing.deletedAt;
    }
    const [attached] = await tx.select({ id: posts.id }).from(posts)
      .where(sql`${posts.r2Media} @> ${JSON.stringify([{ id }])}::jsonb`).limit(1);
    if (attached) throw new InputError("This upload is still attached to a post and cannot be discarded.");
    // Keep the tombstone if R2 is offline or the deletion response is lost.
    await tx.insert(r2MediaDiscards).values({ id, accountId, locationId });
    return false;
  });
  if (!deleted) {
    try {
      await deleteR2Media(id, locationId);
    } catch (error) {
      if (error instanceof R2StorageLocationError) throw error;
      throw new InputError("R2 deletion has not completed. Check storage configuration and retry with the same upload token.");
    }
    await db.update(r2MediaDiscards).set({ deletedAt: new Date() }).where(eq(r2MediaDiscards.id, id));
  }
  return { status: "deleted" as const };
}
