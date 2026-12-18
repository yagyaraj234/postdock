import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

export default function({ open, login, navigate, click, field, pick, connect, call, deliveries, secret }) {
  async function offer() {
    const { id: accountId, name } = await connect("instagram");
    const { flows: [draft] } = await call("manage_flow", {
      accountId, action: "save", requestId: randomUUID(), name: "Job links",
      draft: {
        version: 1, accountId, scope: { type: "attachment" },
        trigger: { type: "keywords", keywords: ["link"] }, entry: "open",
        recovery: { keyword: "JOBS", text: "DM JOBS to get the links." },
        reminders: {
          incompleteFollow: { delayMinutes: 15, text: "Follow to unlock jobs." },
          unclickedLink: { delayMinutes: 45, text: "Apply at https://example.test/last" },
        },
        nodes: [
          { id: "open", type: "message", text: "Visit https://example.test/jobs", alternate: "Hi {{name|friend}} from {{profile|us}}" },
          { id: "reply", type: "wait" },
          { id: "ask", type: "question", field: "city", choices: ["Hyderabad", "Bangalore"], purpose: "Find local jobs" },
          { id: "follow", type: "follow", strict: true },
          { id: "end", type: "end" },
          { id: "offer", type: "message", text: "More jobs", alternate: "Apply now",
            links: [{ label: "Apply", url: "https://example.test/apply" }] },
        ],
        edges: [
          { from: "open", exit: "next", to: "reply" },
          { from: "reply", exit: "reply", to: "ask" },
          { from: "ask", exit: "answered", to: "follow" },
          { from: "ask", exit: "skip", to: "follow" },
          { from: "follow", exit: "yes", to: "offer" },
          { from: "follow", exit: "no", to: "end" },
          { from: "follow", exit: "unknown", to: "end" },
        ],
      },
    });
    const { flows: [active] } = await call("manage_flow", {
      accountId, action: "publish", id: draft.id, revision: draft.revision,
    });
    return { ...active, profile: name };
  }

  test("A13 planner previews the reviewed flow and preserves it on a mobile draft edit", async t => {
    const { activeVersionId, profile } = await offer();
    const page = await open(t);
    await page.setViewportSize({ width: 360, height: 800 });
    await login(page);
    await click(page, "New post");
    await field(page, "body").fill("Jobs");
    await field(page, "mediaUrl").fill("https://example.test/jobs.jpg");
    await page.getByRole("switch", { name: "Enable replies when this post publishes" }).click();
    await pick(page, "Reply source", /Job links/);
    await page.getByText(/Visit https:\/\/example.test\/jobs/).waitFor();
    const copy = await page.getByRole("dialog").innerText();
    assert.ok(copy.includes("B · Hi friend from " + profile));
    assert.match(copy, /B · Apply now\s+Apply: https:\/\/example.test\/apply/);
    assert.ok(copy.includes("Incomplete follow reminder · 15 min · Follow to unlock jobs."));
    assert.ok(copy.includes("Unclicked link reminder · 45 min · Apply at https://example.test/last"));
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
    await dialog.getByText(/B · Apply now/).waitFor();
    const copy = await dialog.innerText();
    assert.ok(copy.includes("Private question · Optional city (Hyderabad / Bangalore). Purpose: Find local jobs."));
    assert.ok(copy.includes("Reply SKIP to pass or STOP to opt out and erase."));
    assert.ok(copy.includes("Public recovery reply · DM JOBS to get the links."));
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

  test("A13 upcoming post target round-trips through Guided and Visual without profile-wide activation", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "New flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("Upcoming offer");
    await pick(page, "Target scope", "Upcoming post");
    await click(page, "Visual");
    await click(page, "Preview");
    await page.getByRole("region", { name: "Phone preview" }).getByText("Upcoming post").waitFor();
    await click(page, "Guided");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const { flows: [saved] } = await call("manage_flow", { action: "list", accountId });
    assert.deepEqual(saved.draft.scope, { type: "attachment" });
    assert.equal(saved.enabled, false);
  });

  async function editAttached(t, { accountId, activeVersionId }) {
    await call("save_post", {
      accountId, action: "draft", channel: "instagram", kind: "image", body: "Jobs",
      requestId: randomUUID(), mediaUrl: "https://example.test/jobs.jpg",
      automation: { enabled: true, flowVersionId: activeVersionId },
    });
    const page = await open(t);
    await login(page);
    await page.getByRole("tablist", { name: "Post status" }).getByText("Drafts").click();
    await click(page, "Post actions");
    await page.getByRole("menuitem", { name: "Edit post" }).click();
    return page;
  }

  test("A13 moving a draft to another profile requires explicit removal of the previous flow", async t => {
    const active = await offer();
    const other = await connect("instagram", { token: secret() + "-202", externalId: "202" });
    const page = await editAttached(t, active);
    await pick(page, "Account", /202$/);
    assert.ok(await page.getByRole("button", { name: "Save draft" }).isDisabled());
    await click(page, "Remove previous flow");
    await click(page, "Save draft");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    const [post] = await call("list_posts");
    assert.equal(post.accountId, other.id);
    assert.equal(post.automation, null);
  });

  test("A13 reselecting a resumed version authorizes it again after a stale draft warning", async t => {
    const active = await offer();
    const page = await editAttached(t, active);
    // Load the attached version before pausing it so the picker holds the original selection.
    await page.getByText(/Visit https:\/\/example.test\/jobs/).waitFor();
    const { accountId, id, revision } = active;
    const { flows: [paused] } = await call("manage_flow", { accountId, id, revision, action: "pause" });
    await call("manage_flow", { accountId, id, revision: paused.revision, action: "resume" });
    await click(page, "Schedule post");
    await page.getByText(/Review and attach this flow again/).waitFor();
    await pick(page, "Reply source", "Write a direct reply");
    await pick(page, "Reply source", /Job links/);
    await click(page, "Schedule post");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    const [post] = await call("list_posts", { status: "scheduled" });
    assert.equal(post.automation.flowVersionId, active.activeVersionId);
  });
}
