import { and, eq, isNull, lte, sql } from "drizzle-orm";
import { db } from "./db";
import { requireFlowCapabilities } from "./flow-store";
import { flows, flowVersions, posts, type Post } from "./schema";
import { InputError } from "./security";

type Reader = Pick<typeof db, "select">;

function available(accountId: string, tx: Reader, versionId?: string) {
  return tx.select({
    name: flows.name, flowVersionId: flowVersions.id, flow: flowVersions.flow,
    enabledAt: sql<string>`extract(epoch from ${flows.enabledAt})::text`,
  }).from(flows).innerJoin(flowVersions, eq(flows.activeVersionId, flowVersions.id))
    .where(and(eq(flows.accountId, accountId), eq(flows.enabled, true), isNull(flows.archivedAt),
      sql`${flowVersions.flow}->'scope'->>'type' = 'attachment'`,
      versionId ? eq(flowVersions.id, versionId) : undefined));
}

export function listFlowAttachments(accountId: string) {
  return available(accountId, db);
}

export async function reviewAttachment(tx: Reader, accountId: string, flowVersionId: string) {
  const [choice] = await available(accountId, tx, flowVersionId).for("share", { of: flows });
  if (!choice) throw new InputError("Review an enabled upcoming-post flow for this account.");
  await requireFlowCapabilities(choice.flow, tx);
  return { flowVersionId, enabled: true, enabledAt: choice.enabledAt, state: "pending" as const };
}

export async function bindAttachment(tx: Pick<typeof db, "select" | "update">, post: Post, disconnected: boolean) {
  const { accountId, automation } = post;
  if (!accountId || !automation?.flowVersionId) return;
  let state: "blocked" | "bound" = "blocked";
  if (!disconnected) {
    try {
      const current = await reviewAttachment(tx, accountId, automation.flowVersionId);
      if (current.enabledAt === automation.enabledAt) state = "bound";
    } catch (error) {
      // Lost eligibility must not roll back a valid publication receipt.
      if (!(error instanceof InputError)) throw error;
    }
  }
  await tx.update(posts).set({ automation: { ...automation, state } }).where(eq(posts.id, post.id));
}

export async function attachedFlows(accountId: string, tx: Reader, occurredAt?: Date) {
  const rows = await tx.select({
    id: flows.id, versionId: flowVersions.id, name: flows.name, flow: flowVersions.flow,
    createdAt: flowVersions.createdAt, mediaId: posts.remoteId,
  }).from(posts)
    .innerJoin(flowVersions, sql`${posts.automation}->>'flowVersionId' = ${flowVersions.id}::text`)
    .innerJoin(flows, eq(flowVersions.flowId, flows.id))
    .where(and(eq(posts.accountId, accountId), eq(flows.accountId, accountId), eq(posts.status, "published"),
      sql`${posts.automation}->>'state' = 'bound'`, eq(flows.enabled, true), isNull(flows.archivedAt),
      occurredAt ? lte(flows.enabledAt, occurredAt) : undefined))
    .for("share", { of: flows });
  return rows.flatMap(({ mediaId, flow, ...row }) => mediaId
    ? [{ ...row, flow: { ...flow, scope: { type: "media" as const, mediaId } } }] : []);
}
