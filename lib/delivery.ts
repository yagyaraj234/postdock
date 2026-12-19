import { youtubeProcessing } from "./social/youtube";
import { reminderNode } from "./flow-reminders";
import { setTimeout as wait } from "node:timers/promises";
import { and, eq, exists, inArray, notInArray, isNotNull, isNull, lte, asc, sql, type SQL } from "drizzle-orm";
import { advanceAfterReceipt, eligibleRun, flowRecipient } from "./flow-delivery";
import { deferReply, directEligibility, markHandled, retainPreviousStart } from "./flow-pacing";
import { queueRecovery } from "./flow-public";
import { db } from "./db";
import { accounts, flowRuns, posts, rules, type Post } from "./schema";
import { activeAccount, activeCredential, activeWorkspaceAccount, instagramSimulation, withAccountLock } from "./accounts";
import { ensureLegacyWorkspace, getWorkspace } from "./workspace";
import { sendAlert } from "./health-alert";
import { preparePublication, ProviderRejectedError, RecipientRejectedError, readInstagramContainerStatus, RetryableError } from "./providers";
import { InputError } from "./security";
import { bindNextPost } from "./flow-target";
import { bindAttachment } from "./flow-attachment";
import { ruleKeyword } from "./comment-trigger";
import { missedScheduleReason } from "./missed-schedules";

export const scheduled = eq(posts.status, "scheduled");
export const due = sql`coalesce(${posts.retryAt}, ${posts.scheduledAt})`.mapWith(posts.scheduledAt);
const inProgress = inArray(posts.status, ["preparing", "sending"]);
const recoveryWindow = 15 * 60_000;
const backoff = [30_000, 120_000, 600_000];
const reconciliationInterval = 60_000;
const reconciliationWindow = 5 * reconciliationInterval;

async function failDelivery(condition: SQL, error: string, instagramOutcome?: "uncertain" | "rejected", mayIncludeRuns = true, rejected?: Post) {
  const now = new Date();
  const markFailed = (tx: Pick<typeof db, "update">) => tx
    .update(posts)
    .set({
      status: "failed", error, updatedAt: now,
      r2MediaRecoverable: instagramOutcome === undefined
        ? sql`case when ${posts.channel} = 'instagram' and ${posts.status} = 'preparing'
          and ${posts.r2Media} is not null and ${posts.remoteId} is null and ${posts.instagramPublishStartedAt} is null
          then true else ${posts.r2MediaRecoverable} end`
        : undefined,
      instagramContainerStatus: instagramOutcome === "rejected" ? "REJECTED" : undefined,
      instagramReconcileAt: instagramOutcome === "uncertain"
        ? sql`case when ${posts.instagramContainerId} is not null then now() + interval '1 minute' end`
        : undefined,
    })
    .where(and(inProgress, condition))
    .returning({
      id: posts.id,
      accountId: posts.accountId,
      channel: posts.channel,
      kind: posts.kind,
      retryCount: posts.retryCount,
      runId: posts.runId,
      nodeId: posts.nodeId,
    });
  const failed = !mayIncludeRuns ? await markFailed(db) : await db.transaction(async tx => {
    const rows = await markFailed(tx);
    for (const { runId, nodeId } of rows) {
      if (!runId || !nodeId) continue;
      if (rejected && await queueRecovery(tx, rejected)) continue;
      await tx.update(flowRuns).set({
        status: instagramOutcome === "uncertain" ? "uncertain" : "failed", updatedAt: now,
      }).where(and(eq(flowRuns.id, runId), eq(flowRuns.nodeId, nodeId), eq(flowRuns.status, "queued")));
    }
    return rows;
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
  const missed = and(
    eq(posts.channel, "instagram"),
    eq(posts.retryCount, 0),
    lte(posts.holdAfter, sql`statement_timestamp()`),
  );
  const [post] = await db
    .update(posts)
    .set({
      status: sql`case when ${missed} then 'held' else 'preparing' end`,
      revision: sql`${posts.revision} + 1`,
      updatedAt: new Date(),
      retryAt: null,
      error: sql`case when ${missed} then ${missedScheduleReason} else null end`,
    })
    .where(and(eq(posts.id, id), scheduled, lte(due, new Date().toISOString())))
    .returning();
  if (!post || post.status === "held") return;
  const revision = and(eq(posts.id, id), eq(posts.revision, post.revision))!;
  const preparing = and(revision, eq(posts.status, "preparing"))!;
  const claim = and(revision, inProgress)!;
  const accountId = post.accountId!;
  let preparation;
  try {
    const workspace = post.workspaceId
      ? await getWorkspace(post.workspaceId)
      : await ensureLegacyWorkspace();
    if (!workspace) throw new InputError("Workspace unavailable for this delivery.");
    preparation = await withAccountLock(accountId, async () => {
      const account = await activeWorkspaceAccount(workspace, accountId, post.channel);
      const [current] = await db.select({ missed: sql<boolean | null>`${missed}` }).from(posts).where(preparing);
      if (!current) return;
      // Preparation has not started if waiting for this account exhausted the window.
      if (current.missed) {
        await db.update(posts).set({
          status: "held", error: missedScheduleReason, updatedAt: new Date(),
        }).where(preparing);
        return;
      }
      return { ready: preparePublication(post, account) };
    });
    if (!preparation) return;
  } catch (error) {
    const detail = error instanceof InputError
      ? error.message
      : "Could not load account credentials. Check the database and ACCOUNT_KEY or reconnect.";
    return persistOutcome(id, () => failDelivery(preparing, detail, undefined, !!post.runId));
  }
  let dispatched = false;
  let instagramContainerId: string | undefined;
  let remoteId: string;
  let permalink: string | undefined;
  let processing = false;
  try {
    const send = await preparation.ready;
    if (!send) return;
    instagramContainerId = send.instagramContainerId;
    const started = await withAccountLock(accountId, async () => {
      const now = new Date();
      const reply = post.kind === "private" || post.kind === "reply";
      const markSending = (tx: Pick<typeof db, "update">) => tx
        .update(posts)
        .set({
          status: "sending", updatedAt: now, replyStartedAt: reply ? now : undefined,
          instagramContainerId,
          instagramPublishStartedAt: instagramContainerId ? now : undefined,
          instagramContainerStatus: instagramContainerId ? "FINISHED" : undefined,
        })
        .where(preparing)
        .returning({ id: posts.id });
      const current = reply
        ? await db.transaction(async (tx) => {
            const deferred = await deferReply(tx, post, preparing, now);
            if (deferred === true) return;
            const target = post.runId ? await flowRecipient(tx, post, preparing, now) : { participantId: undefined };
            if (target && (await markSending(tx)).length) {
              if (post.replyStartedAt) await retainPreviousStart(tx, post);
              if (deferred) await deferred();
              return target;
            }
          })
        : (await markSending(db)).length ? { participantId: undefined } : undefined;
      // Start the request inside the lock, release it before waiting for the provider.
      if (current) return { response: send(current.participantId) };
    });
    if (!started) return;
    dispatched = true;
    const receipt = await started.response;
    remoteId = typeof receipt === "string" ? receipt : receipt.id;
    permalink = typeof receipt === "string" ? undefined : receipt.url;
    processing = post.channel === "youtube" && typeof receipt === "object" && "processing" in receipt && receipt.processing === true;
    if (instagramContainerId && !/^\d{1,50}$/.test(remoteId))
      throw new InputError("Delivery uncertain. Check Instagram before reposting.");
  } catch (error) {
    if (error instanceof RetryableError && post.nodeId !== reminderNode && post.retryCount < backoff.length) {
      const delay = Math.max(backoff[post.retryCount], error.retryAfterMs);
      const retryAt = new Date(Date.now() + delay);
      if (Number.isFinite(+retryAt)) {
        const instagramDispatched = dispatched && !!instagramContainerId;
        const retry = (tx: Pick<typeof db, "update"> = db) => tx
          .update(posts)
          .set({
            status: "scheduled",
            retryCount: post.retryCount + 1,
            retryAt,
            updatedAt: new Date(),
            error: error.message,
            // The provider definitively refused this request before a safe retry.
            instagramContainerId: instagramDispatched ? null : undefined,
            instagramPublishStartedAt: instagramDispatched ? null : undefined,
            instagramContainerStatus: instagramDispatched ? null : undefined,
          })
          .where(and(claim, instagramDispatched ? and(
            eq(posts.instagramDispatchDisconnected, false),
            exists(db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.id, accountId), activeCredential()))),
          ) : undefined))
          .returning({ id: posts.id });
        if (post.runId) return persistOutcome(id, () => withAccountLock(accountId, () => db.transaction(async (tx) => {
          if (await eligibleRun(tx, post, claim, retryAt)) await retry(tx);
        })));
        return persistOutcome(id, () => instagramDispatched
          ? withAccountLock(accountId, async () => {
              if ((await retry()).length) return;
              await db.update(posts).set({
                status: "cancelled", updatedAt: new Date(), holdAfter: null, retryAt: null,
                instagramContainerStatus: "REJECTED", instagramReconcileAt: null,
                error: "Instagram rejected this delivery. The account disconnected or its credentials expired before retry.",
              }).where(claim);
            })
          : retry());
      }
    }
    const uncertainFlow = post.runId && dispatched &&
      !(error instanceof ProviderRejectedError || error instanceof RetryableError);
    const detail =
      error instanceof InputError && !uncertainFlow
        ? error.message
        : dispatched
          ? "Delivery uncertain. Check the platform before reposting."
          : "Could not prepare delivery. Check the database and media before retrying.";
    const instagramOutcome = uncertainFlow ? "uncertain" : dispatched && instagramContainerId
      ? error instanceof ProviderRejectedError || error instanceof RetryableError ? "rejected" : "uncertain"
      : undefined;
    if (dispatched && post.runId && post.kind === "private" && post.commentId &&
      error instanceof RecipientRejectedError && instagramSimulation())
      return persistOutcome(id, () => withAccountLock(accountId, () => failDelivery(claim, detail, undefined, true, post)));
    return persistOutcome(id, () => failDelivery(claim, detail, instagramOutcome, !!post.runId));
  }
  if (processing) {
    await persistOutcome(id, () => db.update(posts).set({
      remoteId, permalink, retryAt: new Date(), updatedAt: new Date(),
      error: "YouTube accepted the upload and is processing the video.",
    }).where(and(revision, eq(posts.status, "sending"))));
    return;
  }
  const save = () => saveReceipt(revision, remoteId, { ...post, instagramContainerId: instagramContainerId ?? null }, false, permalink);
  // Disconnect and creation of a rule or reply must observe each other.
  await persistOutcome(id, () => post.runId || post.automation || post.publicReplyAfterDm || instagramContainerId
    ? withAccountLock(accountId, save) : save());
  await markHandled(post).catch(() => undefined);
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

async function saveReceipt(revision: SQL, remoteId: string, post: Post, recovering = false, permalink?: string) {
  const { automation, publicReplyAfterDm, commentId, requestId, ruleId, sourceMediaId, r2Media, r2UploadExpiresAt } = post;
  const now = new Date();
  // A still-valid PUT could recreate the media after deletion.
  const r2CleanupAt = r2Media?.length && r2UploadExpiresAt
    ? new Date(Math.max(+now, +r2UploadExpiresAt + 60_000))
    : undefined;
  const publish = (tx: Pick<typeof db, "update">) => tx
    .update(posts)
    .set({
      status: "published", remoteId, permalink, updatedAt: now, r2CleanupAt, error: null,
      instagramContainerStatus: post.instagramContainerId ? "PUBLISHED" : undefined,
      instagramReconcileAt: null,
    })
    .where(and(
      revision,
      recovering || post.instagramContainerId
        ? inArray(posts.status, ["sending", "failed"])
        : eq(posts.status, "sending"),
      post.instagramContainerId ? eq(posts.instagramContainerId, post.instagramContainerId) : undefined,
    ))
    .returning({ accountId: posts.accountId, instagramDispatchDisconnected: posts.instagramDispatchDisconnected });
  // Follow-up work is only eligible when the receipt commits.
  const [published] = post.runId || automation || publicReplyAfterDm || post.instagramContainerId
    ? await db.transaction(async (tx) => {
        const rows = await publish(tx);
        const accountId = rows[0]?.accountId;
        if (accountId && post.runId && !await advanceAfterReceipt(tx, post)) return rows;
        if (accountId && post.instagramContainerId && !automation) await bindNextPost(tx, post.id, remoteId);
        if (accountId && automation?.flowVersionId) {
          await bindAttachment(tx, post, rows[0].instagramDispatchDisconnected);
        } else if (accountId && automation) {
          const { keyword, trigger, reply, publicReplies, dm } = automation;
          const [active] = await tx.select({ id: accounts.id }).from(accounts)
            .where(and(eq(accounts.id, accountId), activeCredential()));
          await tx.insert(rules).values({
            accountId,
            workspaceId: post.workspaceId,
            keyword: ruleKeyword(keyword, trigger),
            trigger,
            reply,
            publicReplies,
            dm,
            enabled: !!active && !rows[0].instagramDispatchDisconnected,
            mediaId: remoteId,
          });
        }
        if (accountId && post.kind === "private" && publicReplyAfterDm && commentId && requestId) {
          if (!post.runId && (await directEligibility(tx, accountId, commentId)).error) return rows;
          await tx.insert(posts).values({
            accountId,
            workspaceId: post.workspaceId,
            channel: "instagram",
            kind: "reply",
            body: publicReplyAfterDm,
            runId: post.runId, nodeId: post.nodeId,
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
  // A late receipt can confirm a failed Instagram post, but never reverses cancellation.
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

const needsRecovery = sql`not (${posts.channel} = 'youtube' and ${posts.status} = 'sending' and ${posts.remoteId} is not null and ${posts.retryAt} is not null)`;

export async function recoverStaleDeliveries() {
  // After a crash the provider might already have accepted the request.
  const [oldest] = await db
    .select({ updatedAt: posts.updatedAt, status: posts.status })
    .from(posts)
    .where(and(inProgress, needsRecovery, notInArray(posts.id, [...pendingWrites])))
    .orderBy(asc(posts.updatedAt))
    .limit(1);
  if (!oldest) return;
  const cutoff = new Date(Date.now() - recoveryWindow);
  if (oldest.updatedAt > cutoff) return +oldest.updatedAt - +cutoff;
  const stale = and(needsRecovery, eq(posts.status, oldest.status), lte(posts.updatedAt, cutoff), notInArray(posts.id, [...pendingWrites]))!;
  // A flow request starts only after sending commits. Reclaim abandoned preparation with a new revision.
  if (oldest.status === "preparing") {
    await db.update(posts).set({ status: "scheduled", updatedAt: new Date() })
      .where(and(stale, isNotNull(posts.runId)));
  }
  await failDelivery(
    stale,
    oldest.status === "preparing"
      ? "Preparation stopped before publishing. Review the account and media before retrying."
      : "Delivery interrupted. Check the platform before reposting.",
    oldest.status === "sending" ? "uncertain" : undefined,
  );
  return 0;
}

type InstagramPublishReview = { id: string; accountId: string; revision: number };
const instagramPublication = and(eq(posts.channel, "instagram"), inArray(posts.kind, ["image", "video", "carousel"]));
const instagramUnconfirmed = and(instagramPublication, eq(posts.status, "failed"));

export async function reconcileInstagramPublish({ id, accountId, revision }: InstagramPublishReview) {
  const review = and(eq(posts.id, id), eq(posts.accountId, accountId), eq(posts.revision, revision),
    instagramPublication, inArray(posts.status, ["failed", "published"]))!;
  const [post] = await db.select().from(posts).where(review);
  if (!post) throw new InputError("Review the Instagram post and its revision before checking publication.");
  if (post.status === "published") return post;
  if (post.remoteId && /^\d{1,50}$/.test(post.remoteId)) {
    const receipt = post.remoteId;
    await withAccountLock(accountId, () => saveReceipt(review, receipt, post, true));
  } else {
    if (!post.instagramContainerId) throw new InputError("No Instagram publication attempt is available to check.");
    if (post.instagramContainerStatus === "REJECTED" || post.instagramContainerStatus === "ERROR" ||
        post.instagramContainerStatus === "EXPIRED") return post;
    const workspace = post.workspaceId
      ? await getWorkspace(post.workspaceId)
      : await ensureLegacyWorkspace();
    if (!workspace) throw new InputError("Workspace unavailable for this delivery.");
    const account = await activeWorkspaceAccount(workspace, accountId, "instagram");
    const status = await readInstagramContainerStatus(post.instagramContainerId, account);
    const terminal = status === "PUBLISHED" || status === "ERROR" || status === "EXPIRED";
    const error = status === "PUBLISHED"
      ? "Delivery uncertain. Instagram says it published, but did not provide a media ID. Check Instagram before reposting."
      : status === "ERROR" || status === "EXPIRED"
        ? "Instagram reports that the container " + (status === "ERROR" ? "failed" : "expired before publishing") + "."
        : "Delivery uncertain. Instagram has not confirmed publication. Check Instagram before reposting.";
    await db.update(posts).set({
      error, instagramContainerStatus: status,
      instagramReconcileAt: !terminal && Date.now() < +post.updatedAt + reconciliationWindow
        ? new Date(Date.now() + reconciliationInterval) : null,
    }).where(and(
      review, instagramUnconfirmed, isNull(posts.remoteId), eq(posts.instagramContainerId, post.instagramContainerId),
      post.instagramContainerStatus ? eq(posts.instagramContainerStatus, post.instagramContainerStatus) : isNull(posts.instagramContainerStatus),
    ));
  }
  const [current] = await db.select().from(posts).where(review);
  if (!current) throw new InputError("Post changed while checking Instagram. Refresh the post first.");
  return current;
}

export async function nextInstagramReconciliation() {
  const [post] = await db.select({
    id: posts.id, accountId: posts.accountId, revision: posts.revision, at: posts.instagramReconcileAt,
    failedAt: posts.updatedAt,
  }).from(posts).where(and(instagramUnconfirmed, isNotNull(posts.instagramReconcileAt)))
    .orderBy(asc(posts.instagramReconcileAt)).limit(1);
  if (post?.accountId && post.at) return { ...post, accountId: post.accountId, at: post.at };
}

export async function checkInstagramReconciliation(job: NonNullable<Awaited<ReturnType<typeof nextInstagramReconciliation>>>) {
  try {
    await reconcileInstagramPublish(job);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    const now = new Date();
    await db.update(posts).set({
      instagramReconcileAt: +now < +job.failedAt + reconciliationWindow
        ? new Date(+now + reconciliationInterval) : null,
    }).where(and(instagramUnconfirmed, eq(posts.id, job.id), eq(posts.revision, job.revision),
      lte(posts.instagramReconcileAt, now)));
  }
}

const processingYoutube = and(eq(posts.channel, "youtube"), eq(posts.status, "sending"),
  isNotNull(posts.remoteId), isNotNull(posts.retryAt));

export async function nextYoutubeReconciliation() {
  const [post] = await db.select().from(posts).where(processingYoutube).orderBy(asc(posts.retryAt)).limit(1);
  if (post?.retryAt && post.remoteId && post.accountId)
    return { id: post.id, revision: post.revision, accountId: post.accountId, remoteId: post.remoteId,
      at: post.retryAt, visibility: post.providerOptions?.privacyStatus };
}

export async function checkYoutubeReconciliation(job: NonNullable<Awaited<ReturnType<typeof nextYoutubeReconciliation>>>) {
  const target = and(processingYoutube, eq(posts.id, job.id), eq(posts.revision, job.revision), eq(posts.retryAt, job.at));
  const later = new Date(Date.now() + reconciliationInterval);
  let outcome: "published" | "failed" | "processing";
  try {
    const account = await activeAccount(job.accountId, "youtube");
    outcome = await youtubeProcessing(account.token, job.remoteId, job.visibility ?? "");
  } catch {
    await db.update(posts).set({ retryAt: later, error: "YouTube status could not be checked. Verify account access." }).where(target);
    return;
  }
  if (outcome === "processing") {
    await db.update(posts).set({ retryAt: later }).where(target);
  } else {
    await db.update(posts).set({ status: outcome, updatedAt: new Date(), retryAt: null,
      error: outcome === "failed" ? "YouTube rejected the upload or its visibility differs from the draft." : null }).where(target);
  }
}
