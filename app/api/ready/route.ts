import { once } from "node:events";
import { db } from "../../../lib/db";
import { isStopping } from "../../../lib/queue";

async function checkDatabase() {
  const signal = AbortSignal.timeout(2000);
  // Cancellation can itself wait on the network. Bound the HTTP response independently.
  return Promise.race([
    db.$client`select id from posts limit 0`.signal(signal).then(
      () => true,
      () => false,
    ),
    once(signal, "abort").then(() => false),
  ]);
}

let probe: Promise<boolean> | undefined;
function probeOnce() {
  if (!probe) {
    probe = checkDatabase().finally(() => {
      probe = undefined;
    });
  }
  return probe;
}

export async function GET() {
  const ready = !isStopping() && (await probeOnce());
  return new Response(null, {
    status: ready && !isStopping() ? 204 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
