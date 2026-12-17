import { and, count, countDistinct, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { reminderNode } from "./flow-reminders";
import { InputError } from "./security";
import { db } from "./db";
import { flowEvents, flowRuns, flowVersions, flows, posts } from "./schema";

export const reportFilters = z.strictObject({
  versionId: z.uuid().optional(),
  mediaId: z.string().regex(/^\d{1,50}$/).optional(),
  from: z.iso.date().optional(),
  through: z.iso.date().optional(),
});

export async function flowReport(accountId: string, filters: z.infer<typeof reportFilters>, id?: string) {
  const { versionId, mediaId, from, through } = reportFilters.parse(filters);
  if (from && through && from > through) throw new InputError("Start date must precede or equal end date.");
  const runs = db.$with("starts").as(db.select({
    id: flowRuns.id, state: flowRuns.state, participantId: flowRuns.participantId, versionId: flowRuns.versionId,
    mediaId: flowRuns.mediaId, createdAt: flowRuns.createdAt,
  }).from(flowRuns).innerJoin(flowVersions, eq(flowVersions.id, flowRuns.versionId)).where(and(
    eq(flowRuns.accountId, accountId), id ? eq(flowVersions.flowId, id) : undefined,
    versionId ? eq(flowRuns.versionId, versionId) : undefined,
    mediaId ? eq(flowRuns.mediaId, mediaId) : undefined,
    from ? sql`${flowRuns.createdAt} >= ${from + "T00:00:00Z"}::timestamptz` : undefined,
    through ? sql`${flowRuns.createdAt} < ${through + "T00:00:00Z"}::timestamptz + interval '24 hours'` : undefined,
  )));
  // Collapse independent receipt and inbound streams before joining to avoid multiplying counts.
  const events = db.select({
    runId: flowEvents.runId,
    response: sql<number>`count(*) filter (where ${flowEvents.kind} = 'response')`.as("responded"),
    click: sql<boolean>`bool_or(${flowEvents.kind} = 'click')`.as("clicked"),
  }).from(flowEvents).innerJoin(runs, eq(flowEvents.runId, runs.id)).where(and(eq(flowEvents.accountId, accountId), inArray(flowEvents.kind, ["click", "response"])))
    .groupBy(flowEvents.runId).as("events");
  const receipts = db.select({
    runId: posts.runId,
    opener: sql<boolean>`bool_or(${posts.nodeId} = ${flowVersions.flow}->>'entry')`.as("opener"),
    reminders: sql<number>`count(*) filter (where ${posts.nodeId} = ${reminderNode})`.as("reminders"),
    links: sql<number>`sum(coalesce(jsonb_array_length(node->'links'), 0))`.as("links"),
  }).from(posts).innerJoin(runs, eq(posts.runId, runs.id))
    .innerJoin(flowVersions, eq(runs.versionId, flowVersions.id))
    .leftJoin(sql`jsonb_array_elements(${flowVersions.flow}->'nodes') node`, sql`node->>'id' = ${posts.nodeId}`)
    .where(and(eq(posts.accountId, accountId), eq(posts.kind, "private"), eq(posts.status, "published")))
    .groupBy(posts.runId).as("receipts");
  const total = (key: string) => sql`coalesce(sum((${runs.state}->>${key}::text)::int), 0)`.mapWith(Number);
  const rows = await db.with(runs).select({
    flowId: flows.id, name: flows.name, revision: flowVersions.revision,
    firstStart: sql`min(${runs.createdAt})`.mapWith(flowRuns.createdAt),
    lastStart: sql`max(${runs.createdAt})`.mapWith(flowRuns.createdAt),
    versionId: runs.versionId, mediaId: runs.mediaId,
    matches: count(), eligiblePeople: countDistinct(runs.participantId),
    acceptedOpeners: sql`count(*) filter (where ${receipts.opener})`.mapWith(Number),
    checks: total("totalChecks"), unknownChecks: total("unknownChecks"),
    unavailableChecks: total("unavailableChecks"), confirmedChanges: total("confirmedChanges"),
    remindersSent: sql`coalesce(sum(${receipts.reminders}), 0)`.mapWith(Number),
    responses: sql`coalesce(sum(${events.response}), 0)`.mapWith(Number),
    responders: sql`count(distinct ${runs.participantId}) filter (where ${events.response} > 0)`.mapWith(Number),
    linksSent: sql`coalesce(sum(${receipts.links}), 0)`.mapWith(Number),
    estimatedClickers: sql`count(distinct ${runs.participantId}) filter (where ${events.click})`.mapWith(Number),
  }).from(runs).innerJoin(flowVersions, eq(flowVersions.id, runs.versionId))
    .innerJoin(flows, eq(flows.id, flowVersions.flowId))
    .leftJoin(receipts, eq(receipts.runId, runs.id)).leftJoin(events, eq(events.runId, runs.id))
    .groupBy(flows.id, flowVersions.revision, runs.versionId, runs.mediaId)
    .orderBy(sql`max(${runs.createdAt}) desc`);
  return rows.map(row => ({ ...row, estimatedClicksPerEligiblePerson: row.estimatedClickers / row.eligiblePeople }));
}
