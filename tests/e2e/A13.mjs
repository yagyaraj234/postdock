import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

export default function({ open, login, click, field, pick, connect, call, deliveries }) {
  async function offer() {
    const { id: accountId } = await connect("instagram");
    const { flows: [draft] } = await call("manage_flow", {
      accountId, action: "save", requestId: randomUUID(), name: "Job links",
      draft: {
        version: 1, accountId, scope: { type: "attachment" },
        trigger: { type: "keywords", keywords: ["link"] }, entry: "open",
        nodes: [{ id: "open", type: "message", text: "Visit https://example.test/jobs" }], edges: [],
      },
    });
    const { flows: [active] } = await call("manage_flow", {
      accountId, action: "publish", id: draft.id, revision: draft.revision,
    });
    return active;
  }

  test("A13 planner previews the reviewed flow and preserves it on a mobile draft edit", async t => {
    const { activeVersionId } = await offer();
    const page = await open(t);
    await page.setViewportSize({ width: 360, height: 800 });
    await login(page);
    await click(page, "New post");
    await field(page, "body").fill("Jobs");
    await field(page, "mediaUrl").fill("https://example.test/jobs.jpg");
    await page.getByRole("switch", { name: "Enable replies when this post publishes" }).click();
    await pick(page, "Reply source", /Job links/);
    await page.getByText(/Visit https:\/\/example.test\/jobs/).waitFor();
    await click(page, "Save draft");
    await page.getByText(/Flow pending/).waitFor();
    await click(page, "Post actions");
    await page.getByRole("menuitem", { name: "Edit post" }).click();
    await field(page, "body").fill("More jobs");
    await click(page, "Schedule post");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    const [post] = await call("list_posts", { status: "scheduled" });
    assert.equal(post.automation.flowVersionId, activeVersionId);
    assert.equal(post.automation.state, "pending");
    assert.deepEqual(deliveries(), []);
  });

  test("A13 batch retry keeps a successful delivery and corrects only the stale flow row", async t => {
    const { accountId, id, revision } = await offer();
    const page = await open(t);
    await login(page);
    await click(page, "Bulk schedule");
    const dialog = page.getByRole("dialog");
    await pick(page, "Account", /Instagram/);
    await dialog.getByLabel("Post content").fill("First");
    await dialog.getByLabel("Local time").fill("2035-01-10T09:00");
    await dialog.getByLabel("Public media URL").fill("https://example.test/first.jpg");
    await pick(page, "Reply source", /Job links/);
    await click(dialog, "Duplicate");
    assert.match(await dialog.getByRole("combobox", { name: "Reply source" }).last().innerText(), /No replies/);
    await dialog.getByLabel("Post content").last().fill("Second");
    await click(dialog, "Review posts");
    await dialog.getByText(/Enable flow/).waitFor();
    await call("manage_flow", { accountId, action: "pause", id, revision });
    await click(dialog, "Schedule 2 posts");
    await dialog.getByText(/1 scheduled/).waitFor();
    const [success] = await call("list_posts");
    assert.equal(success.body, "Second");
    assert.equal(success.automation, null);
    await pick(page, "Reply source", "No replies");
    await click(dialog, "Review posts");
    await click(dialog, "Schedule 1 post");
    await dialog.waitFor({ state: "detached" });
    const posts = await call("list_posts");
    assert.equal(posts.length, 2);
    assert.deepEqual(posts.find(post => post.body === "Second"), success);
    assert.deepEqual(deliveries(), []);
  });
}
