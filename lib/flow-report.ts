import { alias } from "drizzle-orm/pg-core";
import { and, count, countDistinct, eq, inArray, isNull, sql } from "drizzle-orm";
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
  const matches = db.select({
    id: flowRuns.id, state: flowRuns.state, participantId: flowRuns.participantId, versionId: flowRuns.versionId,
    mediaId: flowRuns.mediaId, createdAt: flowRuns.createdAt, reason: sql<string>`null::text`.as("reason"),
  }).from(flowRuns).where(eq(flowRuns.accountId, accountId)).unionAll(db.select({
    id: sql<string>`null::uuid`, state: sql<Record<string, unknown>>`null::jsonb`, participantId: sql<string>`null::text`,
    versionId: sql<string>`(${flowEvents.data}->>'versionId')::uuid`,
    mediaId: sql<string>`${flowEvents.data}->>'mediaId'`, createdAt: flowEvents.createdAt,
    reason: sql<string>`${flowEvents.data}->>'reason'`,
  }).from(flowEvents).where(and(eq(flowEvents.accountId, accountId), eq(flowEvents.kind, "skip")))).as("matches");
  const runs = db.$with("starts").as(db.select({
    id: matches.id, state: matches.state, participantId: matches.participantId, versionId: matches.versionId,
    mediaId: matches.mediaId, createdAt: matches.createdAt, reason: matches.reason,
  }).from(matches)
    .innerJoin(flowVersions, eq(flowVersions.id, matches.versionId)).where(and(
      eq(flowVersions.accountId, accountId), id ? eq(flowVersions.flowId, id) : undefined,
      versionId ? eq(matches.versionId, versionId) : undefined,
      mediaId ? eq(matches.mediaId, mediaId) : undefined,
      from ? sql`${matches.createdAt} >= ${from + "T00:00:00Z"}::timestamptz` : undefined,
      through ? sql`${matches.createdAt} < ${through + "T00:00:00Z"}::timestamptz + interval '24 hours'` : undefined,
    )));
  // Collapse independent receipt and inbound streams before joining to avoid multiplying counts.
  const events = db.select({
    runId: flowEvents.runId,
    response: sql<number>`count(*) filter (where ${flowEvents.kind} = 'response')`.as("responded"),
    click: sql<number>`count(*) filter (where ${flowEvents.kind} = 'click')`.as("clicked"),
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
  // A participant can have several runs. Count once per exposed message and arm.
  const source = alias(posts, "click_source");
  const arm = sql`${runs.state}->>'variant'`;
  const variations = db.$with("variations").as(db.select({
    versionId: runs.versionId, mediaId: runs.mediaId, nodeId: posts.nodeId, variant: arm.as("variant"),
    exposed: countDistinct(runs.participantId).as("exposed"),
    responders: sql`count(distinct ${runs.participantId}) filter (where ${flowEvents.kind} = 'response')`.as("responders"),
    clickers: sql`count(distinct ${runs.participantId}) filter (where ${source.id} is not null)`.as("clickers"),
  }).from(runs).innerJoin(posts, eq(posts.runId, runs.id))
    .innerJoin(flowVersions, eq(flowVersions.id, runs.versionId))
    .innerJoin(sql`jsonb_array_elements(${flowVersions.flow}->'nodes') node`,
      sql`node->>'id' = ${posts.nodeId} and node->>'alternate' is not null`)
    .leftJoin(flowEvents, and(eq(flowEvents.accountId, accountId), eq(flowEvents.runId, runs.id),
      inArray(flowEvents.kind, ["response", "click"]), sql`${flowEvents.createdAt} >= ${posts.replyStartedAt}`))
    // Credit only links sent in this message or later, even if an earlier URL is opened late.
    .leftJoin(source, and(eq(flowEvents.kind, "click"), eq(source.runId, runs.id), eq(source.nodeId, flowEvents.nodeId),
      eq(source.kind, "private"), eq(source.status, "published"), sql`${source.replyStartedAt} >= ${posts.replyStartedAt}`))
    .where(and(eq(posts.accountId, accountId), eq(posts.kind, "private"), eq(posts.status, "published"),
      sql`${arm} in ('A', 'B')`))
    .groupBy(runs.versionId, runs.mediaId, posts.nodeId, arm));
  const issues = db.$with("issues").as(db.select({
    versionId: runs.versionId, mediaId: runs.mediaId,
    reason: sql<string>`coalesce(${runs.reason}, ${posts.nodeId} || ' · ' || ${posts.kind} || ' ' ||
      case when ${posts.error} like 'Delivery uncertain.%' or ${posts.error} like 'Delivery interrupted.%'
        then 'uncertain' else ${posts.status} end)`.as("issue"),
    total: count().as("total"),
  }).from(runs).leftJoin(posts, and(eq(posts.runId, runs.id), inArray(posts.status, ["failed", "cancelled"]),
    sql`${posts.nodeId} not like ':campaign:%'`))
    .where(sql`${runs.reason} is not null or ${posts.id} is not null`).groupBy(runs.versionId, runs.mediaId, sql`3`));
  const total = (key: string) => sql`coalesce(sum((${runs.state}->>${key}::text)::int), 0)`.mapWith(Number);
  const rows = await db.with(runs, issues, variations).select({
    variations: sql<{ nodeId: string; variant: string; exposed: number; responders: number; estimatedClickers: number }[]>`
      coalesce((select jsonb_agg(jsonb_build_object('nodeId', node_id, 'variant', variant, 'exposed', exposed,
        'responders', responders, 'estimatedClickers', clickers) order by node_id, variant) from variations
        where variations.version_id = ${runs.versionId} and variations.media_id is not distinct from ${runs.mediaId}), '[]'::jsonb)`,
    issues: sql<Record<string, number>>`coalesce((select jsonb_object_agg(issue, total) from issues
      where issues.version_id = ${runs.versionId} and issues.media_id is not distinct from ${runs.mediaId}), '{}'::jsonb)`,
    skips: count(runs.reason),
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
    estimatedClicks: sql`coalesce(sum(${events.click}), 0)`.mapWith(Number),
    estimatedClickers: sql`count(distinct ${runs.participantId}) filter (where ${events.click} > 0)`.mapWith(Number),
  }).from(runs).innerJoin(flowVersions, eq(flowVersions.id, runs.versionId))
    .innerJoin(flows, and(eq(flows.id, flowVersions.flowId), isNull(flows.faq)))
    .leftJoin(receipts, eq(receipts.runId, runs.id)).leftJoin(events, eq(events.runId, runs.id))
    .groupBy(flows.id, flowVersions.revision, runs.versionId, runs.mediaId)
    .orderBy(sql`max(${runs.createdAt}) desc`);
  return rows.map(row => {
    const issueCount = (status: string) => Object.entries(row.issues)
      .reduce((sum, [reason, count]) => reason.endsWith(" " + status) ? sum + count : sum, 0);
    return {
      ...row, failures: issueCount("failed"), uncertain: issueCount("uncertain"), cancelled: issueCount("cancelled"),
      variations: row.variations.map(v => ({ ...v, estimatedClickerShare: v.estimatedClickers / v.exposed })),
      estimatedClicksPerEligiblePerson: row.eligiblePeople ? row.estimatedClicks / row.eligiblePeople : null,
      estimatedClickerShare: row.eligiblePeople ? row.estimatedClickers / row.eligiblePeople : null,
    };
  });
}
