import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";
import { testDatabaseUrl } from "../database.mjs";

export default function register({ connect, call, webhook, event, deliveries, stop, start, eventually }) {
  for (const phase of ["scheduled", "preparing"]) test(
    "A09 " + phase + " retry after concurrent replies survives restart and delivers once", async () => {
    const profile = await connect("instagram");
    const accountId = profile.id;
    const draft = await call("preview_flow", { accountId, sample: "conversation" });
    draft.scope = { type: "media", mediaId: "10177" };
    const { flows: [saved] } = await call("manage_flow", {
      action: "save", accountId, draft, name: "Jobs", requestId: randomUUID(),
    });
    await call("manage_flow", { action: "publish", accountId, id: saved.id, revision: saved.revision });
    await stop();
    await start({ SIMULATE_FLOW_RATE_LIMIT: "1" });
    const comment = event(profile, { id: "12345" });
    await Promise.all([webhook(comment), webhook(comment)]);
    const published = () => call("list_posts", { accountId, status: "published" });
    const opener = await eventually(async () => (await published())[0]);
    const reply = JSON.stringify({ object: "instagram", entry: [{ id: profile.externalId, messaging: [{
      sender: { id: "44" }, recipient: { id: profile.externalId }, timestamp: Date.now(),
      postback: { mid: "accept", payload: "flow:" + opener.id },
    }] }] });
    await Promise.all([webhook(reply), webhook(reply)]);
    const pending = await eventually(async () =>
      (await call("list_posts", { accountId })).find(row => row.retryAt));
    await stop();
    const sql = postgres(testDatabaseUrl(process.env.TEST_DATABASE_URL).href);
    try {
      await sql`update posts set status = ${phase}, retry_at = now() - interval '1 second',
        updated_at = now() - interval '16 minutes' where id = ${pending.id}`;
    } finally {
      await sql.end();
      await start();
    }
    const outcome = await eventually(async () =>
      (await call("list_posts", { accountId })).find(row => row.id === pending.id && ["published", "failed"].includes(row.status)));
    assert.equal(outcome.status, "published");
    await webhook(reply);
    assert.deepEqual(deliveries().filter(d => d.path?.endsWith("/messages")).map(d => d.recipient),
      [{ comment_id: "12345" }, { id: "44" }]);
    assert.equal((await call("list_posts", { accountId })).length, 2);
  });
}
