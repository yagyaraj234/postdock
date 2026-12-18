import assert from "node:assert/strict";
import test from "node:test";

export default function ({ open, login, navigate, connect, click, pick, call, eventually }) {
  test("A15 both editors preserve a Reel permalink and preview the exclusion before whole-word and typo matches", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await page.setViewportSize({ width: 375, height: 850 });
    await click(page, "New direct flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("Jobs");
    await pick(page, "Target scope", "Instagram permalink");
    const permalink = "https://www.instagram.com/reel/example101/";
    await page.getByLabel("Post or Reel link").fill("https://example.test/reel/example101/");
    await click(page, "Check flow");
    await page.getByText(/Enter an Instagram permalink/).waitFor();
    assert.ok(await page.getByLabel("Post or Reel link").evaluate(el => el === document.activeElement));
    await page.getByLabel("Post or Reel link").fill(permalink);
    await pick(page, "Comment trigger", "Keywords");
    await page.getByRole("textbox", { name: "Keywords", exact: true }).fill("JOB");
    await pick(page, "Keyword matching", "Whole word");
    await page.getByLabel("Excluded phrases").fill("skip");
    await click(page, "Visual");
    await click(page, "Trigger");
    await page.getByRole("switch", { name: "Allow typos" }).press("Space");
    await click(page, "Preview");
    await page.getByLabel("Sample comment").fill("skip job");
    await click(page, "Simulate comment");
    await page.getByText(/Excluded phrase matched before/).waitFor();
    await page.getByLabel("Sample comment").fill("jbo!");
    await click(page, "Simulate comment");
    await page.getByText("Matched with typo tolerance.").waitFor();
    await click(page, "Guided");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const { flows: [flow] } = await call("manage_flow", { accountId, action: "list" });
    assert.deepEqual(flow.draft.scope, { type: "permalink", permalink });
    assert.deepEqual(flow.draft.trigger, {
      type: "keywords", keywords: ["JOB"], match: "whole_word", exclusions: ["skip"], allowTypos: true,
    });
    await page.reload();
    await click(page, "Edit Jobs");
    await click(page, "Trigger");
    assert.equal(await page.getByLabel("Post or Reel link").inputValue(), permalink);
    assert.ok(await page.getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth));
  });

  test("A15 next publication stays distinct from an upcoming attachment and shows its bound post", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "New direct flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("Once");
    await pick(page, "Target scope", "Next publication");
    await click(page, "Visual");
    await click(page, "Preview");
    await page.getByRole("region", { name: "Phone preview" }).getByText("Next publication").waitFor();
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    await click(page, "Publish");
    await page.getByText("Waiting for the next eligible publication.", { exact: true }).waitFor();
    await call("save_post", { accountId, action: "publish", channel: "instagram", kind: "image",
      requestId: crypto.randomUUID(), mediaUrl: "https://example.test/offer.jpg", body: "Offer" });
    await eventually(async () => (await call("manage_flow", { accountId, action: "list" })).flows[0].nextMediaId === "701");
    await page.reload();
    await page.getByText(/Post 701/).waitFor();
    await click(page, "Edit Once");
    await page.getByText("Active for new comments on post 701").waitFor();
  });
}
