import assert from "node:assert/strict";
import test from "node:test";
import { resetDatabase, testDatabaseUrl } from "./database.mjs";

const target = process.env.TEST_DATABASE_URL;

test("per-email and per-IP auth limits are isolated, hashed, and reset by window", { skip: !target }, async (t) => {
  process.env.DATABASE_URL = testDatabaseUrl(target).href;
  process.env.BETTER_AUTH_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.SESSION_SECRET = process.env.BETTER_AUTH_SECRET;
  const { db } = await import("../lib/db");
  const { authEmailLimits } = await import("../lib/schema");
  const {
    AuthRateLimitError,
    consumeAuthEmailLimit,
    consumeAuthIpLimit,
  } = await import("../lib/auth-rate-limit");
  t.after(async () => {
    await resetDatabase(db.$client);
    await db.$client.end();
  });
  await resetDatabase(db.$client);
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const email = "Person@Example.Test";

  await consumeAuthEmailLimit("sign-up", email, 3600, 2);
  await consumeAuthEmailLimit("sign-up", email.toLowerCase(), 3600, 2);
  await assert.rejects(
    consumeAuthEmailLimit("sign-up", email, 3600, 2),
    (error: unknown) => {
      assert.ok(error instanceof AuthRateLimitError);
      assert.equal(error.retryAfter, 3600);
      return true;
    },
  );
  await consumeAuthEmailLimit("sign-up", "other@example.test", 3600, 2);
  await consumeAuthEmailLimit("sign-in", email, 900, 10);
  await consumeAuthIpLimit("sign-in", "203.0.113.5", 900, 2);
  await consumeAuthIpLimit("sign-in", "203.0.113.5", 900, 2);
  await assert.rejects(
    consumeAuthIpLimit("sign-in", "203.0.113.5", 900, 2),
    AuthRateLimitError,
  );
  await consumeAuthIpLimit("sign-in", "203.0.113.6", 900, 2);

  const rows = await db.select().from(authEmailLimits);
  assert.ok(rows.length > 0);
  for (const row of rows) {
    assert.match(row.key, /^[a-f0-9]{64}$/);
    assert.ok(!row.key.includes(email));
    assert.ok(!row.key.includes("person@example.test"));
    assert.ok(!row.key.includes("203.0.113."));
  }

  now += 3600_000;
  await consumeAuthEmailLimit("sign-up", email, 3600, 2);
});
