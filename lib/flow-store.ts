import { createHash } from "node:crypto";
import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { requireAccount, requireInstagramCapabilities, verifyInstagramMedia } from "./accounts";
import { resolvePermalink } from "./flow-target";
import { db } from "./db";
import { flowSchema, validateFlow, type Flow } from "./flow";
import { flows, flowVersions } from "./schema";
import { InputError } from "./security";

export const flowCommand = z.strictObject({
  accountId: z.uuid().toLowerCase(),
  action: z.enum(["list", "save", "publish", "pause", "resume"]),
  id: z.uuid().optional(),
  revision: z.int().positive().optional(),
  requestId: z.uuid().optional(),
  name: z.string().trim().min(1).max(100).optional(),
  draft: flowSchema.optional(),
});
export type FlowCommand = z.infer<typeof flowCommand>;

type Reader = Pick<typeof db, "select">;
export function listFlows(accountId: string, tx: Reader = db, id?: string) {
  return tx.select({
    id: flows.id, accountId: flows.accountId, name: flows.name, revision: flows.revision,
    draft: flows.draft, activeVersionId: flows.activeVersionId, active: flowVersions.flow,
    enabled: flows.enabled, archivedAt: flows.archivedAt, updatedAt: flows.updatedAt,
  }).from(flows).leftJoin(flowVersions, eq(flows.activeVersionId, flowVersions.id))
    .where(and(eq(flows.accountId, accountId), id ? eq(flows.id, id) : undefined))
    .orderBy(desc(flows.updatedAt));
}
export type StoredFlow = Awaited<ReturnType<typeof listFlows>>[number];

// A start holds the share lock through its run insert, serializing against pause and publication.
export function publishedFlows(accountId: string, tx: Reader = db, occurredAt?: Date) {
  return tx.select({
    id: flows.id, versionId: flowVersions.id, name: flows.name, flow: flowVersions.flow,
    createdAt: flowVersions.createdAt,
  }).from(flows).innerJoin(flowVersions, eq(flows.activeVersionId, flowVersions.id))
    .where(and(eq(flows.accountId, accountId), eq(flows.enabled, true), isNull(flows.archivedAt),
      occurredAt ? lte(flows.enabledAt, occurredAt) : undefined))
    .orderBy(desc(flowVersions.createdAt), desc(flows.id)).for("share", { of: flows });
}

export function requireFlowCapabilities(flow: Flow, tx: Reader) {
  const required: Parameters<typeof requireInstagramCapabilities>[1][number][] = ["comments", "textOpener"];
  if (flow.nodes.some((node) => node.type === "wait")) required.push("typedReplies", "consent");
  if (flow.nodes.some((node) => node.type === "follow")) required.push("followLookup");
  if (flow.nodes.some((node) => node.type === "follow" && node.strict)) required.push("strictPolicy");
  return requireInstagramCapabilities(flow.accountId, required, tx);
}

export async function manageFlow(input: FlowCommand) {
  const { accountId, action, id, revision, requestId, name, draft } = flowCommand.parse(input);
  if (action === "list") return { flows: await listFlows(accountId) };
  if (draft?.scope.type === "permalink") draft.scope.permalink = draft.scope.permalink.split(/[?#]/, 1)[0];
  const stale = "Stale flow revision. Reload and review.";
  if (action !== "save" && (!id || !revision || requestId || draft || name))
    throw new InputError("Supply only the reviewed id and revision.");
  let resolved: Flow["scope"] | undefined;
  if (action === "publish" || action === "resume") {
    // Keep provider I/O outside database locks. The transaction checks this revision again.
    const [current] = await listFlows(accountId, db, id);
    if (!current || current.revision !== revision || current.archivedAt) throw new InputError(stale);
    const flow = action === "publish" ? current.draft : current.active;
    if (!flow) throw new InputError("Publish a version before resuming.");
    const [issue] = validateFlow(flow, accountId);
    if (issue) throw new InputError([issue.nodeId, issue.message].filter(Boolean).join(" — "));
    if (flow.scope.type === "permalink") resolved = await resolvePermalink(accountId, flow.scope.permalink);
    if (flow.scope.type === "media") await verifyInstagramMedia(accountId, flow.scope.mediaId);
  }
  return db.transaction(async (tx) => {
    await requireAccount(accountId, "instagram", tx, { allowInactive: true });
    const changed = { revision: sql`${flows.revision} + 1`, updatedAt: new Date() };
    const target = and(eq(flows.accountId, accountId), id ? eq(flows.id, id) : undefined,
      revision ? eq(flows.revision, revision) : undefined, isNull(flows.archivedAt));
    if (action === "save") {
      if (!name || !draft || draft.accountId !== accountId)
        throw new InputError("Provide a name and a draft for this account.");
      if (!id) {
        if (!requestId || revision) throw new InputError("Use a fresh requestId for a new flow.");
        const requestHash = createHash("sha256").update(JSON.stringify([accountId, name, draft])).digest("hex");
        const [created] = await tx.insert(flows).values({ accountId, name, draft, requestId, requestHash })
          .onConflictDoNothing({ target: flows.requestId }).returning({ id: flows.id });
        const [original] = created ? [created] : await tx.select({ id: flows.id }).from(flows)
          .where(and(eq(flows.accountId, accountId), eq(flows.requestId, requestId), eq(flows.requestHash, requestHash)));
        if (!original) throw new InputError("This request ID belongs to a different flow.");
        return { flows: await listFlows(accountId, tx, original.id) };
      }
      if (!revision || requestId) throw new InputError("Edit with id and revision only.");
      const [saved] = await tx.update(flows).set({ ...changed, name, draft }).where(target).returning({ id: flows.id });
      if (!saved) throw new InputError(stale);
    } else {
      if (!id || !revision) throw new InputError(stale);
      const [current] = await tx.select({ draft: flows.draft, enabled: flows.enabled, active: flowVersions.flow })
        .from(flows).leftJoin(flowVersions, eq(flows.activeVersionId, flowVersions.id))
        .where(target).for("update", { of: flows });
      if (!current) throw new InputError(stale);
      if (action === "pause") {
        if (!current.active) throw new InputError("Publish a version before pausing.");
        await tx.update(flows).set({ ...changed, enabled: false }).where(target);
      } else {
        const flow = action === "publish" ? current.draft : current.active;
        if (!flow) throw new InputError("Publish a version before resuming.");
        await requireFlowCapabilities(flow, tx);
        const enabled = action === "resume" || !current.active || current.enabled;
        const [version] = action === "publish" ? await tx.insert(flowVersions)
          .values({ flowId: id, accountId, revision, flow: resolved ? { ...flow, scope: resolved } : flow }).returning({ id: flowVersions.id }) : [];
        await tx.update(flows).set({
          ...changed, activeVersionId: version?.id, enabled, enabledAt: enabled ? sql`clock_timestamp()` : null,
        }).where(target);
      }
    }
    return { flows: await listFlows(accountId, tx, id) };
  });
}
