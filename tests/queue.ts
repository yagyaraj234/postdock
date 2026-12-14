import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "../lib/db";
import { accounts, posts } from "../lib/schema";
import { deliver, drain, recover, wake } from "../lib/queue";

export async function checkQueue(t: TestContext, accountId: string, instagram: string) {
  process.env.TELEGRAM_ALERT_BOT_TOKEN = "91001:test";
  process.env.TELEGRAM_ALERT_CHAT_ID = "91001";
  const alerts: string[] = [];
  let sends = 0;
  let respond: () => Promise<Response>;
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    if (body.chat_id === "91001") {
      alerts.push(body.text);
      return Response.json({ result: { message_id: 100 } });
    }
    sends++;
    return respond();
  });
  async function enqueue() {
    const [post] = await db
      .insert(posts)
      .values({
        accountId,
        channel: "telegram",
        kind: "text",
        body: "Test",
        status: "scheduled",
        scheduledAt: new Date(),
      })
      .returning();
    return post.id;
  }
  async function read(id: string) {
    const [post] = await db.select().from(posts).where(eq(posts.id, id));
    return post;
  }
  for (const limited of [true, false]) {
    const id = await enqueue();
    respond = async () => {
      await db.execute(
        sql`update posts set updated_at = now() - interval '16 minutes' where id = ${id}`,
      );
      await recover();
      return limited
        ? Response.json({}, { status: 429 })
        : Response.json({ result: { message_id: 55 } });
    };
    await deliver(id);
    const post = await read(id);
    assert.equal(post.status, "failed");
    assert.equal(post.retryAt, null);
    assert.equal(post.remoteId, limited ? null : "55");
    assert.equal(alerts.filter((text) => text.includes(id)).length, 1);
    await deliver(id);
  }
  assert.equal(sends, 2);

  const accepted = await enqueue();
  const rejectedWrite = Promise.withResolvers<void>();
  const afterPreparation = Date.now() + 16 * 60_000;
  const slowClock = t.mock.method(Date, "now", Date.now);
  respond = async () => {
    slowClock.mock.mockImplementation(() => afterPreparation);
    t.mock.method(
      db,
      "update",
      () => {
        rejectedWrite.resolve();
        throw Error("Write unavailable");
      },
      { times: 1 },
    );
    return Response.json({ result: { message_id: 56 } });
  };
  const writing = deliver(accepted);
  await rejectedWrite.promise;
  await recover();
  await writing;
  slowClock.mock.restore();
  assert.equal((await read(accepted)).status, "published");
  assert.equal((await read(accepted)).remoteId, "56");
  assert.equal(sends, 3);
  assert.equal(alerts.length, 2);

  const interrupted = await enqueue();
  await db.update(posts).set({ status: "sending" }).where(eq(posts.id, interrupted));
  await recover();
  assert.equal((await read(interrupted)).status, "sending");
  await db.execute(
    sql`update posts set updated_at = now() - interval '899 seconds' where id = ${interrupted}`,
  );
  t.mock.method(
    db,
    "select",
    () => {
      throw Error("Database unavailable");
    },
    { times: 1 },
  );
  await assert.rejects(recover(), /Database unavailable/);
  for (let i = 0; i < 100 && alerts.length < 3; i++) await wait(50);
  assert.equal((await read(interrupted)).status, "failed");
  await recover();
  assert.equal(alerts.filter((text) => text.includes(interrupted)).length, 1);
  assert.equal(sends, 3);

  const locked = await enqueue();
  const key = process.env.ACCOUNT_KEY!;
  try {
    process.env.ACCOUNT_KEY = "f".repeat(64);
    await deliver(locked);
  } finally {
    process.env.ACCOUNT_KEY = key;
  }
  assert.equal(sends, 3);
  const failed = await read(locked);
  assert.equal(failed.status, "failed");
  assert.match(failed.error!, /ACCOUNT_KEY or reconnect/);
  assert.ok(alerts.some((text) => text.includes(locked) && text.includes(failed.error!)));

  const ambiguous = await enqueue();
  respond = async () => {
    throw Error("Lost final response");
  };
  await deliver(ambiguous);
  assert.equal(sends, 4);
  assert.match((await read(ambiguous)).error!, /Delivery uncertain/);

  function rejectNextWrite() {
    t.mock.method(db, "update", () => {
      throw Error("Database unavailable");
    }, { times: 1 });
  }
  const unavailable = await enqueue();
  const select = db.select.bind(db);
  const selectWithFault = t.mock.method(db, "select", (...args: Parameters<typeof select>) => {
    if (args[0]?.token === accounts.token) {
      selectWithFault.mock.restore();
      rejectNextWrite();
      throw Error("Account lookup unavailable");
    }
    return select(...args);
  });
  try {
    await deliver(unavailable);
  } finally {
    selectWithFault.mock.restore();
  }
  assert.equal(sends, 4);
  assert.match((await read(unavailable)).error!, /load account credentials/);
  assert.equal(alerts.filter((text) => text.includes(unavailable)).length, 1);

  const limited = await enqueue();
  respond = async () => {
    rejectNextWrite();
    return Response.json({}, { status: 429 });
  };
  await deliver(limited);
  const retry = await read(limited);
  assert.equal(sends, 5);
  assert.equal(retry.status, "scheduled");
  assert.equal(retry.retryCount, 1);
  assert.match(retry.error!, /HTTP 429/);
  assert.ok(retry.retryAt);
  assert.ok(!alerts.some((text) => text.includes(limited)));

  let polling = false;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sent: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (url.endsWith("/media")) return Response.json({ id: "10" });
    if (url.includes("fields=status_code")) {
      polling = true;
      await hold;
      return Response.json({ status_code: "FINISHED" });
    }
    if (url.endsWith("/media_publish")) {
      sent.push("image");
      return Response.json({ id: "11" });
    }
    sent.push(JSON.parse(String(options.body)).text);
    await hold;
    return Response.json({ result: { message_id: 77 } });
  });
  const batch = await db
    .insert(posts)
    .values([
      {
        accountId: instagram,
        channel: "instagram",
        kind: "image",
        body: "image",
        mediaUrl: "https://example.org/photo.jpg",
        status: "scheduled",
        scheduledAt: new Date(),
      },
      ...Array.from(
        { length: 6 },
        (_, index) =>
          ({
            accountId,
            channel: "telegram",
            kind: "text",
            body: String(index),
            status: "scheduled",
            scheduledAt: new Date(Date.now() + 2200),
          }) as const,
      ),
    ])
    .returning({ id: posts.id });
  wake();
  try {
    for (let i = 0; i < 120 && sent.length < 3; i++) await wait(50);
    assert.ok(polling);
    assert.equal(sent.length, 3);
    wake();
    await wait(100);
    assert.equal(sent.length, 3);
  } finally {
    release();
  }
  const ids = batch.map((p) => p.id);
  let published = 0;
  for (let i = 0; i < 100 && published < ids.length; i++) {
    await wait(50);
    const rows = await db.select().from(posts).where(inArray(posts.id, ids));
    published = rows.filter((row) => row.status === "published").length;
  }
  assert.equal(published, 7);
  assert.deepEqual(sent.sort(), ["0", "1", "2", "3", "4", "5", "image"]);
  await wait(100);

  // A failed claim leaves scheduled work for the next scan, not a task to drain.
  const unclaimed = await enqueue();
  const update = t.mock.method(db, "update", () => {
    throw Error("Database unavailable");
  }, { times: 1 });
  wake();
  for (let i = 0; i < 40 && !update.mock.callCount(); i++) await wait(25);
  assert.equal(update.mock.callCount(), 1);
  await wait(50);
  assert.equal(await Promise.race([drain().then(() => true), wait(500, false)]), true);
  assert.equal((await read(unclaimed)).status, "scheduled");
}
