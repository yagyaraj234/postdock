import assert from "node:assert/strict";
import test from "node:test";

export default function({ open, login, connect, call, webhook, event, deliveries, eventually, stop, start, navigate, click }) {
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
    await click(page, "Guided");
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
    await click(page, "Message · open");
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

  test("A17 estimated click rate uses the number of exposed people in the same variant", async t => {
    const account = await connect("instagram");
    const accountId = account.id;
    const { flows: [saved] } = await call("manage_flow", {
      accountId, name: "Click split", action: "save", requestId: crypto.randomUUID(),
      draft: { accountId, version: 1, trigger: { type: "any_comment" }, scope: { type: "media", mediaId: "10177" },
        entry: "open", edges: [], nodes: [{ id: "open", type: "message", text: "A", alternate: "B",
          links: [{ label: "Apply", url: "https://jobs.example.test" }] }] },
    });
    await call("manage_flow", { accountId, action: "publish", id: saved.id, revision: saved.revision });
    const users = ["17011", "17012", "17013"];
    await webhook(event(account, ...users.map(id => ({ id, from: { id } }))));
    await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 3);
    const texts = deliveries().filter(d => d.recipient).map(d => d.message.text);
    const group = texts.filter(text => texts.filter(other => other[0] === text[0]).length >= 2);
    const page = await open(t);
    page.setDefaultTimeout(7000);
    const clickResult = await page.request.get(group[0].split("Apply: ")[1], { maxRedirects: 0 });
    assert.equal(clickResult.status(), 302);
    await login(page);
    await navigate(page, "Analytics");
    const outcomes = page.getByRole("region", { name: "Conversation outcomes" });
    await click(outcomes, "Load report");
    await outcomes.getByText(/Click split/).waitFor();
    const worked = group.length === 2 ? "1 / 2 estimated clickers (50%)" : "1 / 3 estimated clickers (33.3%)";
    assert.ok((await outcomes.innerText()).includes("open · " + group[0][0] + " · " + worked));
  });
}
