import assert from "node:assert/strict";
import test from "node:test";

export default function({ open, connect, login, navigate, click }) {
  test("A14 owner can filter conversation results on mobile", async t => {
    await connect("instagram");
    const page = await open(t);
    page.setDefaultTimeout(12000);
    await login(page);
    await navigate(page, "Analytics");
    await page.setViewportSize({ width: 360, height: 800 });
    const report = page.getByRole("region", { name: "Conversation outcomes" });
    await report.getByLabel("Conversation media ID").fill("10177");
    await report.getByLabel("From date").fill("2035-12-01");
    await report.getByLabel("Through date").fill("2035-11-30");
    assert.equal(await report.getByRole("button", { name: "Load report" }).isDisabled(), true);
    await report.getByLabel("Through date").fill("2035-12-31");
    await click(report, "Load report");
    await report.getByText("No matches in this period.").waitFor();
  });
}
