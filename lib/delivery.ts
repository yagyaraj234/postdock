import { setTimeout as wait } from "node:timers/promises";
import { and, eq, inArray, notInArray, isNull, lte, asc, sql, type SQL } from "drizzle-orm";
import { db } from "./db";
import { posts, rules, type Post } from "./schema";
import { activeAccount, withAccountLock } from "./accounts";
import { sendAlert } from "./health-alert";
import { preparePublication, RetryableError } from "./providers";
import { InputError } from "./security";
import { ruleKeyword } from "./comment-trigger";

export const scheduled = eq(posts.status, "scheduled");
export const due = sql`coalesce(${posts.retryAt}, ${posts.scheduledAt})`.mapWith(posts.scheduledAt);
const inProgress = inArray(posts.status, ["preparing", "sending"]);
const recoveryWindow = 15 * 60_000;
const backoff = [30_000, 120_000, 600_000];

async function failDelivery(condition: SQL, error: string) {
  const failed = await db
    .update(posts)
    .set({ status: "failed", error, updatedAt: new Date() })
    .where(and(inProgress, condition))
    .returning({
      id: posts.id,
      accountId: posts.accountId,
      channel: posts.channel,
      kind: posts.kind,
      retryCount: posts.retryCount,
    });
  for (const post of failed) {
    const text = [
      "Postdock delivery failed · " + post.channel + " · " + post.kind,
      "Account " + post.accountId,
      "Post " + post.id + " · Attempts " + (post.retryCount + 1),
      error,
      "Review the Failed tab before reposting.",
    ].join("\n");
    await sendAlert(text, "post " + post.id);
  }
}

export async function deliver(id: string) {
  const [post] = await db
    .update(posts)
    .set({
      status: "preparing",
      revision: sql`${posts.revision} + 1`,
      updatedAt: new Date(),
      retryAt: null,
      error: null,
    })
    .where(and(eq(posts.id, id), scheduled, lte(due, new Date().toISOString())))
    .returning();
  if (!post) return;
  const revision = and(eq(posts.id, id), eq(posts.revision, post.revision))!;
  const preparing = and(revision, eq(posts.status, "preparing"))!;
  const claim = and(revision, inProgress)!;
  const accountId = post.accountId!;
  let preparation;
  try {
    preparation = await withAccountLock(accountId, async () => {
      const account = await activeAccount(accountId, post.channel);
      const [current] = await db.select({ id: posts.id }).from(posts).where(preparing);
      if (current) return { ready: preparePublication(post, account) };
    });
    if (!preparation) return;
  } catch (error) {
    const detail = error instanceof InputError
      ? error.message
      : "Could not load account credentials. Check the database and ACCOUNT_KEY or reconnect.";
    return persistOutcome(id, () => failDelivery(preparing, detail));
  }
  let dispatched = false;
  let remoteId: string;
  try {
    const send = await preparation.ready;
    if (!send) return;
    const started = await withAccountLock(accountId, async () => {
      const [current] = await db
        .update(posts)
        .set({ status: "sending", updatedAt: new Date() })
        .where(preparing)
        .returning({ id: posts.id });
      // Start the request inside the lock, release it before waiting for the provider.
      if (current) return { response: send() };
    });
    if (!started) return;
    dispatched = true;
    remoteId = await started.response;
    if ((post.automation || post.r2Media?.length) && !/^\d{1,50}$/.test(remoteId))
      throw new InputError("Delivery uncertain. Check Instagram before reposting.");
  } catch (error) {
    if (error instanceof RetryableError && post.retryCount < backoff.length) {
      const delay = Math.max(backoff[post.retryCount], error.retryAfterMs);
      const retryAt = new Date(Date.now() + delay);
      if (Number.isFinite(+retryAt)) {
        return persistOutcome(id, () =>
          db
            .update(posts)
            .set({
              status: "scheduled",
              retryCount: post.retryCount + 1,
              retryAt,
              updatedAt: new Date(),
              error: error.message,
            })
            .where(claim),
        );
      }
    }
    const detail =
      error instanceof InputError
        ? error.message
        : dispatched
          ? "Delivery uncertain. Check the platform before reposting."
          : "Could not prepare delivery. Check the database and media before retrying.";
    return persistOutcome(id, () => failDelivery(claim, detail));
  }
  const save = () => saveReceipt(revision, remoteId, post);
  // Disconnect must either cancel the delivery first or see its newly created rule or reply.
  await persistOutcome(id, () => post.automation || post.publicReplyAfterDm
    ? withAccountLock(accountId, save) : save());
}

// Recovery in another Next.js bundle must not race a known outcome waiting on Postgres.
const runtime = globalThis as typeof globalThis & { postdockWrites?: Set<string> };
const pendingWrites = (runtime.postdockWrites ??= new Set<string>());

async function persistOutcome(id: string, write: () => Promise<unknown>) {
  pendingWrites.add(id);
  try {
    let delay = 1000;
    for (;;) {
      try {
        await write();
        return;
      } catch {
        if (delay === 1000) console.warn("Retrying delivery outcome for post %s.", id);
        await wait(delay);
        delay = Math.min(delay * 2, 5000);
      }
    }
  } finally {
    pendingWrites.delete(id);
  }
}

async function saveReceipt(revision: SQL, remoteId: string, post: Post) {
  const { automation, publicReplyAfterDm, commentId, requestId, ruleId, sourceMediaId, r2Media, r2UploadExpiresAt } = post;
  const now = new Date();
  // A still-valid PUT could recreate the media after deletion.
  const r2CleanupAt = r2Media?.length && r2UploadExpiresAt
    ? new Date(Math.max(+now, +r2UploadExpiresAt + 60_000))
    : undefined;
  const publish = (tx: Pick<typeof db, "update">) => tx
    .update(posts)
    .set({ status: "published", remoteId, updatedAt: now, r2CleanupAt })
    .where(and(revision, eq(posts.status, "sending")))
    .returning({ accountId: posts.accountId });
  // Follow-up work is only eligible when the receipt commits.
  const [published] = automation || publicReplyAfterDm
    ? await db.transaction(async (tx) => {
        const rows = await publish(tx);
        const accountId = rows[0]?.accountId;
        if (accountId && automation) {
          const { keyword, trigger, reply, publicReplies, dm } = automation;
          await tx.insert(rules).values({
            accountId,
            keyword: ruleKeyword(keyword, trigger),
            trigger,
            reply,
            publicReplies,
            dm,
            enabled: true,
            mediaId: remoteId,
          });
        }
        if (accountId && post.kind === "private" && publicReplyAfterDm && commentId && requestId) {
          await tx.insert(posts).values({
            accountId,
            channel: "instagram",
            kind: "reply",
            body: publicReplyAfterDm,
            commentId,
            ruleId,
            sourceMediaId,
            status: "scheduled",
            scheduledAt: new Date(),
            requestId: requestId.replace(/:private$/, ":reply"),
          }).onConflictDoNothing();
        }
        return rows;
      })
    : await publish(db);
  // A late receipt helps reconciliation, but cannot reverse recovery or cancellation.
  if (!published)
    await db
      .update(posts)
      .set({ remoteId })
      .where(
        and(
          revision,
          inArray(posts.status, ["failed", "cancelled"]),
          isNull(posts.remoteId),
        ),
      );
}

export async function recoverStaleDeliveries() {
  // After a crash the provider might already have accepted the request.
  const [oldest] = await db
    .select({ updatedAt: posts.updatedAt, status: posts.status })
    .from(posts)
    .where(and(inProgress, notInArray(posts.id, [...pendingWrites])))
    .orderBy(asc(posts.updatedAt))
    .limit(1);
  if (!oldest) return;
  const cutoff = new Date(Date.now() - recoveryWindow);
  if (oldest.updatedAt > cutoff) return +oldest.updatedAt - +cutoff;
  await failDelivery(
    and(eq(posts.status, oldest.status), lte(posts.updatedAt, cutoff), notInArray(posts.id, [...pendingWrites]))!,
    oldest.status === "preparing"
      ? "Preparation stopped before publishing. Review the account and media before retrying."
      : "Delivery interrupted. Check the platform before reposting.",
  );
  return 0;
}
