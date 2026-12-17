import assert from "node:assert/strict";
import test from "node:test";

export default function({ open, login, connect, call, webhook, event, deliveries, eventually, stop, start, navigate, click, pick }) {
  test("A17 repeat participant receives the same variant after restart", async () => {
    const account = await connect("instagram");
    const accountId = account.id;
    const { flows: [saved] } = await call("manage_flow", {
      accountId, name: "Opening split", action: "save", requestId: crypto.randomUUID(),
      draft: { accountId, version: 1, trigger: { type: "any_comment" }, scope: { type: "media", mediaId: "10177" },
        entry: "open", nodes: [{ id: "open", type: "message", text: "A", alternate: "B" }], edges: [] },
    });
    await call("manage_flow", { accountId, action: "publish", id: saved.id, revision: saved.revision });
    const send = async (id, count) => {
      await webhook(event(account, { id }));
      await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === count);
      return deliveries().find(d => d.recipient?.comment_id === id).message.text;
    };
    const first = await send("17001", 1);
    assert.match(first, /^[AB]$/);
    await stop();
    await start();
    assert.equal(await send("17002", 2), first);
  });

  test("A17 simulation suggestions require approval and stay private through both editors", async t => {
    const { id: accountId, name } = await connect("instagram");
    const page = await open(t);
    page.setDefaultTimeout(7000);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "New flow");
    await page.getByLabel("Flow name").fill("Reviewed offer");
    await page.getByLabel("Post ID", { exact: true }).fill("10177");
    await page.getByLabel("Opening DM", { exact: true }).fill("Hello {{name|there}} from {{profile|us}}");
    await click(page, "Save draft");
    await click(page, "Publish");
    await page.getByText("Active for new comments").waitFor();
    await page.getByRole("button", { name: "Suggest variant for open" }).press("Enter");
    await page.getByText("Simulated AI suggestion").waitFor();
    const read = async () => (await call("manage_flow", { accountId, action: "list" })).flows[0];
    const original = await read();
    assert.equal(original.draft.nodes[0].alternate, undefined);
    assert.ok(await page.getByRole("button", { name: "Save draft" }).isDisabled());
    await click(page, "Approve for draft");
    await click(page, "Visual");
    const alternate = page.getByLabel("Variant B for open");
    assert.ok((await alternate.inputValue()).includes("Hello"));
    await alternate.fill("Hi {{name|friend}}");
    await click(page, "Guided");
    assert.equal(await alternate.inputValue(), "Hi {{name|friend}}");
    const preview = await page.getByLabel("Phone preview").innerText();
    assert.ok(preview.includes("Hello there from " + name) && preview.includes("Hi friend"));
    await click(page, "Save draft");
    await eventually(async () => (await read()).draft.nodes[0].alternate === "Hi {{name|friend}}");
    assert.deepEqual((await read()).active, original.active);
  });
}
