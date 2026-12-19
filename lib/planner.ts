import { and, asc, count, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { channels, plannerTabs } from "./channels";
import { db } from "./db";
import { accounts, posts, type Post } from "./schema";
import { workspaceCondition, type WorkspaceContext } from "./workspace";

const input = z.object({
  tab: z.enum(plannerTabs),
  filter: z.union([z.literal(""), z.uuid(), z.enum(channels)]),
  query: z.string().trim().max(8192),
  accountsAvailable: z.boolean(),
  newest: z.boolean(),
  boundaries: z.array(z.date()).length(8),
  day: z.int().min(0).max(6).optional(),
  week: z.boolean().optional(),
  offset: z.int().nonnegative(),
});
const states: Record<(typeof plannerTabs)[number], Post["status"][]> = {
  Upcoming: ["scheduled", "preparing", "sending"],
  Drafts: ["draft"],
  Published: ["published"],
  Failed: ["failed", "held"],
  Cancelled: ["cancelled"],
};
const pageSize = 100;
export const plannerPost = sql`(${posts.nodeId} is null or ${posts.nodeId} not like ':campaign:%')`;
export function postPage(
  database: Pick<typeof db, "select">,
  where: SQL | undefined,
  order: SQL,
  offset: number,
) {
  return database
    .select()
    .from(posts)
    .where(where)
    .orderBy(order, desc(posts.id))
    .limit(pageSize)
    .offset(offset);
}

async function readPlannerScoped(value: z.input<typeof input>, workspace: WorkspaceContext | null) {
  const { tab, filter, query, newest, boundaries, day, week, offset, accountsAvailable } = input.parse(value);
  const scope = workspace ? workspaceCondition(posts.workspaceId, workspace) : undefined;
  const channel = channels.find((c) => c === filter);
  const accountName = accountsAvailable
    ? workspace
      ? sql`(select ${accounts.name} from ${accounts} where ${and(
          eq(accounts.id, posts.accountId),
          workspaceCondition(accounts.workspaceId, workspace),
        )})`
      : sql`(select ${accounts.name} from ${accounts} where ${accounts.id} = ${posts.accountId})`
    : sql`null`;
  const matches = and(
    plannerPost,
    scope,
    channel ? eq(posts.channel, channel) : filter ? eq(posts.accountId, filter) : undefined,
    z.uuid().safeParse(query).success ? eq(posts.id, query) : query
      ? sql`strpos(lower(concat_ws(' ', ${posts.body}, ${posts.channel},
      ${accountName}, ${posts.remoteId})), lower(${query})) > 0`
      : undefined,
  );
  // Use browser midnights so a local day can last 23 or 25 hours.
  const dates = boundaries
    .slice(0, 7)
    .map((start, i) =>
      and(gte(posts.scheduledAt, start), lt(posts.scheduledAt, boundaries[i + 1])),
    );
  const span = week && tab === "Upcoming"
    ? and(gte(posts.scheduledAt, boundaries[0]), lt(posts.scheduledAt, boundaries[7]))
    : undefined;
  return db.transaction(
    async (tx) => {
      const totals = await tx
        .select({
          status: posts.status,
          total: count(),
          weekTotal: span ? sql<number>`count(*) filter (where ${span})`.mapWith(Number) : sql<number>`0`,
          days: sql<number[]>`json_build_array(${sql.join(
            dates.map((date) => sql`count(*) filter (where ${date})`),
            sql`, `,
          )})`,
          next: sql<
            number | null
          >`extract(epoch from min(coalesce(${posts.retryAt}, ${posts.scheduledAt}))) * 1000`,
        })
        .from(posts)
        .where(matches)
        .groupBy(posts.status);
      const counts = Object.fromEntries(
        plannerTabs.map((name) => [
          name,
          totals.reduce((sum, row) => sum + (states[name].includes(row.status) ? row.total : 0), 0),
        ]),
      );
      const upcoming = totals.filter((row) => states.Upcoming.includes(row.status));
      const days = dates.map((_, i) => upcoming.reduce((sum, row) => sum + row.days[i], 0));
      const next = Math.min(...upcoming.filter((r) => r.next != null).map((r) => Number(r.next)));
      const selected = tab === "Upcoming" && !week ? day : undefined;
      // The week grid also shows what already went out, like a calendar.
      const shown = span ? [...states.Upcoming, ...states.Published, ...states.Failed] : states[tab];
      const total = span
        ? totals.reduce((sum, row) => sum + (shown.includes(row.status) ? row.weekTotal : 0), 0)
        : selected === undefined ? counts[tab] : days[selected];
      const start = Math.min(offset, Math.max(0, Math.floor((total - 1) / pageSize)) * pageSize);
      const where = and(
        matches,
        inArray(posts.status, shown),
        selected === undefined ? undefined : dates[selected],
        span,
      );
      const order = (newest ? desc : asc)(sql`coalesce(${posts.scheduledAt}, ${posts.updatedAt})`);
      const rows = await postPage(tx, where, order, start);
      return { rows, counts, days, next, total, start, pageSize };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function readPlanner(value: z.input<typeof input>) {
  return readPlannerScoped(value, null);
}

/** Every post count, page and account-name subquery is restricted to the workspace. */
export async function readWorkspacePlanner(workspace: WorkspaceContext, value: z.input<typeof input>) {
  return readPlannerScoped(value, workspace);
}
