import assert from "node:assert/strict";
import test from "node:test";

export default function ({ open, login, navigate, connect, click, pick, call }) {
  test("A20 both editors preserve inbox targets, simulate and publish without comment actions", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await page.setViewportSize({ width: 375, height: 850 });
    await click(page, "New direct flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("Inbox resource");
    await pick(page, "Target scope", "Incoming DM");
    await page.getByLabel("Catch-all cooldown in seconds").fill("600");
    await click(page, "Visual");
    await click(page, "Preview");
    await page.getByLabel("Sample DM").fill("HYD");
    await click(page, "Simulate DM");
    await page.getByText("Winner · draft (dm)").waitFor();
    await click(page, "Guided");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    await click(page, "Publish");
    await page.getByText("Active for incoming DMs").waitFor();
    const latest = async () => (await call("manage_flow", { accountId, action: "list" })).flows[0];
    assert.deepEqual((await latest()).active.scope, { type: "dm", cooldownSeconds: 600 });
    assert.equal(await page.getByRole("button", { name: "Add public reply" }).count(), 0);
    await pick(page, "Target scope", "Shared post or Reel");
    await page.getByLabel("Shared post ID").fill("10177");
    await click(page, "Visual");
    await click(page, "Preview");
    await click(page, "Simulate share");
    await page.getByText("Winner · draft (share)").waitFor();
    await click(page, "Save draft");
    await page.getByText("Saved · revision 3", { exact: true }).waitFor();
    assert.deepEqual((await latest()).draft.scope, { type: "share", mediaId: "10177" });
  });
}
