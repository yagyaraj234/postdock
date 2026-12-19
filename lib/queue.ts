import { nextSocialRulePoll, pollSocialRules } from "./social-rules";
import { scanDelay } from "./flow-branches";
import { scanExports } from "./flow-exports";
import { purgeExpiredAnswers } from "./flow-audience";
import { purgePacing } from "./flow-pacing";
import { purgeExpiredComments } from "./flow-recovery";
import { checkFollow, nextFollow } from "./flow-follow";
import { asc } from "drizzle-orm";
import { db } from "./db";
import { posts } from "./schema";
import {
  checkYoutubeReconciliation, nextYoutubeReconciliation, checkInstagramReconciliation, deliver as deliverPost, due, nextInstagramReconciliation, recoverStaleDeliveries, scheduled,
} from "./delivery";
import { cleanR2Media, nextR2Cleanup } from "./r2-cleanup";

// Next.js can load instrumentation and request handlers from separate bundles.
type Queue = {
  timer?: NodeJS.Timeout;
  timerAt: number;
  running?: Promise<void>;
  stopping: boolean;
  again: boolean;
  retryAfter: number;
  active: Map<Promise<void>, number>;
  cleanup?: { task: Promise<void>; startedAt: number };
  socialPoll?: { task: Promise<void>; startedAt: number };
  follow?: { task: Promise<void>; startedAt: number };
  reconciliation?: { task: Promise<void>; startedAt: number };
  expectedAt: number;
};
const runtime = globalThis as typeof globalThis & { postdockQueue?: Queue };
const queue: Queue = (runtime.postdockQueue ??= {
  timerAt: Infinity,
  stopping: false,
  again: false,
  retryAfter: 0,
  active: new Map(),
  expectedAt: -Infinity,
});

export const isStopping = () => queue.stopping;

// An idle queue can sleep indefinitely. Only missed deadlines or stalled work count.
export function schedulerHealthy() {
  const now = Date.now();
  return (
    !queue.stopping &&
    now - queue.expectedAt < 2 * 60_000 &&
    now - (queue.cleanup?.startedAt ?? now) < 15 * 60_000 &&
    now - (queue.socialPoll?.startedAt ?? now) < 15 * 60_000 &&
    now - (queue.follow?.startedAt ?? now) < 15 * 60_000 &&
    now - (queue.reconciliation?.startedAt ?? now) < 15 * 60_000 &&
    [...queue.active.values()].every((start) => now - start < 15 * 60_000)
  );
}

export async function deliver(id: string) {
  if (!queue.stopping) await deliverPost(id);
}

export function drain() {
  queue.stopping = true;
  clearTimeout(queue.timer);
  return Promise.allSettled([queue.running, queue.socialPoll?.task, queue.follow?.task, queue.cleanup?.task, queue.reconciliation?.task, ...queue.active.keys()]);
}

// Wake on changes and deadlines so an idle Neon compute can suspend.
export function wake() {
  if (queue.stopping) return;
  queue.expectedAt = Math.min(queue.expectedAt, Date.now());
  if (queue.running) {
    queue.again = true;
    return;
  }
  scheduleScan(25);
}

function scheduleScan(delay: number) {
  const now = Date.now();
  const at = Math.max(now + delay, queue.retryAfter);
  if (queue.timerAt >= queue.retryAfter && queue.timerAt <= at) {
    if (queue.timerAt >= now) return;
    // A clock jump or suspend can leave the wall-clock deadline behind the timer.
    clearTimeout(queue.timer);
    return run();
  }
  clearTimeout(queue.timer);
  queue.timerAt = at;
  queue.timer = setTimeout(run, at - now).unref();
}

function backOffAfterError() {
  queue.expectedAt = -Infinity;
  console.error("Postdock queue unavailable. Retrying in 30 seconds.");
  queue.retryAfter = Date.now() + 30_000;
}

function run() {
  queue.timerAt = Infinity;
  if (!queue.stopping) queue.running = scan();
}

async function scan() {
  let delay: number | undefined;
  try {
    delay = await recoverStaleDeliveries();
    const pacingExpiry = await purgePacing();
    if (pacingExpiry !== undefined) delay = Math.min(delay ?? Infinity, Math.max(0, pacingExpiry));
    const free = 4 - queue.active.size;
    if (queue.stopping) return;
    const wakeAt = await scanDelay();
    if (wakeAt !== undefined) delay = Math.min(delay ?? Infinity, Math.max(0, wakeAt - Date.now()));
    const follow = queue.follow ? undefined : await nextFollow();
    if (queue.stopping) return;
    if (follow) {
      const task = checkFollow(follow).catch(backOffAfterError).finally(() => {
        queue.follow = undefined;
        wake();
      });
      queue.follow = { task, startedAt: Date.now() };
    }
    const cleanup = queue.cleanup ? undefined : await nextR2Cleanup();
    if (queue.stopping) return;
    const [instagram, youtube] = queue.reconciliation ? [] : await Promise.all([nextInstagramReconciliation(), nextYoutubeReconciliation()]);
    const reconciliation = instagram && youtube ? (+instagram.at <= +youtube.at ? instagram : youtube) : instagram ?? youtube;
    if (queue.stopping) return;
    if (reconciliation && +reconciliation.at <= Date.now()) {
      const task = ("remoteId" in reconciliation ? checkYoutubeReconciliation(reconciliation) : checkInstagramReconciliation(reconciliation))
        .catch(backOffAfterError)
        .finally(() => {
          queue.reconciliation = undefined;
          wake();
        });
      queue.reconciliation = { task, startedAt: Date.now() };
    }
    if (cleanup && +cleanup.at <= Date.now()) {
      const task = cleanR2Media(cleanup)
        .catch(backOffAfterError)
        .finally(() => {
          queue.cleanup = undefined;
          wake();
        });
      queue.cleanup = { task, startedAt: Date.now() };
    }
    const exportDue = await scanExports();
    if (exportDue) delay = Math.min(delay ?? Infinity, Math.max(0, +exportDue - Date.now()));
    const answerExpiry = await purgeExpiredAnswers();
    if (answerExpiry) delay = Math.min(delay ?? Infinity, 2_000_000_000, Math.max(0, +answerExpiry - Date.now()));
    const batch = await db
      .select({ id: posts.id, time: due })
      .from(posts)
      .where(scheduled)
      .orderBy(asc(due))
      .limit(free + 1);
    // Peek one past capacity to detect backlog even when all slots are occupied.
    const waiting = batch[free]?.time;
    for (const { id, time } of batch.slice(0, free)) {
      if (!time) break;
      const untilDue = +time - Date.now();
      if (untilDue > 0) {
        delay = Math.min(untilDue, delay ?? 2_000_000_000);
        break;
      }
      const task = deliver(id)
        .catch(backOffAfterError)
        .finally(() => {
          queue.active.delete(task);
          wake();
        });
      queue.active.set(task, Date.now());
    }
    const socialDue = queue.socialPoll ? undefined : await nextSocialRulePoll();
    if (socialDue && !queue.stopping) {
      if (+socialDue > Date.now()) delay = Math.min(delay ?? Infinity, +socialDue-Date.now());
      else {
        const task = pollSocialRules().then(() => {}).catch(backOffAfterError).finally(() => {
          queue.socialPoll = undefined;
          wake();
        });
        queue.socialPoll = {task,startedAt:Date.now()};
      }
    }
    const expiry = await purgeExpiredComments();
    if (expiry) delay = Math.min(delay ?? Infinity, Math.max(0, +expiry - Date.now()));
    if (cleanup && !queue.cleanup)
      delay = Math.min(delay ?? Infinity, Math.max(0, +cleanup.at - Date.now()));
    if (reconciliation && !queue.reconciliation)
      delay = Math.min(delay ?? Infinity, Math.max(0, +reconciliation.at - Date.now()));
    queue.expectedAt = Math.min(waiting?.getTime() ?? Infinity, Date.now() + (delay ?? Infinity));
  } catch {
    backOffAfterError();
    queue.again = true;
  } finally {
    queue.running = undefined;
    if (queue.again) {
      queue.again = false;
      wake();
    } else if (delay !== undefined && !queue.stopping) scheduleScan(delay);
  }
}
export async function recover() {
  if (queue.stopping) return;
  try {
    await recoverStaleDeliveries();
  } finally {
    wake();
  }
}
