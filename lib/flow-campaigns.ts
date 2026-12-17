import { createHmac, randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { instagramSimulation, requireAccount, requireInstagramCapabilities } from "./accounts";
import { db } from "./db";
import { audienceMembers, contactLabel } from "./flow-audience";
import { optedOut, suppressionId, type Run, type FlowTransaction } from "./flow-inbound";
import { flowEvents, flowRuns, posts, type Post } from "./schema";
import { equal, InputError } from "./security";

const draft = z.strictObject({
  accountId: z.uuid(), segmentId: z.uuid(), body: z.string().trim().min(1).max(1000),
  scheduledAt: z.iso.datetime({ offset: true }),
  zone: z.string().min(1).max(100).refine(zone => {
    try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; }
  }),
});
const command = z.discriminatedUnion("action", [
  z.strictObject({ accountId: z.uuid(), action: z.literal("list") }),
  z.strictObject({ accountId: z.uuid(), action: z.literal("cancel"), id: z.string().startsWith(":campaign:").max(60),
    revision: z.string().length(64) }),
  draft.extend({ action: z.literal("preview") }),
  draft.extend({ action: z.literal("schedule"), id: z.uuid(), revision: z.string().length(64) }),
]);
export type CampaignCommand = z.infer<typeof command>;

async function audience(tx: FlowTransaction, accountId: string, segmentId: string) {
  const members = [...new Set(await audienceMembers(tx, accountId, segmentId))].sort();
  if (members.length > 100) throw new InputError("Choose a segment with at most 100 contacts.");
  // Membership alone never authorizes a DM. Require a consumed inbound response on this profile.
  const stops = await tx.select({ id: flowEvents.eventId }).from(flowEvents).where(and(
    eq(flowEvents.accountId, accountId), inArray(flowEvents.eventId, members.map(id => suppressionId(accountId, id))),
  ));
  const now = new Date();
  const responses = await tx.selectDistinctOn([flowRuns.participantId], {
    participant: flowRuns.participantId, runId: flowRuns.id, expiry: flowEvents.expiresAt, deadline: flowRuns.expiresAt,
  }).from(flowRuns).innerJoin(flowEvents, eq(flowEvents.runId, flowRuns.id)).where(and(
    eq(flowRuns.accountId, accountId), eq(flowEvents.accountId, accountId),
    inArray(flowRuns.participantId, members), eq(flowEvents.kind, "response"),
    inArray(flowRuns.status, ["completed", "waiting"]), gt(flowRuns.expiresAt, now), gt(flowEvents.expiresAt, now),
  )).orderBy(flowRuns.participantId, desc(flowEvents.expiresAt), flowRuns.id);
  return members.map(participant => {
    const response = responses.find(r => r.participant === participant);
    const stopped = stops.some(stop => stop.id === suppressionId(accountId, participant));
    const reason = stopped ? "Opted out" : response?.expiry ? "Included" : "Window closed";
    return { label: contactLabel(accountId, participant), reason, runId: response?.runId,
      expiresAt: response?.expiry && Math.min(+response.expiry, +response.deadline) };
  });
}

function summaries(tx: FlowTransaction, accountId: string) {
  return tx.select({
    id: flowEvents.eventId, body: posts.body, scheduledAt: posts.scheduledAt,
    segmentId: sql<string>`${flowEvents.data}->>'segmentId'`,
    revision: sql<string>`${flowEvents.data}->>'revision'`,
    cancelled: sql<boolean>`${flowEvents.data} ? 'cancelled'`,
    zone: sql<string>`${flowEvents.data}->>'zone'`,
    queued: sql<number>`count(*) filter (where ${posts.status} in ('scheduled','preparing','sending'))`.mapWith(Number),
    delivered: sql<number>`count(*) filter (where ${posts.status} = 'published' and ${posts.remoteId} is not null)`.mapWith(Number),
    skipped: sql<number>`count(*) filter (where ${posts.status} = 'cancelled')`.mapWith(Number),
    failed: sql<number>`count(*) filter (where ${posts.status} = 'failed')`.mapWith(Number),
  }).from(flowEvents).innerJoin(posts, and(eq(posts.accountId, flowEvents.accountId), eq(posts.nodeId, flowEvents.eventId)))
    .where(and(eq(flowEvents.accountId, accountId), eq(flowEvents.kind, "campaign")))
    .groupBy(flowEvents.accountId, flowEvents.eventId, posts.body, posts.scheduledAt)
    .orderBy(desc(flowEvents.createdAt));
}

export async function manageCampaign(input: CampaignCommand) {
  const request = command.parse(input);
  if (!instagramSimulation()) throw new InputError("Campaigns are available in simulation only.");
  return db.transaction(async tx => {
    const { accountId } = request;
    if (request.action === "list" || request.action === "cancel") {
      await requireAccount(accountId, "instagram", tx, { allowInactive: true });
      if (request.action === "cancel") {
        const { id, revision } = request;
        const cancelled = await tx.update(flowEvents).set({
          data: sql`${flowEvents.data} || '{"cancelled": true}'::jsonb`,
        }).where(and(eq(flowEvents.accountId, accountId), eq(flowEvents.eventId, id), eq(flowEvents.kind, "campaign"),
          sql`${flowEvents.data}->>'revision' = ${revision}`)).returning({ id: flowEvents.eventId });
        if (!cancelled.length) throw new InputError("Refresh campaigns and review again.");
        await tx.update(posts).set({ status: "cancelled", retryAt: null, error: null, updatedAt: new Date() })
          .where(and(eq(posts.accountId, accountId), eq(posts.nodeId, id), eq(posts.requestHash, revision),
            inArray(posts.status, ["scheduled", "preparing"])));
      }
      return { campaigns: await summaries(tx, accountId) };
    }
    const { segmentId, scheduledAt, zone, body } = request;
    await requireInstagramCapabilities(accountId, ["typedReplies", "consent"], tx);
    const rows = await audience(tx, accountId, segmentId);
    if (+new Date(scheduledAt) <= Date.now()) throw new InputError("Choose a future time.");
    const id = request.action === "preview" ? randomUUID() : request.id;
    const revision = createHmac("sha256", process.env.ACCOUNT_KEY!)
      .update(JSON.stringify(["campaign", id, accountId, segmentId, body, scheduledAt, zone, rows])).digest("hex");
    if (request.action === "preview") return { preview: {
      id, revision, contacts: rows.map(({ label, reason }) => ({ label, reason })),
    } };
    if (!equal(revision, request.revision)) throw new InputError("Audience changed. Preview again.");
    const eligible = rows.filter(row => row.reason === "Included");
    if (!eligible.length) throw new InputError("No contacts qualify for this campaign.");
    const nodeId = ":campaign:" + id;
    const deadlines = Object.fromEntries(eligible.map(row => [row.runId!, row.expiresAt]));
    const created = await tx.insert(flowEvents).values({
      accountId, eventId: nodeId, kind: "campaign", data: { revision, zone, segmentId, deadlines },
    }).onConflictDoNothing().returning({ id: flowEvents.eventId });
    // A repeated approval cannot recreate a cancelled or previously dispatched post.
    if (created.length) await tx.insert(posts).values(eligible.map(row => ({
      accountId, runId: row.runId, nodeId, channel: "instagram" as const, kind: "private" as const,
      body, scheduledAt: new Date(scheduledAt), status: "scheduled" as const,
      requestId: nodeId + ":" + row.label, requestHash: revision,
    })));
    return { campaigns: await summaries(tx, accountId) };
  });
}

export async function campaignEligible(tx: FlowTransaction, post: Post, run: Run, at: Date) {
  if (!instagramSimulation() || !["waiting", "completed"].includes(run.status)) return false;
  const { accountId, participantId } = run;
  const [campaign] = await tx.select({ data: flowEvents.data }).from(flowEvents).where(and(
    eq(flowEvents.accountId, accountId), eq(flowEvents.eventId, post.nodeId!), eq(flowEvents.kind, "campaign"),
  )).for("share");
  const data = campaign?.data;
  const deadline = z.record(z.uuid(), z.number()).safeParse(data?.deadlines).data?.[run.id];
  if (!deadline || data?.cancelled || data?.revision !== post.requestHash || typeof data?.segmentId !== "string") return false;
  if (await optedOut(tx, accountId, participantId)) return false;
  if (!(await audienceMembers(tx, accountId, data.segmentId)).includes(participantId)) return false;
  const [response] = await tx.select({ id: flowEvents.eventId }).from(flowEvents).where(and(
    eq(flowEvents.accountId, accountId), eq(flowEvents.runId, run.id),
    eq(flowEvents.kind, "response"), gt(flowEvents.expiresAt, at),
  )).limit(1);
  const now = Math.max(+at, Date.now());
  return !!response && deadline > now && +run.expiresAt > now;
}
