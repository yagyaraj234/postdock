import { once } from "node:events";
import { db } from "../../../lib/db";

async function checkDatabase() {
  const signal = AbortSignal.timeout(2000);
  const check = process.env.POSTDOCK_PILOT === "1"
    ? db.$client`select w.id, u.workspace_id, s.expires_at, d.caption, c.email, c.purpose, c.code_hash, c.expires_at
        from beta_workspaces w, beta_users u, beta_sessions s, beta_drafts d, beta_codes c limit 0`
    : db.$client`select id from posts limit 0`;
  // Cancellation can itself wait on the network. Bound the HTTP response independently.
  return Promise.race([
    check.signal(signal).then(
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
  const isStopping = process.env.POSTDOCK_PILOT === "1"
    ? () => false
    : (await import("../../../lib/queue")).isStopping;
  const ready = !isStopping() && (await probeOnce());
  return new Response(null, {
    status: ready && !isStopping() ? 204 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
