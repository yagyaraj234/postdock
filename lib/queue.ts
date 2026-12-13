import { asc } from "drizzle-orm";
import { db } from "./db";
import { posts } from "./schema";
import { deliver as deliverPost, due, recoverStaleDeliveries, scheduled } from "./delivery";

// Next.js can load instrumentation and request handlers from separate bundles.
type Queue = {
  timer?: NodeJS.Timeout;
  running?: Promise<void>;
  stopping: boolean;
  again: boolean;
  retryAfter: number;
  active: Set<Promise<void>>;
};
const runtime = globalThis as typeof globalThis & { postdockQueue?: Queue };
const queue: Queue = (runtime.postdockQueue ??= {
  stopping: false,
  again: false,
  retryAfter: 0,
  active: new Set(),
});

export const isStopping = () => queue.stopping;

export async function deliver(id: string) {
  if (!queue.stopping) await deliverPost(id);
}

export function drain() {
  queue.stopping = true;
  clearTimeout(queue.timer);
  return Promise.allSettled([queue.running, ...queue.active]);
}

// Wake on changes and deadlines so an idle Neon compute can suspend.
export function wake() {
  if (queue.stopping) return;
  if (queue.running) {
    queue.again = true;
    return;
  }
  clearTimeout(queue.timer);
  queue.timer = setTimeout(run, Math.max(25, queue.retryAfter - Date.now())).unref();
}

function backOffAfterError() {
  console.error("Postdock queue unavailable. Retrying in 30 seconds.");
  queue.retryAfter = Date.now() + 30_000;
}

function run() {
  if (!queue.stopping) queue.running = scan();
}

async function scan() {
  let delay: number | undefined;
  try {
    delay = await recoverStaleDeliveries();
    const free = 4 - queue.active.size;
    if (!free || queue.stopping) return;
    const batch = await db
      .select({ id: posts.id, time: due })
      .from(posts)
      .where(scheduled)
      .orderBy(asc(due))
      .limit(free);
    for (const { id, time } of batch) {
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
      queue.active.add(task);
    }
  } catch {
    backOffAfterError();
    queue.again = true;
  } finally {
    queue.running = undefined;
    if (queue.again) {
      queue.again = false;
      wake();
    } else if (delay !== undefined && !queue.stopping) queue.timer = setTimeout(run, delay).unref();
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
