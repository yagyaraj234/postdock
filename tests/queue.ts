import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { eq, sql } from "drizzle-orm";
import { db } from "../lib/db";
import { posts } from "../lib/schema";
import { deliver, recover } from "../lib/queue";

export async function checkQueue(t: TestContext, accountId: string) {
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
  respond = async () => {
    t.mock.method(
      db,
      "update",
      () => {
        throw Error("Write unavailable");
      },
      { times: 1 },
    );
    return Response.json({ result: { message_id: 56 } });
  };
  await deliver(accepted);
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
}
