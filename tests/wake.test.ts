import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

test("frequent wakes preserve the earliest scan and respect queue backoff and shutdown", async (t) => {
  process.env.DATABASE_URL = "postgres://127.0.0.1:1/postdock_test";
  const { db } = await import("../lib/db");
  const { wake, drain } = await import("../lib/queue");
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(console, "error", () => {});
  const attempts = t.mock.method(db, "select", () => {
    throw Error("Database unavailable");
  });

  for (let i = 0; i < 5; i++) {
    wake();
    t.mock.timers.tick(5);
  }
  assert.equal(attempts.mock.callCount(), 1);
  await setImmediate();
  wake();
  t.mock.timers.tick(29_999);
  assert.equal(attempts.mock.callCount(), 1);
  wake();
  t.mock.timers.tick(1);
  assert.equal(attempts.mock.callCount(), 2);

  await drain();
  wake();
  t.mock.timers.tick(60_000);
  assert.equal(attempts.mock.callCount(), 2);
});
