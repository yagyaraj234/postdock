import { setTimeout as wait } from "node:timers/promises";
import { and, eq, inArray, isNull, lte, asc, sql, type SQL } from "drizzle-orm";
import { db } from "./db";
import { posts } from "./schema";
import { activeAccount } from "./accounts";
import { api, json, publish, RetryableError, telegram } from "./providers";
import { InputError } from "./security";

export const scheduled = eq(posts.status, "scheduled");
export const due = sql`coalesce(${posts.retryAt}, ${posts.scheduledAt})`.mapWith(posts.scheduledAt);
const recoveryWindow = 15 * 60_000;
const backoff = [30_000, 120_000, 600_000];

async function failDelivery(condition: SQL, error: string) {
  const failed = await db
    .update(posts)
    .set({ status: "failed", error, updatedAt: new Date() })
    .where(and(eq(posts.status, "sending"), condition))
    .returning({
      id: posts.id,
      accountId: posts.accountId,
      channel: posts.channel,
      kind: posts.kind,
      retryCount: posts.retryCount,
    });
  const { TELEGRAM_ALERT_BOT_TOKEN: token, TELEGRAM_ALERT_CHAT_ID: chat_id } = process.env;
  if (!token && !chat_id) return;
  if (!token || !/^\d+:[\w-]+$/.test(token) || !chat_id || !/^[1-9]\d*$/.test(chat_id)) {
    console.warn("Set a valid Telegram alert bot token and private chat ID.");
    return;
  }
  // Alerts bypass the publishing queue so a bot outage cannot generate recursive failures.
  for (const post of failed) {
    const text = [
      "Postdock delivery failed · " + post.channel + " · " + post.kind,
      "Account " + post.accountId,
      "Post " + post.id + " · Attempts " + (post.retryCount + 1),
      error,
      "Review the Failed tab before reposting.",
    ].join("\n");
    try {
      const response = await api(
        telegram(token) + "/sendMessage",
        undefined,
        json({ chat_id, text }),
      );
      if (!response.result?.message_id) throw new Error("Missing alert receipt");
    } catch {
      console.warn("Telegram alert failed for post %s.", post.id);
    }
  }
}

export async function deliver(id: string) {
  const [post] = await db
    .update(posts)
    .set({
      status: "sending",
      revision: sql`${posts.revision} + 1`,
      updatedAt: new Date(),
      retryAt: null,
      error: null,
    })
    .where(and(eq(posts.id, id), scheduled, lte(due, new Date().toISOString())))
    .returning();
  if (!post) return;
  const claim = and(
    eq(posts.id, id),
    eq(posts.status, "sending"),
    eq(posts.revision, post.revision),
  )!;
  let account;
  try {
    account = await activeAccount(post.accountId!, post.channel);
  } catch (error) {
    await failDelivery(
      claim,
      error instanceof InputError
        ? error.message
        : "Could not load account credentials. Check the database and ACCOUNT_KEY or reconnect.",
    );
    return;
  }
  // Disconnect can cancel the claim during credential lookup or media preparation.
  async function stillClaimed() {
    const [current] = await db.select({ id: posts.id }).from(posts).where(claim);
    return !!current;
  }
  if (!(await stillClaimed())) return;
  let remoteId: string | undefined;
  try {
    remoteId = await publish(post, account.externalId, account.token, stillClaimed);
    if (!remoteId) return;
  } catch (error) {
    if (error instanceof RetryableError && post.retryCount < backoff.length) {
      const delay = Math.max(backoff[post.retryCount], error.retryAfterMs);
      const retryAt = new Date(Date.now() + delay);
      if (Number.isFinite(+retryAt)) {
        await db
          .update(posts)
          .set({
            status: "scheduled",
            retryCount: post.retryCount + 1,
            retryAt,
            updatedAt: new Date(),
            error: error.message,
          })
          .where(claim);
        return;
      }
    }
    const detail =
      error instanceof InputError
        ? error.message
        : "Delivery uncertain. Check the platform before reposting.";
    await failDelivery(claim, detail);
    return;
  }
  // Only repeat the database write. Publishing again could duplicate a successful send.
  let delay = 1000;
  for (;;) {
    try {
      await saveReceipt(id, claim, remoteId);
      return;
    } catch (error) {
      if (Date.now() - +post.updatedAt >= recoveryWindow) throw error;
      await wait(delay);
      delay = 30_000;
    }
  }
}

async function saveReceipt(id: string, claim: SQL, remoteId: string) {
  const [published] = await db
    .update(posts)
    .set({ status: "published", remoteId, updatedAt: new Date() })
    .where(claim)
    .returning({ id: posts.id });
  // A late receipt helps reconciliation, but cannot reverse recovery or cancellation.
  if (!published)
    await db
      .update(posts)
      .set({ remoteId })
      .where(
        and(
          eq(posts.id, id),
          inArray(posts.status, ["failed", "cancelled"]),
          isNull(posts.remoteId),
        ),
      );
}

export async function recoverStaleDeliveries() {
  // After a crash the provider might already have accepted the request.
  const [oldest] = await db
    .select({ updatedAt: posts.updatedAt })
    .from(posts)
    .where(eq(posts.status, "sending"))
    .orderBy(asc(posts.updatedAt))
    .limit(1);
  if (!oldest) return;
  const cutoff = new Date(Date.now() - recoveryWindow);
  if (oldest.updatedAt > cutoff) return +oldest.updatedAt - +cutoff;
  await failDelivery(
    lte(posts.updatedAt, cutoff),
    "Delivery interrupted. Check the platform before reposting.",
  );
  return 0;
}
