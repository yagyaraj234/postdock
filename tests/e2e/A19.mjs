import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

export default function register({ open, login, navigate, click, connect, call, webhook, event, deliveries, stop, start, eventually }) {
  test("A19 per-person cooldown and due time survive restart, including direct rules", async () => {
    const profile = await connect("instagram");
    const accountId = profile.id;
    const inspect = () => call("manage_flow", { accountId, action: "pacing" });
    const update = cooldownSeconds => call("manage_flow", {
      accountId, action: "setPacing", revision: cooldownSeconds ? 1 : 2,
      pacing: { hourlyLimit: 0, publicHourlyLimit: 0, cooldownSeconds, delaySeconds: 0, markRead: false },
    });
    await update(300);
    await call("save_rule", {
      accountId, requestId: randomUUID(), keyword: "link", mediaId: "10177", dm: "Direct", enabled: true,
    });
    await webhook(event(profile, { id: "100" }));
    const sent = () => deliveries().filter(d => d.path?.endsWith("/messages")).map(d => d.recipient.comment_id);
    await eventually(() => sent().length === 1);
    await webhook(event(profile, { id: "101" }, { id: "102", from: { id: "55" } }));
    await eventually(async () => (await inspect()).queue.reasons.cooldown === 1 && sent().length === 2);
    const due = (await inspect()).queue.nextDue;
    assert.ok(Date.parse(due) > Date.now() + 240000);
    await stop();
    await start();
    assert.equal((await inspect()).queue.nextDue, due);
    await webhook(event(profile, { id: "103" }));
    await eventually(async () => (await inspect()).queue.reasons.cooldown === 2);
    assert.deepEqual(sent(), ["100", "102"]);
    await webhook(JSON.stringify({ object: "instagram", entry: [{ id: profile.externalId, messaging: [{
      sender: { id: "44" }, recipient: { id: profile.externalId }, timestamp: Date.now(),
      message: { mid: "stop", text: "STOP" },
    }] }] }));
    await update(0);
    await eventually(async () => (await inspect()).queue.queued === 0);
    assert.deepEqual(sent(), ["100", "102"]);
  });

  test("A19 profile pacing controls save settings and show scoped queue health", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await page.getByRole("button", { name: "New flow", exact: true }).waitFor();
    const button = page.getByRole("button", { name: "Reply pacing" });
    assert.equal(await button.count(), 1);
    await button.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("All replies per hour").fill("20");
    await dialog.getByLabel("Public replies per hour").fill("10");
    await dialog.getByLabel("Seconds between replies").fill("5");
    await dialog.getByLabel("Cooldown per person in seconds").fill("180");
    await dialog.getByRole("switch", { name: /Mark handled/ }).press("Space");
    await click(dialog, "Save pacing");
    await dialog.getByText("Saved · revision 2").waitFor();
    assert.match(await dialog.innerText(), /0 queued · 0 due · 0 expired · 0 failed/);
    const { pacing } = await call("manage_flow", { accountId, action: "pacing" });
    assert.deepEqual(pacing, {
      hourlyLimit: 20, publicHourlyLimit: 10, delaySeconds: 5, cooldownSeconds: 180, markRead: true, revision: 2,
    });
  });
}
