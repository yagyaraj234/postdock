import assert from "node:assert/strict";
import { test } from "node:test";

export default function ({ open, login, navigate, connect, click, pick, call }) {
  test("A21 both editors preserve the selected Story, event and filter", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "New direct flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("Story resource");
    await pick(page, "Target scope", "Instagram Story");
    await pick(page, "Story event", "Reaction");
    await pick(page, "Story selection", "Story 10101");
    await pick(page, "Story trigger", "Keywords");
    await page.getByRole("textbox", { name: "Keywords", exact: true }).fill("🔥");
    await click(page, "Visual");
    await click(page, "Preview");
    await page.getByLabel("Sample Story reaction").fill("🔥");
    await click(page, "Simulate Story");
    await page.getByText("Winner · draft (story)").waitFor();
    await click(page, "Guided");
    await click(page, "Save draft");
    await click(page, "Publish");
    await page.getByText("Active for new Story events").waitFor();
    const { flows: [saved] } = await call("manage_flow", { accountId, action: "list" });
    assert.deepEqual(saved.active.scope, { type: "story", event: "reaction", storyId: "10101" });
    assert.deepEqual(saved.active.trigger.keywords, ["🔥"]);
    assert.equal(await page.getByRole("button", { name: "Add public reply" }).count(), 0);
  });
}
