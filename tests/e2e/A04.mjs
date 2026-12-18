import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

export default function({ open, login, navigate, click, connect, call, event, webhook, deliveries, eventually }) {
  test("A04 repeated previews consume no delivery and the first signed event still runs once", async () => {
    const profile = await connect("instagram");
    const accountId = profile.id;
    const mediaId = "10177";
    await call("save_rule", {
      accountId, mediaId, requestId: randomUUID(), enabled: true, keyword: "link", dm: "Your offer",
    });
    const preview = () => call("preview_flow", { accountId, scenario: { mediaId, comment: "Send the LINK" } });
    const first = await preview();
    assert.deepEqual(await preview(), first);
    assert.deepEqual(await call("list_posts", { accountId }), []);
    assert.equal(deliveries().filter(d => d.recipient).length, 0);
    const payload = event(profile, { id: "404" });
    for (const response of await Promise.all([webhook(payload), webhook(payload)])) assert.ok(response.ok);
    const messages = () => deliveries().filter(d => d.recipient?.comment_id === "404");
    await eventually(() => messages().length);
    assert.deepEqual(messages().map(d => d.message.text), [first.steps[0].text]);
    assert.equal(first.simulated, true);
  });

  test("A04 owner can simulate a reply in the editor using the keyboard", async t => {
    const { id: accountId } = await connect("instagram");
    const sample = await call("preview_flow", { accountId, sample: "conversation" });
    const draft = { ...sample, scope: { type: "media", mediaId: "10177" } };
    await call("manage_flow", { accountId, name: "Example", draft, requestId: randomUUID(), action: "save" });
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await page.setViewportSize({ width: 360, height: 800 });
    await click(page, "Edit Example");
    await page.getByRole("button", { name: "Preview", exact: true }).press("Enter");
    const simulator = page.getByRole("region", { name: "Conversation simulator" });
    await simulator.waitFor({ timeout: 4000 });
    await simulator.getByLabel("Sample comment").fill("jobs");
    await simulator.getByRole("button", { name: "Simulate comment" }).press("Enter");
    await simulator.getByText("Waiting for a reply.").waitFor();
    await simulator.getByLabel("Minute after comment").fill("15");
    await simulator.getByRole("button", { name: "Reply", exact: true }).press("Enter");
    await simulator.getByText("15m · offer · dm").waitFor();
    await simulator.getByText(/Open: https:\/\/example.com/).waitFor();
    assert.equal(deliveries().filter(d => d.recipient).length, 0);
  });
}
