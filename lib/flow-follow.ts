import { and, eq, sql } from "drizzle-orm";
import { activeAccount } from "./accounts";
import { db } from "./db";
import { nextNode, profilePrompt } from "./flow";
import { moveTo, type Run } from "./flow-inbound";
import { requireFlowCapabilities } from "./flow-store";
import { api, ProviderRejectedError } from "./providers";
import { InputError } from "./security";
import { accounts, flowRuns, flowVersions } from "./schema";

async function lookup(run: Run) {
  const { graph, token } = await activeAccount(run.accountId, "instagram");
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
  const result = +run.expiresAt <= Date.now() || !await supported(db) ? "unsupported"
    : await lookup(run).catch(error => error instanceof ProviderRejectedError ? "unsupported" as const : "unknown" as const);
  await db.transaction(async tx => {
    const permitted = result !== "unsupported" && await supported(tx);
    const [live] = await tx.select().from(flowRuns).where(and(pending, eq(flowRuns.id, run.id),
      eq(flowRuns.nodeId, run.nodeId))).for("update");
    if (!live) return;
    if (!permitted) {
      await tx.update(flowRuns).set({
        status: +live.expiresAt <= Date.now() ? "expired" : "waiting", updatedAt: new Date(),
        state: { ...live.state, pendingFollow: false, follow: "unsupported", checks: Number(live.state.checks) + 1 },
      }).where(eq(flowRuns.id, run.id));
      return;
    }
    const next = nextNode(flow, run.nodeId, result);
    const check = flow.nodes.find(n => n.id === run.nodeId);
    live.state = { ...live.state, checks: Number(live.state.checks) + 1, follow: result };
    if (check?.type === "follow" && check.strict && result !== "yes") {
      if (result === "no" && next?.type === "message" && !live.state.prompted) {
        const [account] = await tx.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, run.accountId));
        live.state = { ...live.state, prompted: true, promptFor: check.id };
        await moveTo(tx, live, { ...next, text: profilePrompt(next.text, account.name) });
      } else await moveTo(tx, live, check, true);
    } else await moveTo(tx, live, next);
  });
}
