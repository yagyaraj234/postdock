"use server";

import { and, countDistinct, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { activeAccount } from "../lib/accounts";
import { instagramInsights } from "../lib/analytics";
import { signedIn } from "../lib/auth";
import { flowReport, reportFilters } from "../lib/flow-report";
import { db } from "../lib/db";
import { accounts, posts, rules } from "../lib/schema";

export async function insights(accountId: string, mediaId: string) {
  if (!(await signedIn())) throw Error("Session expired.");
  const account = await activeAccount(z.uuid().parse(accountId), "instagram");
  const metrics = await instagramInsights(account, mediaId);
  const current = metrics.Followers;
  if (current === null) return { metrics, growth: null };
  const [baseline] = await db.update(accounts)
    .set({
      initialFollowers: sql`coalesce(${accounts.initialFollowers}, ${current})`,
      followersSince: sql`coalesce(${accounts.followersSince}, now())`,
    })
    .where(eq(accounts.id, accountId))
    .returning({ count: accounts.initialFollowers, since: accounts.followersSince });
  const growth = baseline?.since && baseline.count !== null
    ? { change: current - baseline.count, since: baseline.since }
    : null;
  return { metrics, growth };
}

export async function replyStats(accountId: string, page: number) {
  if (!(await signedIn())) throw Error("Session expired.");
  const size = 25;
  const offset = z.int().nonnegative().max(1_000_000).parse(page) * size;
  const deliveries = (kind: "reply" | "private", status: "published" | "failed") =>
    sql`count(*) filter (where ${posts.kind} = ${kind} and ${posts.status} = ${status})`.mapWith(Number);
  const rows = await db
    .select({
      mediaId: posts.sourceMediaId,
      ruleId: posts.ruleId,
      keyword: rules.keyword,
      trigger: rules.trigger,
      matched: countDistinct(posts.commentId),
      replies: deliveries("reply", "published"),
      dms: deliveries("private", "published"),
      failedReplies: deliveries("reply", "failed"),
      failedDms: deliveries("private", "failed"),
    })
    .from(posts)
    .leftJoin(rules, and(eq(posts.ruleId, rules.id), eq(posts.accountId, rules.accountId)))
    .where(and(
      eq(posts.accountId, z.uuid().parse(accountId)),
      eq(posts.channel, "instagram"),
      inArray(posts.kind, ["reply", "private"]),
      isNotNull(posts.commentId),
    ))
    .groupBy(posts.sourceMediaId, posts.ruleId, rules.keyword, rules.trigger)
    .orderBy(desc(sql`max(${posts.updatedAt})`), posts.sourceMediaId, posts.ruleId)
    .limit(size + 1)
    .offset(offset);
  return { rows: rows.slice(0, size), more: rows.length > size };
}

export async function conversationStats(accountId: string, filters: z.infer<typeof reportFilters>) {
  if (!(await signedIn())) throw Error("Session expired.");
  return flowReport(z.uuid().parse(accountId), filters);
}
