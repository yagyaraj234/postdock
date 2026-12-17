import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { followCheckLimit } from "./flow";
import { flowRuns, flowVersions } from "./schema";

export async function outcomes(accountId: string, flowId?: string) {
  const runs = await db.select({
    flowId: flowVersions.flowId, versionId: flowRuns.versionId, nodeId: flowRuns.nodeId,
    status: flowRuns.status, expiresAt: flowRuns.expiresAt,
    follow: sql<string | null>`${flowRuns.state}->>'follow'`,
    checks: sql<number>`coalesce((${flowRuns.state}->>'checks')::int, 0)`,
  }).from(flowRuns).innerJoin(flowVersions, eq(flowRuns.versionId, flowVersions.id))
    .where(and(eq(flowRuns.accountId, accountId), flowId ? eq(flowVersions.flowId, flowId) : undefined))
    .orderBy(desc(flowRuns.updatedAt)).limit(100);
  return runs.map(({ expiresAt, ...run }) => {
    const expired = ["waiting", "queued"].includes(run.status) && +expiresAt <= Date.now();
    const status = expired ? "expired" : run.status;
    const reason = status === "expired" ? "Messaging window expired."
      : run.follow === "unsupported" ? "Instagram follow lookup or policy clearance unavailable."
      : run.checks >= followCheckLimit && status === "waiting" ? "Follow check limit reached."
      : run.follow === "unknown" ? "Follow status unknown."
      : run.follow === "no" ? "Not following."
      : run.follow === "yes" ? "Following confirmed." : null;
    return { ...run, status, reason };
  });
}
