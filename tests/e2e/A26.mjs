import assert from "node:assert/strict";
import test from "node:test";

export default function ({ open, login, navigate, connect, click, call }) {
  test("A26 owner reviews a proposed excerpt, approves, previews and pauses without sending", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await page.setViewportSize({ width: 375, height: 850 });
    assert.equal(await page.getByRole("button", { name: "FAQ answers" }).count(), 1);
    await click(page, "FAQ answers");
    await page.getByLabel("Exact question").fill("Can I apply?");
    await page.getByLabel("Public source excerpt").fill("Apply on the website.");
    await page.getByLabel("Valid until").fill(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
    await click(page, "Save FAQ draft");
    await page.getByText("Proposed answer · Apply on the website.").waitFor();
    await click(page, "Approve for simulation");
    await page.getByLabel("Preview question").fill("Can I apply?");
    await click(page, "Preview approved answer");
    await page.getByText("Preview · Apply on the website.").waitFor();
    await click(page, "Pause FAQ");
    await page.getByRole("button", { name: "Resume FAQ" }).waitFor();
    assert.deepEqual(await call("list_posts", { accountId }), []);
  });
}
