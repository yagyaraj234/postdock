import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { nextNode, type FlowNode } from "./flow";
import { moveTo, optedOut } from "./flow-inbound";
import { scheduleReminder } from "./flow-reminders";
import { requireFlowCapabilities } from "./flow-store";
import { flowRuns, flowVersions } from "./schema";
import { InputError } from "./security";

export function conditionExit(node: Extract<FlowNode, { type: "condition" }>, answer?: string) {
  if (!answer) return "absent";
  const matches = answer === node.value;
  return matches === (node.operator === "equals") ? "yes" : "no";
}

export function splitExit(node: Extract<FlowNode, { type: "split" }>, accountId: string, key: string) {
  const bucket = createHash("sha256").update([accountId, node.id, key].join(":")).digest().readUInt32BE();
  return bucket / 2 ** 32 < node.a / 100 ? "a" : "b";
}

// Resume one timer per scan. The row lock and transition share a transaction with enqueue.
export async function scanDelay() {
  const deadline = sql<number>`(${flowRuns.state}->>'wakeAt')::bigint`.mapWith(Number);
  const pending = and(eq(flowRuns.status, "queued"), sql`${deadline} is not null`);
  const [due] = await db.select({ id: flowRuns.id, wakeAt: deadline, flow: flowVersions.flow })
    .from(flowRuns).innerJoin(flowVersions, eq(flowRuns.versionId, flowVersions.id))
    .where(pending).orderBy(deadline).limit(1);
  if (!due || due.wakeAt > Date.now()) return due?.wakeAt;
  await db.transaction(async tx => {
    const permitted = await requireFlowCapabilities(due.flow, tx).then(() => true, error => {
      if (error instanceof InputError) return false;
      throw error;
    });
    const [run] = await tx.select().from(flowRuns).where(and(pending, eq(flowRuns.id, due.id),
      sql`${deadline} = ${due.wakeAt}`)).for("update");
    if (!run) return;
    const expired = +run.expiresAt <= Date.now();
    if (expired || !permitted || await optedOut(tx, run.accountId, run.participantId)) {
      await tx.update(flowRuns).set({ status: expired ? "expired" : "canceled", updatedAt: new Date() })
        .where(eq(flowRuns.id, run.id));
      return;
    }
    delete run.state.wakeAt;
    const moved = await moveTo(tx, run, nextNode(due.flow, run.nodeId, "next"));
    if (moved.state.linkSentAt) await scheduleReminder(tx, moved, due.flow, "unclickedLink");
  });
  return 0;
}
