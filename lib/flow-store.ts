import { adConversions, listAds, verifyAd } from "./flow-ads";
import { exportHistory } from "./flow-exports";
import { checkTrackedLength } from "./flow-clicks";
import { createHash } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { instagramSimulation, requireAccount, requireInstagramCapabilities, verifyInstagramMedia } from "./accounts";
import { managePacing } from "./flow-pacing";
import { listStories, requireStorySupport, storyIssues, verifyStory } from "./flow-story";
import { recoverComments } from "./flow-recovery";
import { flowReport, reportFilters } from "./flow-report";
import { outcomes } from "./flow-outcomes";
import { nextMediaId, resolvePermalink } from "./flow-target";
import { checkDraftMedia, requireRichMedia } from "./flow-rich";
import { copiedDraft } from "./flow-library";
import { db } from "./db";
import { flowSchema, inboxTarget, validateFlow, type Flow } from "./flow";
import { flowRuns, flows, flowVersions, posts } from "./schema";
import { InputError } from "./security";

export const pacingSchema = z.strictObject({
  hourlyLimit: z.int().min(0).max(100000),
  publicHourlyLimit: z.int().min(0).max(100000),
  delaySeconds: z.int().min(0).max(86400),
  cooldownSeconds: z.int().min(0).max(86400),
  markRead: z.boolean(),
});
export type Pacing = z.infer<typeof pacingSchema>;

export const flowCommand = z.strictObject({
  accountId: z.uuid().toLowerCase(),
  action: z.enum(["list", "save", "publish", "pause", "resume", "copy", "review", "archive", "restore", "outcomes", "ads", "stories", "pacing", "setPacing", "preview_misses", "recover_misses", "report", "exports"]),
  pacing: pacingSchema.optional(),
  confirmation: z.string().min(1).max(32768).optional(),
  mediaId: z.string().regex(/^\d+$/).max(64).optional(),
  ...reportFilters.omit({ mediaId: true }).shape,
  id: z.uuid().optional(),
  destinationId: z.uuid().toLowerCase().optional(),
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
    pending: sql<{ id: string; title: string }[]>`coalesce((
      select jsonb_agg(jsonb_build_object('id', ${posts.id}, 'title', left(${posts.body}, 80)) order by ${posts.scheduledAt})
      from ${posts} join ${flowVersions} on ${posts.automation}->>'flowVersionId' = ${flowVersions.id}::text
      where ${flowVersions.flowId} = ${flows.id} and ${posts.accountId} = ${flows.accountId}
      and ${posts.status} in ('scheduled', 'preparing', 'sending') and ${posts.automation}->>'state' = 'pending'
    ), '[]'::jsonb)`,
    lastActivity: sql`greatest(${flows.updatedAt}, (select max(${flowRuns.updatedAt}) from ${flowRuns}
      join ${flowVersions} on ${flowVersions.id} = ${flowRuns.versionId}
      where ${flowVersions.flowId} = ${flows.id}))`.mapWith(flows.updatedAt),
    copyReviewedRevision: flows.copyReviewedRevision,
    nextMediaId, draft: flows.draft, activeVersionId: flows.activeVersionId, active: flowVersions.flow,
    enabled: flows.enabled, archivedAt: flows.archivedAt, updatedAt: flows.updatedAt,
  }).from(flows).leftJoin(flowVersions, eq(flows.activeVersionId, flowVersions.id))
    .where(and(isNull(flows.faq), eq(flows.accountId, accountId), id ? eq(flows.id, id) : undefined))
    .orderBy(desc(flows.updatedAt));
}
export type StoredFlow = Awaited<ReturnType<typeof listFlows>>[number];

// A start holds the share lock through its run insert, serializing against pause and publication.
export function publishedFlows(accountId: string, tx: Reader = db, occurredAt?: Date) {
  return tx.select({
    id: flows.id, versionId: flowVersions.id, name: flows.name, flow: flowVersions.flow,
    nextMediaId, createdAt: flowVersions.createdAt,
  }).from(flows).innerJoin(flowVersions, eq(flows.activeVersionId, flowVersions.id))
    .where(and(isNull(flows.faq), eq(flows.accountId, accountId), eq(flows.enabled, true), isNull(flows.archivedAt),
      occurredAt ? lte(flows.enabledAt, occurredAt) : undefined))
    .orderBy(desc(flowVersions.createdAt), desc(flows.id)).for("share", { of: flows });
}

function requireDMSupport(flow: Flow) {
  if ((flow.scope.type === "dm" || flow.scope.type === "share") && !instagramSimulation())
    throw new InputError("Incoming DM and share triggers are unverified. Only simulation is available.");
}

export async function requireFlowCapabilities(flow: Flow, tx: Reader) {
  checkTrackedLength(flow);
  requireDMSupport(flow);
  if (flow.scope.type === "ad") await verifyAd(flow.accountId, flow.scope.adId, tx);
  if (flow.nodes.some(node => node.type === "question") && !instagramSimulation())
    throw new InputError("Audience questions are available in simulation only.");
  const required: Parameters<typeof requireInstagramCapabilities>[1][number][] = inboxTarget(flow.scope)
    ? ["messages", "typedReplies", "consent", "textOpener"] : ["comments", "textOpener"];
  if (flow.scope.type === "story") requireStorySupport();
  if (flow.recovery) required.push("rejection", "typedReplies", "consent");
  await requireRichMedia(flow, tx);
  if (flow.nodes.some((node) => node.type === "wait")) required.push("typedReplies", "consent");
  if (flow.nodes.some((node) => node.type === "follow")) required.push("followLookup");
  if (flow.nodes.some((node) => node.type === "follow" && node.strict)) required.push("strictPolicy");
  return requireInstagramCapabilities(flow.accountId, required, tx);
}

export async function manageFlow(input: FlowCommand) {
  const { accountId, action, id, revision, requestId, name, draft, destinationId, pacing, mediaId, confirmation, ...filters } = flowCommand.parse(input);
  if (action === "report") return { flows: [], report: await flowReport(accountId, { ...filters, mediaId }, id) };
  if (Object.keys(filters).length) throw new InputError("Use report filters only with action report.");
  if (action === "pacing" || action === "setPacing") {
    if (mediaId || confirmation || id || requestId || name || draft || destinationId || (action === "pacing" ? pacing || revision : !pacing || !revision))
      throw new InputError("Set pacing with only the reviewed profile, revision and pacing settings.");
    const result = await managePacing(accountId, revision, pacing);
    return { flows: [], pacing: result.pacing, queue: result.queue, readSupported: result.readSupported };
  }
  if (pacing) throw new InputError("Use setPacing for reply settings.");
  if (action === "preview_misses" || action === "recover_misses") {
    if ((action === "recover_misses") !== !!confirmation)
      throw new InputError("Preview misses first, then supply the reviewed confirmation to rerun.");
    if (!id || !revision || !mediaId || destinationId || draft || name || requestId)
      throw new InputError("Review one flow id, revision and mediaId.");
    return { flows: [], recovery: await recoverComments(accountId, id, revision, mediaId, confirmation) };
  }
  if (mediaId || confirmation) throw new InputError("Use mediaId and confirmation only for missed comments.");
  if (action === "ads") return { flows: [], ads: await listAds(accountId), conversions: await adConversions(accountId) };
  if (action === "exports") return { flows: [], exports: await exportHistory(accountId) };
  if (action === "stories") return { flows: [], stories: await listStories(accountId), issues: await storyIssues(accountId) };
  if (action === "save" && draft?.accountId === accountId) await checkDraftMedia(draft);
  if (action === "outcomes") return { flows: [], outcomes: await outcomes(accountId, id) };
  if (action === "list") return { flows: await listFlows(accountId) };
  if (draft?.scope.type === "permalink") draft.scope.permalink = draft.scope.permalink.split(/[?#]/, 1)[0];
  const stale = "Stale flow revision. Reload and review.";
  if (destinationId && action !== "copy") throw new InputError("Use destinationId only for a copy.");
  if (action !== "save" && action !== "copy" && (!id || !revision || requestId || draft || name))
    throw new InputError("Supply only the reviewed id and revision.");
  let resolved: Flow["scope"] | undefined;
  if (action === "publish" || action === "resume" || action === "review") {
    // Keep provider I/O outside database locks. The transaction checks this revision again.
    const [current] = await listFlows(accountId, db, id);
    if (!current || current.revision !== revision || current.archivedAt) throw new InputError(stale);
    if (action === "publish" && current.copyReviewedRevision === 0)
      throw new InputError("Review the copied target and links before publishing.");
    if (action === "review" && (current.copyReviewedRevision !== 0 || ["profile", "unset"].includes(current.draft.scope.type)))
      throw new InputError("Choose a new post target for this copy.");
    const flow = action === "resume" ? current.active : current.draft;
    if (!flow) throw new InputError("Publish a version before resuming.");
    const [issue] = validateFlow(flow, accountId);
    if (issue) throw new InputError([issue.nodeId, issue.message].filter(Boolean).join(" — "));
    requireDMSupport(flow);
    if (action === "review" && flow.scope.type === "ad") await verifyAd(accountId, flow.scope.adId);
    if (flow.scope.type === "story") await verifyStory(accountId, flow.scope.storyId);
    if (flow.scope.type === "permalink") resolved = await resolvePermalink(accountId, flow.scope.permalink);
    if (flow.scope.type === "media" || flow.scope.type === "share") await verifyInstagramMedia(accountId, flow.scope.mediaId);
  }
  return db.transaction(async (tx) => {
    await requireAccount(accountId, "instagram", tx, { allowInactive: true });
    const changed = { revision: sql`${flows.revision} + 1`, updatedAt: new Date() };
    const target = and(isNull(flows.faq), eq(flows.accountId, accountId), id ? eq(flows.id, id) : undefined,
      revision ? eq(flows.revision, revision) : undefined,
      action === "restore" ? isNotNull(flows.archivedAt) : isNull(flows.archivedAt));
    if (action === "copy" || (action === "save" && !id)) {
      if (!name || !requestId) throw new InputError("Use a name and fresh requestId for a new flow.");
      const destination = destinationId ?? accountId;
      const identity = action === "copy" ? [accountId, id, revision, destination, name] : [accountId, name, draft];
      const requestHash = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
      const retry = () => tx.select({ id: flows.id }).from(flows)
        .where(and(eq(flows.accountId, destination), eq(flows.requestId, requestId), eq(flows.requestHash, requestHash)));
      let template = draft;
      if (action === "copy") {
        if (!destinationId || !id || !revision || draft)
          throw new InputError("Supply the source id, revision and destinationId.");
        await requireAccount(destinationId, "instagram", tx);
        const [source] = await tx.select({ draft: flows.draft }).from(flows).where(target).for("share");
        if (!source) {
          const [original] = await retry();
          if (!original) throw new InputError(stale);
          return { flows: await listFlows(destination, tx, original.id) };
        }
        template = copiedDraft(source.draft, destinationId);
      } else if (revision) throw new InputError("Omit revision for a new flow.");
      if (!template || template.accountId !== destination) throw new InputError("Provide a draft for this account.");
      const [created] = await tx.insert(flows).values({
        accountId: destination, name, draft: template, requestId, requestHash,
        copyReviewedRevision: action === "copy" ? 0 : null,
      }).onConflictDoNothing({ target: flows.requestId }).returning({ id: flows.id });
      const original = created ?? (await retry())[0];
      if (!original) throw new InputError("This request ID belongs to a different flow.");
      return { flows: await listFlows(destination, tx, original.id) };
    }
    if (action === "save") {
      if (!name || !draft || draft.accountId !== accountId)
        throw new InputError("Provide a name and a draft for this account.");
      if (!revision || requestId) throw new InputError("Edit with id and revision only.");
      const [saved] = await tx.update(flows).set({
        ...changed, name, draft,
        copyReviewedRevision: sql`case when ${flows.copyReviewedRevision} is not null then 0 end`,
      }).where(target).returning({ id: flows.id });
      if (!saved) throw new InputError(stale);
    } else {
      if (!id || !revision) throw new InputError(stale);
      const [current] = await tx.select({ draft: flows.draft, enabled: flows.enabled, active: flowVersions.flow })
        .from(flows).leftJoin(flowVersions, eq(flows.activeVersionId, flowVersions.id))
        .where(target).for("update", { of: flows });
      if (!current) throw new InputError(stale);
      if (action === "archive" || action === "restore") {
        await tx.update(flows).set({
          ...changed, enabled: false, enabledAt: null, archivedAt: action === "archive" ? new Date() : null,
        }).where(target);
      } else if (action === "review") {
        await tx.update(flows).set({ ...changed, copyReviewedRevision: revision }).where(target);
      } else if (action === "pause") {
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
