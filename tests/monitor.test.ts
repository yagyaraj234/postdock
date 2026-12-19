import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";

test("scheduler probe tracks deadlines and stalled work without polling the database", async (t) => {
  process.env.DATABASE_URL = "postgres://127.0.0.1:1/postdock_test";
  const { GET } = await import("../app/api/scheduler/route");
  const { wake, drain } = await import("../lib/queue");
  const { db } = await import("../lib/db");
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  let jobs: { id: string; time: Date }[] = [];
  let scans = 0;
  let outage = false;
  t.mock.method(db, "select", (fields: object) => ({
    from() { return this; },
    innerJoin() { return this; },
    where() { return this; },
    orderBy() { return this; },
    limit(n: number) {
      if (!fields || !("time" in fields)) return [];
      scans++;
      if (outage) throw Error("Database unavailable");
      return jobs.slice(0, n);
    },
  }));
  const hold = Promise.withResolvers<never[]>();
  t.mock.method(db, "update", () => ({
    set() { return this; },
    where() { return this; },
    returning() { return hold.promise; },
  }));
  async function scan() {
    const before = scans;
    wake();
    for (let i = 0; i < 100 && before === scans; i++) await wait(5);
    assert.equal(scans, before + 1);
  }
  assert.equal(GET().status, 503);
  await scan();
  now += 86_400_000;
  assert.equal(GET().status, 204);
  assert.equal(GET().headers.get("cache-control"), "no-store");
  assert.equal(scans, 1);
  outage = true;
  await scan();
  assert.equal(GET().status, 503);
  outage = false;
  now += 31_000;
  jobs = [{ id: "future", time: new Date(now + 60_000) }];
  await scan();
  assert.equal(GET().status, 204);
  now += 181_000;
  assert.equal(GET().status, 503);
  jobs = Array.from({ length: 5 }, (_, i) => ({ id: String(i), time: new Date(now) }));
  await scan();
  assert.equal(GET().status, 204);
  now += 121_000;
  assert.equal(GET().status, 503);
  jobs = [];
  await scan();
  assert.equal(GET().status, 204);
  now += 780_000;
  assert.equal(GET().status, 503);
  hold.resolve([]);
  await scan();
  assert.equal(GET().status, 204);
  await drain();
  assert.equal(GET().status, 503);
});
