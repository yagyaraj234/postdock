import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";
import { testDatabaseUrl } from "../database.mjs";

export default function({ open, connect, call, event, webhook, deliveries, eventually, base, stop, start, environment }) {
  test("A11 a pinned link click before restart suppresses only that recipient's reminder", async t => {
    const profile = await connect("instagram");
    const accountId = profile.id;
    const draft = await call("preview_flow", { accountId, sample: "conversation" });
    draft.scope = { type: "media", mediaId: "10177" };
    draft.reminders = { unclickedLink: { delayMinutes: 5, text: "Check the link" } };
    const save = args => call("manage_flow", { accountId, action: "save", name: "Jobs", draft, ...args });
    const publish = ({ id, revision }) => call("manage_flow", { accountId, action: "publish", id, revision });
    const { flows: [saved] } = await save({ requestId: randomUUID() });
    const { flows: [current] } = await publish(saved);
    const participants = ["446", "447", "448"];
    await webhook(event(profile, ...participants.map(id => ({ id: "10" + id, from: { id } }))));
    const receipts = () => call("list_posts", { accountId, status: "published" });
    await eventually(async () => (await receipts()).length === 3);
    await webhook(JSON.stringify({ object: "instagram", entry: [{ id: profile.externalId,
      messaging: participants.slice(0, 2).map(id => ({
        sender: { id }, recipient: { id: profile.externalId }, timestamp: Date.now(), message: { mid: "ask-" + id, text: "yes" },
      })),
    }] }));
    await eventually(async () => (await receipts()).length === 5);
    const [clicked, scanned] = participants.slice(0, 2).map(id =>
      deliveries().find(d => d.recipient?.id === id).message.text.split("Open: ")[1]);
    assert.equal(new URL(clicked).origin, base);
    assert.equal(new URL(scanned).origin, base);
    assert.notEqual(clicked, scanned);
    assert.ok(!JSON.stringify(await call("list_posts", { accountId })).includes(clicked));
    draft.nodes.find(n => n.id === "offer").links[0].url = "https://new.example.test/";
    await publish((await save({ id: current.id, revision: current.revision })).flows[0]);

    const page = await open(t);
    const get = (url, headers) => page.request.get(url, { maxRedirects: 0, headers });
    assert.equal((await get(scanned + "x")).status(), 404);
    await get(scanned, { "user-agent": "facebookexternalhit/1.1" });
    await get(scanned, { "sec-purpose": "prefetch" });
    const response = await get(clicked + "?to=https://unreviewed.example/");
    assert.equal(response.status(), 302);
    assert.equal(response.headers().location, "https://example.com/");
    assert.equal(response.headers()["referrer-policy"], "no-referrer");
    await get(clicked);
    const scheduled = await call("list_posts", { accountId, status: "scheduled" });
    await stop();
    const sql = postgres(testDatabaseUrl(process.env.TEST_DATABASE_URL).href);
    try {
      for (const row of scheduled)
        await sql`update posts set scheduled_at = now() - interval '1 second' where id = ${row.id}`;
    } finally {
      await sql.end();
    }
    // Race two production workers against the same overdue queue, with simulated providers only.
    const port = Number(new URL(base).port) + 100;
    const origin = "http://127.0.0.1:" + port;
    const worker = spawn(process.execPath, [
      "--import", "./tests/e2e/provider.mjs", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port),
    ], { env: { ...environment, APP_URL: origin }, stdio: "ignore" });
    try {
      await start();
      await eventually(() => fetch(origin + "/api/scheduler").then(r => r.status === 204, () => false), 20000);
      await eventually(async () => (await receipts()).length >= 6);
      await eventually(async () => (await call("list_posts", { accountId, status: "cancelled" })).length === 1);
    } finally {
      if (worker.exitCode === null && !worker.signalCode) {
        const exited = once(worker, "exit");
        worker.kill("SIGKILL");
        await exited;
      }
    }
    assert.deepEqual(deliveries().filter(d => d.message?.text === "Check the link").map(d => d.recipient.id), ["447"]);
  });
}
