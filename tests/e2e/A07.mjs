import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

export default function ({ open, login, navigate, connect, click, pick, call, secret }) {
  async function save(accountId, name, scope = { type: "media", mediaId: "10177" }) {
    const { flows: [saved] } = await call("manage_flow", { accountId, name, action: "save", requestId: randomUUID(),
      draft: { accountId, version: 1, scope, trigger: { type: "any_comment" }, entry: "open", edges: [],
        nodes: [{ id: "open", type: "message", text: "Check openings" }] } });
    return saved;
  }

  test("A07 browser history preserves the open draft and its original profile", async t => {
    const a = await connect("instagram");
    const b = await connect("instagram", { token: secret() + "-202", externalId: "202" });
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await pick(page, "Flow profile", /101$/);
    await pick(page, "Flow profile", /202$/);
    await click(page, "New flow");
    const name = page.getByLabel("Flow name");
    await name.fill("Bangalore links");
    await click(page, "Trigger");
    const post = page.getByLabel("Post ID", { exact: true });
    await post.fill("20277");

    const filter = page.locator('[aria-label="Flow profile"]');
    await page.goBack();
    await filter.getByText(/· 101$/).waitFor();
    assert.equal(await name.inputValue(), "Bangalore links");
    assert.equal(await post.inputValue(), "20277");
    await page.getByRole("dialog").getByText(/· 202$/).waitFor();
    await page.goForward();
    await filter.getByText(/· 202$/).waitFor();
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const drafts = async accountId => (await call("manage_flow", { action: "list", accountId })).flows;
    assert.equal((await drafts(a.id)).length, 0);
    const [saved] = await drafts(b.id);
    assert.equal(saved.name, "Bangalore links");
    assert.deepEqual(saved.draft.scope, { type: "media", mediaId: "20277" });
  });

  test("A07 combined filters survive clear, Back and reload with the correct permalink", async t => {
    const account = await connect("instagram");
    await save(account.id, "Hiring");
    await save(account.id, "Design", { type: "profile" });
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    const search = page.getByRole("searchbox", { name: "Search flows" });
    const hiring = page.getByRole("button", { name: "Edit Hiring" });
    const design = page.getByRole("button", { name: "Edit Design" });
    await pick(page, "Flow status", "Draft");
    await search.fill("https://www.instagram.com/reel/example101/");
    await search.press("Enter");
    await hiring.waitFor();
    await design.waitFor({ state: "hidden" });
    const filtered = page.url();
    await click(page, "Clear flow filters");
    await design.waitFor();
    await page.goBack();
    await page.waitForURL(filtered);
    await page.reload();
    await hiring.waitFor();
    assert.equal(await design.count(), 0);
    assert.match(await page.getByRole("combobox", { name: "Flow status" }).innerText(), /Draft/);
  });

  test("A07 copy to another profile needs explicit review before publishing and restores paused", async t => {
    const source = await connect("instagram");
    const dest = await connect("instagram", { token: secret() + "-202", externalId: "202" });
    await save(source.id, "Hyderabad");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "Copy Hyderabad");
    await pick(page, "Destination profile", /202/);
    await page.getByLabel("Copy name").fill("Bangalore");
    await click(page, "Create disabled copy");
    await click(page, "Edit Bangalore");
    await click(page, "Trigger");
    const post = page.getByLabel("Post ID", { exact: true });
    assert.equal(await post.inputValue(), "");
    await post.fill("20277");
    await click(page, "Close panel");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 2").waitFor();
    assert.equal(await page.getByRole("button", { name: "Publish", exact: true }).isDisabled(), true);
    await page.keyboard.press("Escape");
    await click(page, "Review Bangalore");
    const review = page.getByRole("dialog");
    await review.getByText("Check openings").waitFor();
    await review.getByText(/20277/).waitFor();
    await click(page, "Confirm target and links");
    await click(page, "Edit Bangalore");
    await click(page, "Publish");
    await page.getByText("Active for new comments").waitFor();
    await page.keyboard.press("Escape");
    await click(page, "Archive Bangalore");
    await click(page, "Restore Bangalore");
    await page.getByText(/Bangalore · Paused/).waitFor();
    const { flows: [copy] } = await call("manage_flow", { accountId: dest.id, action: "list" });
    assert.equal(copy.active.scope.mediaId, "20277");
    assert.equal(copy.enabled, false);
  });

  test("A07 copy review shows recovery instructions before confirmation", async t => {
    const { id: accountId } = await connect("instagram");
    const { id: destinationId } = await connect("instagram", { token: secret() + "-202", externalId: "202" });
    const draft = await call("preview_flow", { accountId, sample: "conversation" });
    draft.recovery = { keyword: "JOBS", text: "DM JOBS for openings." };
    const { flows: [{ id, revision }] } = await call("manage_flow", {
      accountId, action: "save", requestId: randomUUID(), name: "Hyd", draft,
    });
    await call("manage_flow", { accountId, action: "copy", requestId: randomUUID(), name: "Blr", id, revision, destinationId });
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "Review Blr");
    const review = page.getByRole("dialog");
    await review.getByRole("button", { name: "Confirm target and links" }).waitFor();
    assert.match(await review.innerText(), /Recovery · DM JOBS for openings\./);
  });

  test("A07 pending attachment opens exactly the scheduled source in Planner", async t => {
    const { id: accountId } = await connect("instagram");
    const { id, revision } = await save(accountId, "Reel jobs", { type: "attachment" });
    const { flows: [{ activeVersionId }] } = await call("manage_flow", { action: "publish", accountId, id, revision });
    const post = {
      action: "schedule", accountId, channel: "instagram", kind: "image", mediaUrl: "https://example.test/post.jpg",
      scheduledAt: new Date(Date.now() + 3600000).toISOString(), body: "Source post",
    };
    const scheduled = await call("save_post", { ...post, requestId: randomUUID(),
      automation: { enabled: true, flowVersionId: activeVersionId } });
    await call("save_post", { ...post, requestId: randomUUID(), body: "Unrelated post" });
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await pick(page, "Flow status", "Pending");
    await page.getByRole("link", { name: "Pending · Source post" }).click();
    await page.waitForURL("**/?post=" + scheduled.id);
    await page.getByText("Source post", { exact: true }).first().waitFor();
    await page.getByText("Unrelated post").waitFor({ state: "hidden" });
    await page.goBack();
    await page.getByRole("link", { name: "Pending · Source post" }).waitFor();
  });

  test("A07 a private draft cannot conceal the active target in permalink search", async t => {
    const { id: accountId, name: handle } = await connect("instagram");
    const { id, revision } = await save(accountId, "Two targets");
    const { flows: [live] } = await call("manage_flow", { action: "publish", accountId, id, revision });
    await call("manage_flow", { action: "save", accountId, id, name: live.name, revision: live.revision,
      draft: { ...live.draft, scope: { type: "profile" } } });
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    const search = page.getByRole("searchbox", { name: "Search flows" });
    await search.fill(handle);
    await search.press("Enter");
    await page.getByRole("button", { name: "Edit Two targets" }).waitFor();
    await search.fill("https://www.instagram.com/reel/example101/");
    await search.press("Enter");
    await page.getByRole("link", { name: "Post 10177" }).waitFor();
    await page.getByText("Draft · All posts and Reels").waitFor();
  });
}
