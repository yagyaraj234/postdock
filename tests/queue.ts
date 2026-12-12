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
}
