import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

export default function({ open, login, navigate, connect, call, event, webhook, deliveries, eventually }) {
  test("A18 mobile keyboard review only sends after explicit confirmation", async t => {
    const profile = await connect("instagram");
    const accountId = profile.id;
    const payload = JSON.parse(event(profile, { id: "18001" }));
    payload.entry[0].time = Date.now() - 60000;
    assert.equal((await webhook(JSON.stringify(payload))).status, 200);
    const draft = await call("preview_flow", { accountId, sample: "direct" });
    draft.nodes[0].alternate = "Hi {{name|friend}} from {{profile|us}}";
    draft.scope = { type: "media", mediaId: "10177" };
    const { flows: [{ id, revision }] } = await call("manage_flow", {
      action: "save", accountId, requestId: randomUUID(), name: "Late offer", draft,
    });
    await call("manage_flow", { action: "publish", accountId, id, revision });
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await page.setViewportSize({ width: 360, height: 800 });
    await page.getByRole("button", { name: "Missed comments for Late offer" }).press("Enter", { timeout: 6000 });
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Preview misses" }).press("Enter");
    await dialog.getByText("Eligible comments · 18001").waitFor({ timeout: 6000 });
    assert.ok((await dialog.innerText()).includes("A · Thanks for your comment!"));
    assert.ok((await dialog.innerText()).includes("B · Hi friend from " + profile.name));
    assert.deepEqual(deliveries().filter(d => d.recipient), []);
    await dialog.getByRole("button", { name: "Confirm 1 rerun" }).press("Enter");
    await dialog.getByText("Queued 1 of 1 reviewed comments.").waitFor({ timeout: 6000 });
    await eventually(() => deliveries().some(d => d.recipient?.comment_id === "18001"));
    assert.equal(deliveries().filter(d => d.recipient).length, 1);
  });
}
