import assert from "node:assert/strict";
import { test } from "node:test";

export default function ({ open, login, navigate, connect, click, call }) {
  test("A12 guided and visual editors share post limits and simulated recovery", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "New flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("Limited replies");
    const toggle = name => page.getByRole("switch", { name }).press("Space");
    assert.equal(await page.getByRole("switch", { name: "Once per person per post" }).count(), 1);
    await toggle("Once per person per post");
    await click(page, "Visual");
    await click(page, "Settings");
    await toggle("Include threaded comments");
    await toggle("Recover rejected DMs");
    await page.getByLabel("Recovery keyword").fill("JOBS");
    await page.getByLabel("Recovery instructions").fill("DM JOBS for the offer.");
    await page.getByLabel("Maximum public replies per post").fill("12");
    await click(page, "Guided");
    assert.equal(await page.getByLabel("Recovery keyword").inputValue(), "JOBS");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const { flows: [{ draft }] } = await call("manage_flow", { accountId, action: "list" });
    assert.equal(draft.oncePerPost, true);
    assert.equal(draft.includeThreads, true);
    assert.equal(draft.publicCap, 12);
    assert.deepEqual(draft.recovery, { keyword: "JOBS", text: "DM JOBS for the offer." });
  });
}
