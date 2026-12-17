import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { legacyFlow } from "./flow";
import { attachedFlows } from "./flow-attachment";
import { publishedFlows } from "./flow-store";
import { rules } from "./schema";

export async function activeCandidates(accountId: string, tx: Pick<typeof db, "select"> = db, occurredAt?: Date) {
  const legacy = await tx.select().from(rules)
    .where(and(eq(rules.accountId, accountId), eq(rules.enabled, true)));
  return [
    ...(await publishedFlows(accountId, tx, occurredAt)).filter(item => item.flow.scope.type !== "attachment"),
    ...await attachedFlows(accountId, tx, occurredAt),
    ...legacy.map(rule => ({ id: rule.id, createdAt: rule.createdAt, flow: legacyFlow(rule), rule })),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
}
