import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";
import { testDatabaseUrl } from "../database.mjs";

export default function ({ open, login, navigate, connect, click, pick, call, webhook, event, deliveries, eventually, stop, start, base, environment }) {
  async function makeDue(accountId) {
    const sql = postgres(testDatabaseUrl(process.env.TEST_DATABASE_URL).href);
    try {
      await sql`update posts set retry_at = now() where account_id = ${accountId} and status = 'scheduled'`;
    } finally { await sql.end(); }
  }
  async function setup(t, reminders = false) {
    const profile = await connect("instagram");
    const accountId = profile.id;
    const draft = await call("preview_flow", { accountId, sample: "conversation" });
    draft.scope = { type: "media", mediaId: "10177" };
    if (reminders) draft.reminders = { unclickedLink: { delayMinutes: 5, text: "Flow reminder" } };
    draft.nodes.push({ id: "city", field: "city", type: "question", choices: ["Pune", "Delhi"], purpose: "Job alerts" });
    draft.edges[1].to = "city";
    for (const exit of ["answered", "skip"]) draft.edges.push({ from: "city", to: "offer", exit });
    const { flows: [saved] } = await call("manage_flow", {
      action: "save", accountId, draft, name: "Alerts", requestId: randomUUID(),
    });
    await call("manage_flow", { action: "publish", accountId, id: saved.id, revision: saved.revision });
    await call("manage_audience", { accountId, action: "save", name: "Local", field: "city", value: "Pune" });
    const message = (id, text) => webhook(JSON.stringify({ object: "instagram", entry: [{
      id: profile.externalId, messaging: [{ sender: { id }, recipient: { id: profile.externalId },
        timestamp: Date.now(), message: { mid: randomUUID(), text } }],
    }] }));
    let count = 0;
    function receipt() {
      count++;
      return eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === count);
    }
    async function join(id) {
      await webhook(event(profile, { id: "40" + id, from: { id } }));
      await receipt();
      for (const text of ["yes", "YES Pune"]) {
        await message(id, text);
        await receipt();
      }
    }
    async function expire(id) {
      const sql = postgres(testDatabaseUrl(process.env.TEST_DATABASE_URL).href);
      try {
        await sql`update flow_runs set expires_at = now() where account_id = ${accountId} and participant_id = ${id}`;
      } finally { await sql.end(); }
    }
    async function compose() {
      const page = await open(t);
      await login(page);
      await navigate(page, "Automations");
      await page.getByRole("button", { name: "New flow", exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Campaigns" }).count(), 1, "Owner can preview campaigns");
      await click(page, "Campaigns");
      await pick(page, "Campaign segment", "Local");
      await page.getByLabel("Campaign message").fill("New openings");
      await page.getByLabel("Send at").fill(await page.evaluate(() => {
        const now = new Date();
        return new Date(+now + 600000 - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
      }));
      await click(page, "Preview campaign");
      return page;
    }
    return { join, expire, message, compose, accountId };
  }

  test("A27 preview excludes closed windows and opt-outs, and copy or audience changes invalidate approval", async t => {
    const { join, expire, message, compose } = await setup(t);
    for (const id of ["441", "442", "443"]) await join(id);
    await expire("442");
    await message("443", "STOP");
    const before = deliveries().length;
    const page = await compose();
    await page.getByText("1 included · 1 excluded").waitFor();
    await page.getByText(/Contact .* · Window closed/).waitFor();
    assert.equal(deliveries().length, before);
    const approve = page.getByRole("button", { name: "Approve and schedule" });
    await approve.waitFor();
    await page.getByLabel("Campaign message").fill("Edited openings");
    assert.equal(await approve.count(), 0);
    await click(page, "Preview campaign");
    await approve.waitFor();
    await join("444");
    await approve.click();
    await page.getByText(/Audience changed. Preview again/).waitFor();
    assert.ok(!deliveries().some(d => d.message?.text === "Edited openings"));
  });

  test("A27 schedule pins audience, rechecks expiry and STOP, and keeps campaign receipts private", async t => {
    const { join, expire, message, compose, accountId } = await setup(t);
    for (const id of ["451", "452", "453"]) await join(id);
    const page = await compose();
    await click(page, "Approve and schedule");
    await page.getByText("3 queued · 0 delivered · 0 skipped").waitFor();
    assert.equal(await page.getByText(/Local · .*Asia\/(Kolkata|Calcutta)/).count(), 1, "History identifies approved segment and time zone");
    assert.doesNotMatch(JSON.stringify(await call("list_posts", { accountId })), /New openings/);
    await expire("452");
    await message("453", "STOP");
    await join("454");
    await makeDue(accountId);
    await call("manage_flow", { accountId, action: "setPacing", revision: 1,
      pacing: { hourlyLimit: 0, publicHourlyLimit: 0, delaySeconds: 0, cooldownSeconds: 0, markRead: false } });
    await eventually(async () => (await call("manage_flow", { accountId, action: "pacing" })).queue.queued === 0);
    await click(page, "Refresh campaigns");
    await page.getByText("0 queued · 1 delivered · 2 skipped").waitFor();
    assert.deepEqual(deliveries().filter(d => d.message?.text === "New openings").map(d => d.recipient.id), ["451"]);
    assert.doesNotMatch(JSON.stringify(await call("list_posts", { accountId })), /New openings/);
  });

  test("A27 cancellation and competing workers preserve one campaign receipt and one separate reminder", async t => {
    const { join, compose, accountId } = await setup(t, true);
    await join("461");
    const page = await compose();
    await click(page, "Approve and schedule");
    await page.getByText("1 queued · 0 delivered · 0 skipped").waitFor();
    assert.equal(await page.getByRole("button", { name: "Cancel campaign" }).count(), 1, "Can cancel pending campaign");
    await click(page, "Cancel campaign");
    await page.getByText("0 queued · 0 delivered · 1 skipped").waitFor();
    await page.getByLabel("Campaign message").fill("Scheduled update");
    await click(page, "Preview campaign");
    await click(page, "Approve and schedule");
    await page.getByText("1 queued · 0 delivered · 0 skipped").waitFor();

    await stop();
    await makeDue(accountId);
    const port = Number(new URL(base).port) + 100;
    const origin = "http://127.0.0.1:" + port;
    const worker = spawn(process.execPath, [
      "--import", "./tests/e2e/provider.mjs", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port),
    ], { env: { ...environment, APP_URL: origin }, stdio: "ignore" });
    try {
      await start();
      await eventually(() => fetch(origin + "/api/scheduler").then(r => r.status === 204, () => false), 20000);
      await eventually(async () => (await call("manage_flow", { accountId, action: "pacing" })).queue.queued === 0);
    } finally {
      if (worker.exitCode === null && !worker.signalCode) {
        const exited = once(worker, "exit");
        worker.kill("SIGKILL");
        await exited;
      }
    }
    await click(page, "Refresh campaigns");
    await page.getByText("0 queued · 1 delivered · 0 skipped").waitFor();
    await page.getByText("0 queued · 0 delivered · 1 skipped").waitFor();
    assert.deepEqual(deliveries().map(d => d.message?.text).filter(text =>
      ["New openings", "Scheduled update", "Flow reminder"].includes(text)).sort(), ["Flow reminder", "Scheduled update"]);
    assert.equal((await call("list_posts", { accountId, status: "published" })).length, 4);
  });
}
