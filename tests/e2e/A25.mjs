import assert from "node:assert/strict";
import test from "node:test";

export default function ({ open, login, navigate, connect, click, pick, call, start, stop, secret }) {
  test("A25 both editors keep the verified ad and consented conversion after simulation", async t => {
    await stop();
    try {
      await start({ INSTAGRAM_CONFIG_ID: "123456" });
      const { id: accountId } = await connect("instagram", { token: secret() + "-ads", externalId: "303" });
      const page = await open(t);
      await login(page);
      await navigate(page, "Automations");
      await click(page, "New flow");
      await click(page, "Guided");
      await page.getByLabel("Flow name").fill("Ad offer");
      await pick(page, "Target scope", "Instagram ad");
      await pick(page, "Ad creative", "Ad 30301 · Post 30377");
      await pick(page, "Ad event", "Click-to-DM referral");
      await page.getByRole("switch", { name: "Report consented replies" }).click();
      await click(page, "Visual");
      await click(page, "Preview");
      await page.getByLabel("Sample ad referral").fill("Offer");
      await click(page, "Simulate ad");
      await page.getByText("Winner · draft (ad)").waitFor();
      await click(page, "Guided");
      assert.match(await page.getByLabel("Opening DM", { exact: true }).inputValue(), /YES TRACK/);
      await click(page, "Save draft");
      await page.getByText("Saved · revision 1", { exact: true }).waitFor();
      await click(page, "Publish");
      await page.getByText("Active for simulated ad referrals").waitFor();
      const { flows: [saved] } = await call("manage_flow", { accountId, action: "list" });
      assert.deepEqual(saved.active.scope, { type: "ad", event: "referral", adId: "30301", conversion: "consented_reply" });
    } finally {
      await stop();
      await start();
    }
  });
}
