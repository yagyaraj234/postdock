import { setTimeout as wait } from "node:timers/promises";
import { and, eq, inArray, isNull, lte, asc, sql, type SQL } from "drizzle-orm";
import { db } from "./db";
import { posts } from "./schema";
import { activeAccount } from "./accounts";
import { api, json, publish, RetryableError, telegram } from "./providers";
import { InputError } from "./security";

const scheduled = eq(posts.status, "scheduled");
const due = sql`coalesce(${posts.retryAt}, ${posts.scheduledAt})`.mapWith(posts.scheduledAt);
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
    eq(posts.updatedAt, post.updatedAt),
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
  let remoteId: string;
  try {
    remoteId = await publish(post, account.externalId, account.token);
  } catch (error) {
    if (error instanceof RetryableError && post.retryCount < backoff.length) {
      const delay = Math.max(backoff[post.retryCount], error.retryAfterMs);
      const retryAt = new Date(Date.now() + delay);
      if (Number.isFinite(+retryAt)) {
        const [retry] = await db
          .update(posts)
          .set({
            status: "scheduled",
            retryCount: post.retryCount + 1,
            retryAt,
            updatedAt: new Date(),
            error: error.message,
          })
          .where(claim)
          .returning({ id: posts.id });
        if (retry) wake();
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

// Wake on changes and at the next deadline so an idle Neon compute can suspend.
let timer: NodeJS.Timeout | undefined;
let running = false,
  again = false;
export function wake() {
  if (running) {
    again = true;
    return;
  }
  clearTimeout(timer);
  timer = setTimeout(run, 25).unref();
}
async function run() {
  running = true;
  let delay: number | undefined;
  try {
    delay = await recoveryDelay();
    const batch = await db
      .select({ id: posts.id, time: due })
      .from(posts)
      .where(scheduled)
      .orderBy(asc(due))
      .limit(4);
    const next = batch[0];
    if (next?.time) {
      const untilDue = next.time.getTime() - Date.now();
      delay = Math.min(untilDue, delay ?? 2_000_000_000);
      if (untilDue <= 0) {
        await Promise.all(
          batch.filter((p) => p.time && +p.time <= Date.now()).map((p) => deliver(p.id)),
        );
        delay = 0;
      }
    }
  } catch {
    console.error("Postdock queue unavailable. Retrying in 30 seconds.");
    delay = 30000;
  } finally {
    running = false;
    if (again) {
      again = false;
      wake();
    } else if (delay !== undefined) timer = setTimeout(run, delay).unref();
  }
}
export async function recover() {
  try {
    await recoveryDelay();
  } finally {
    wake();
  }
}

async function recoveryDelay() {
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
