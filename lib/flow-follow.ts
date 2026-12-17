import { scheduleReminder } from "./flow-reminders";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { activeAccount } from "./accounts";
import { db } from "./db";
import { nextNode, profilePrompt } from "./flow";
import { moveTo, type Run } from "./flow-inbound";
import { requireFlowCapabilities } from "./flow-store";
import { api, ProviderRejectedError } from "./providers";
import { InputError } from "./security";
import { accounts, flowRuns, flowVersions } from "./schema";

async function lookup(run: Run, attempt: SQL) {
  const { graph, token } = await activeAccount(run.accountId, "instagram");
  const [eligible] = await db.select({ expiresAt: flowRuns.expiresAt }).from(flowRuns).where(attempt).for("update");
  if (!eligible || +eligible.expiresAt <= Date.now()) return "unsupported";
  const profile = await api(graph + "/" + run.participantId + "?fields=is_user_follow_business", token);
  if (profile?.id !== run.participantId || typeof profile.is_user_follow_business !== "boolean") return "unknown";
  return profile.is_user_follow_business ? "yes" : "no";
}

// The queue serializes lookups. Revalidate after I/O so STOP and expiry always win.
const pending = and(eq(flowRuns.status, "queued"), sql`${flowRuns.state}->>'pendingFollow' = 'true'`);

export async function nextFollow() {
  const [current] = await db.select({ run: flowRuns, flow: flowVersions.flow })
    .from(flowRuns).innerJoin(flowVersions, eq(flowRuns.versionId, flowVersions.id))
    .where(pending).orderBy(flowRuns.updatedAt).limit(1);
  return current;
}

export async function checkFollow({ run, flow }: Awaited<ReturnType<typeof nextFollow>>) {
  const supported = (tx: Pick<typeof db, "select">) => requireFlowCapabilities(flow, tx).then(() => true, error => {
    if (error instanceof InputError) return false;
    throw error;
  });
  const attempt = and(pending, eq(flowRuns.id, run.id), eq(flowRuns.nodeId, run.nodeId),
    sql`${flowRuns.state}->>'checks' = ${String(run.state.checks)}`)!;
  const result = +run.expiresAt <= Date.now() || !await supported(db) ? "unsupported"
    : await lookup(run, attempt).catch(error => error instanceof ProviderRejectedError ? "unsupported" as const : "unknown" as const);
  await db.transaction(async tx => {
    const permitted = result !== "unsupported" && await supported(tx);
    const [live] = await tx.select().from(flowRuns).where(attempt).for("update");
    if (!live) return;
    const expired = +live.expiresAt <= Date.now();
    const checks = Number(live.state.checks) + 1;
    // Keep aggregate history when a retry replaces the last result or a new gate resets checks.
    const outcome = expired || !permitted ? "unsupported" : result;
    const wasNegative = live.state.lastKnownFollow === "no";
    live.state = {
      ...live.state,
      totalChecks: Number(live.state.totalChecks ?? live.state.checks) + 1,
      unknownChecks: Number(live.state.unknownChecks ?? 0) + Number(outcome === "unknown"),
      unavailableChecks: Number(live.state.unavailableChecks ?? 0) + Number(outcome === "unsupported"),
      confirmedChanges: Number(live.state.confirmedChanges ?? 0) + Number(wasNegative && outcome === "yes"),
      lastKnownFollow: outcome === "yes" || outcome === "no" ? outcome : live.state.lastKnownFollow,
    };
    if (expired || !permitted) {
      await tx.update(flowRuns).set({
        status: expired ? "expired" : "waiting", updatedAt: new Date(),
        state: { ...live.state, pendingFollow: false, follow: expired ? null : "unsupported", checks },
      }).where(eq(flowRuns.id, run.id));
      return;
    }
    const next = nextNode(flow, run.nodeId, result);
    const check = flow.nodes.find(n => n.id === run.nodeId);
    live.state = { ...live.state, checks, follow: result };
    if (check?.type === "follow" && check.strict && result !== "yes") {
      if (result === "no" && next?.type === "message" && !live.state.prompted) {
        const [account] = await tx.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, run.accountId));
        live.state = { ...live.state, prompted: true, promptFor: check.id };
        await moveTo(tx, live, { ...next, text: profilePrompt(next.text, account.name) });
      } else {
        const waiting = await moveTo(tx, live, check, true);
        await scheduleReminder(tx, waiting, flow, "incompleteFollow");
      }
    } else await moveTo(tx, live, next);
  });
}
