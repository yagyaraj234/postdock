import assert from "node:assert/strict";
import test from "node:test";
import postgres from "postgres";
import { testDatabaseUrl } from "./database.mjs";

const target = process.env.TEST_DATABASE_URL;
test("week pagination counts published and failed posts before clamping the offset", { skip: !target }, async (t) => {
  const url = testDatabaseUrl(target);
  const schema = "planner_" + crypto.randomUUID().replaceAll("-", "");
  const setup = postgres(url.href);
  await setup`create schema ${setup(schema)}`;
  t.after(async () => {
    await setup`drop schema ${setup(schema)} cascade`;
    await setup.end();
  });
  await setup`create table ${setup(schema)}.posts (like public.posts including defaults)`;
  await setup`insert into ${setup(schema)}.posts (channel, kind, body, status, scheduled_at)
    select 'telegram', 'text', 'test', case when i < 101 then 'published' else 'failed' end,
      '2026-01-02'::timestamptz from generate_series(1,101) i`;

  url.searchParams.set("options", "-c search_path=" + schema);
  process.env.DATABASE_URL = url.href;
  const { db } = await import("../lib/db");
  const { readPlanner } = await import("../lib/planner");
  t.after(() => db.$client.end());
  const boundaries = Array.from({ length: 8 }, (_, i) => new Date(Date.UTC(2026, 0, i + 1)));
  const result = await readPlanner({
    tab: "Upcoming", filter: "", query: "", newest: false, accountsAvailable: false,
    boundaries, week: true, offset: 100,
  });
  assert.equal(result.total, 101);
  assert.equal(result.start, 100);
  assert.equal(result.rows.length, 1);
  assert.equal(result.counts.Upcoming, 0);
});
