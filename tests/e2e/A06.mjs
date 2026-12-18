import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

export default function ({ open, login, navigate, connect, click, pick, eventually, call }) {
  async function editor(t) {
    await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await page.getByRole("button", { name: "New flow", exact: true }).press("Enter");
    await click(page, "Trigger");
    await page.getByLabel("Post ID", { exact: true }).fill("2345");
    await click(page, "Close panel");
    assert.equal(await page.getByRole("button", { name: "Visual", exact: true }).getAttribute("aria-pressed"), "true");
    await page.getByLabel("Visual editor").waitFor();
    return page;
  }

  test("A06 select a Reel, connect nodes and switch editors without losing the draft", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "New direct flow");
    await page.getByLabel("Flow name").fill("Reel reply");
    await click(page, "Edit trigger");
    await click(page, "Browse recent posts and Reels");
    await pick(page, "Recent Instagram media", /New Reel.*10177/);
    await click(page, "Message · open");
    await page.getByLabel("Message text").fill("Here's the offer.");
    await click(page, "Add link");
    await page.getByLabel("Opening DM link 1 label").fill("See offer");
    await page.getByLabel("Opening DM link 1 URL").fill("https://example.test/offer");
    await click(page, "Add end");
    const diagram = page.getByLabel("Flow diagram");
    await diagram.scrollIntoViewIfNeeded();
    await diagram.locator('[data-nodeid="open"][data-handleid="next"]').dragTo(
      diagram.locator('[data-nodeid="end"].target'));
    await click(page, "Guided");
    assert.equal(await page.getByLabel("Opening DM", { exact: true }).inputValue(), "Here's the offer.");
    assert.equal(await page.getByLabel("Opening DM link 1 URL").inputValue(), "https://example.test/offer");
    await page.getByLabel("Opening DM", { exact: true }).fill("Updated offer");
    await click(page, "Visual");
    await click(page, "Message · open");
    assert.equal(await page.getByLabel("Message text").inputValue(), "Updated offer");
    assert.equal(await page.getByLabel("Next target").innerText(), "End · end");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const { flows: [saved] } = await call("manage_flow", { accountId, action: "list" });
    assert.deepEqual(saved.draft.scope, { type: "media", mediaId: "10177" });
    assert.deepEqual(saved.draft.edges, [{ from: "open", exit: "next", to: "end" }]);
    assert.equal(saved.enabled, false);
  });

  test("A06 Reel covers and post images follow the selected target across editors and draft reloads", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    const reel = "https://cdn.example.test/reel-cover.jpg";
    const post = "https://cdn.example.test/post-cover.jpg";
    await page.route("https://cdn.example.test/*", route => route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="20"><rect width="12" height="20" fill="red"/></svg>',
    }));
    const diagram = page.getByLabel("Flow diagram");
    const phone = page.getByLabel("Phone preview");
    async function checkCover(container, url) {
      const image = container.getByRole("img", { name: url === reel ? "Reel cover" : "Post image", exact: true });
      await image.waitFor();
      assert.equal(await image.getAttribute("src"), url);
      await eventually(() => image.evaluate(img => img.naturalWidth > 0));
    }
    await login(page);
    await navigate(page, "Automations");
    await click(page, "New flow");
    await page.getByLabel("Flow name").fill("Cover check");
    await click(page, "Trigger");
    await click(page, "Browse recent posts and Reels");
    await pick(page, "Recent Instagram media", /New Reel.*10177/);
    await checkCover(diagram, reel);
    await checkCover(page.getByLabel("Flow inspector"), reel);
    await click(page, "Preview");
    await checkCover(phone, reel);
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const { flows: [saved] } = await call("manage_flow", { accountId, action: "list" });
    assert.deepEqual(saved.draft.scope, { type: "media", mediaId: "10177" });
    assert.doesNotMatch(JSON.stringify(saved.draft), /cdn\.example\.test/);
    await click(page, "Close");
    await page.reload();
    await click(page, "Edit Cover check");
    await checkCover(diagram, reel);

    await click(page, "Close");
    await page.reload();
    await page.route(reel, route => route.fulfill({ status: 403 }));
    const expired = page.waitForResponse(response => response.url() === reel && response.status() === 403);
    await click(page, "Edit Cover check");
    await expired;
    await diagram.getByRole("img", { name: "Reel cover" }).waitFor({ state: "hidden" });
    await diagram.getByText("Post 10177", { exact: true }).waitFor();
    await click(page, "Guided");
    const id = page.getByLabel("Post ID", { exact: true });
    assert.equal(await id.inputValue(), "10177");
    await id.clear();
    if (await page.getByRole("button", { name: "Browse recent posts and Reels" }).isVisible())
      await click(page, "Browse recent posts and Reels");
    await pick(page, "Recent Instagram media", /Photo post.*10179/);
    await checkCover(phone, post);
    assert.equal(await page.getByRole("img", { name: "Post image" }).count(), 2);
    await id.clear();
    assert.equal(await page.getByRole("img", { name: "Post image" }).count(), 0);
    await pick(page, "Recent Instagram media", /Photo post.*10179/);
    await click(page, "Visual");
    await checkCover(diagram, post);
  });

  test("A06 pan, zoom and insert into an existing reply path without losing the offer", async t => {
    const page = await editor(t);
    const [{ id: accountId }] = await call("list_accounts");
    await page.getByLabel("Flow name").fill("Inserted steps");
    const diagram = page.getByLabel("Flow diagram");
    const rect = await diagram.boundingBox();
    assert.ok(rect.width >= page.viewportSize().width * .98 && rect.height >= page.viewportSize().height * .75);
    const opener = page.getByRole("button", { name: "Message · open" });
    const start = await opener.boundingBox();
    await page.mouse.move(rect.x + 170, rect.y + 180);
    await page.mouse.down();
    await page.mouse.move(rect.x + 320, rect.y + 200, { steps: 6 });
    await page.mouse.up();
    await eventually(async () => (await opener.boundingBox()).x > start.x + 130);
    await page.mouse.wheel(0, -100);
    await eventually(async () => (await opener.boundingBox()).width > start.width);
    await click(page, "Fit diagram");
    await click(page, "Insert between response (reply) and offer");
    await click(page, "Insert delay");
    await page.getByLabel("Delay in minutes").fill("12");
    assert.equal(await page.getByLabel("Next target").innerText(), "Message · offer");
    await click(page, "Guided");
    assert.equal(await page.getByLabel("Offer message link 1 URL").inputValue(), "https://example.com");
    await click(page, "Visual");
    await click(page, "Fit diagram");
    await click(page, "Insert between delay (next) and offer");
    await click(page, "Insert weighted split");
    await click(page, "b");
    assert.equal(await page.getByLabel("B target").innerText(), "Message · offer");
    assert.equal(await page.getByLabel("A target").innerText(), "Disconnected");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const { flows: [saved] } = await call("manage_flow", { accountId, action: "list" });
    assert.deepEqual(saved.draft.edges, [
      { from: "open", exit: "next", to: "response" },
      { from: "response", exit: "reply", to: "delay" },
      { from: "delay", exit: "next", to: "split" },
      { from: "split", exit: "b", to: "offer" },
    ]);
    assert.equal(saved.draft.nodes.find(n => n.id === "delay").minutes, 12);
    assert.equal(saved.enabled, false);
  });

  test("A06 guided edits preserve both visual follow paths", async (t) => {
    const page = await editor(t);
    await click(page, "Add follow check");
    await pick(page, "Yes target", "Message · offer");
    await click(page, "Add message");
    await page.getByLabel("Message text").fill("Please follow for updates.");
    await click(page, "Follow check · follow");
    await pick(page, "No target", "Message · message");
    await pick(page, "Unknown target", "Message · message");
    await click(page, "Wait for reply · response");
    await pick(page, "Reply target", "Follow check · follow");
    await click(page, "Guided");
    await page.getByLabel("Opening DM", { exact: true }).fill("Want the link?");
    await page.getByRole("button", { name: "Visual", exact: true }).press("Enter");
    await page.getByLabel("Visual editor").waitFor();
    await click(page, "Message · open");
    assert.equal(await page.getByLabel("Message text").inputValue(), "Want the link?");
    await click(page, "Wait for reply · response");
    assert.equal(await page.getByLabel("Reply target").innerText(), "Follow check · follow");
    await click(page, "Follow check · follow");
    assert.equal(await page.getByLabel("Yes target").innerText(), "Message · offer");
    assert.equal(await page.getByLabel("No target").innerText(), "Message · message");
    assert.equal(await page.getByLabel("Unknown target").innerText(), "Message · message");
    await click(page, "Message · message");
    assert.equal(await page.getByLabel("Message text").inputValue(), "Please follow for updates.");
  });

  test("A06 moving a step changes the diagram but keeps the phone preview", async (t) => {
    const page = await editor(t);
    await click(page, "Preview");
    const preview = page.getByLabel("Phone preview");
    const content = await preview.innerText();
    assert.match(content, /Reply to get the link/);
    const step = page.getByRole("button", { name: "Message · open" });
    await step.click();
    const position = await step.boundingBox();
    await step.press("ArrowRight");
    await eventually(async () => (await step.boundingBox()).x > position.x);
    await click(page, "Preview");
    assert.equal(await preview.innerText(), content);
    await click(page, "Fit diagram");
    const diagram = page.getByLabel("Flow diagram");
    await eventually(() => diagram.evaluate((view) =>
      view.scrollWidth <= view.clientWidth && view.scrollHeight <= view.clientHeight));
  });

  test("A06 removing a required exit marks that step and blocks activation", async (t) => {
    const page = await editor(t);
    await click(page, "Wait for reply · response");
    await page.getByLabel("Flow name").fill("Check paths");
    await pick(page, "Reply target", "Disconnected");
    const step = page.getByRole("group", { name: "Wait for reply · response" });
    await step.getByText("Connect one target for reply").waitFor();
    const publish = page.getByRole("button", { name: "Publish", exact: true });
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    assert.equal(await publish.isDisabled(), true);
    await pick(page, "Reply target", "Message · offer");
    assert.equal(await step.getByText("Connect one target for reply").count(), 0);
    await click(page, "Save draft");
    await page.getByText("Saved · revision 2", { exact: true }).waitFor();
    assert.equal(await publish.isEnabled(), true);
  });

  test("A06 dragging and deleting a step clears its incoming connection", async (t) => {
    const page = await editor(t);
    const opener = page.getByRole("button", { name: "Message · open" });
    await opener.scrollIntoViewIfNeeded();
    const start = await opener.boundingBox();
    await page.mouse.move(start.x + 60, start.y + 24);
    await page.mouse.down();
    await page.mouse.move(start.x + 120, start.y + 36, { steps: 4 });
    await page.mouse.up();
    await eventually(async () => (await opener.boundingBox()).x >= start.x + 58);
    await click(page, "Message · offer");
    await click(page, "Delete step");
    await click(page, "Wait for reply · response");
    assert.equal(await page.getByLabel("Reply target").innerText(), "Disconnected");
    assert.equal(await page.getByRole("button", { name: "Message · offer" }).count(), 0);
  });

  test("A06 keyboard users can build and reopen a saved path on mobile", async (t) => {
    const page = await editor(t);
    const press = (name) => page.getByRole("button", { name, exact: true }).press("Enter");
    const focused = (name) => eventually(() => page.getByRole("option", { name, exact: true })
      .evaluate((el) => el === document.activeElement), 3000);
    await page.getByLabel("Flow name").fill("Mobile path");
    await press("Step list");
    await press("Add wait for reply");
    await press("Add end");
    await press("Message · offer");
    const trigger = page.getByLabel("Next target");
    const restored = () => eventually(() => trigger.evaluate(el => el === document.activeElement));
    await trigger.press("Enter");
    await focused("Disconnected");
    await page.keyboard.press("Escape");
    await restored();
    await page.keyboard.press("Enter");
    await focused("Disconnected");
    await page.keyboard.press("End");
    await focused("End · end");
    await page.keyboard.press("ArrowUp");
    await focused("Wait for reply · wait");
    await page.keyboard.press("Enter");
    await restored();
    await press("Wait for reply · wait");
    await page.getByLabel("Reply target").press("Enter");
    await focused("Disconnected");
    await page.keyboard.press("End");
    await focused("End · end");
    await page.keyboard.press("Enter");
    await press("Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    await press("Close");
    await page.setViewportSize({ width: 360, height: 740 });
    await page.reload();
    await press("Edit Mobile path");
    await press("Visual");
    await press("Step list");
    await press("Message · offer");
    assert.equal(await page.getByLabel("Next target").innerText(), "Wait for reply · wait");
    await press("Close panel");
    await press("Wait for reply · wait");
    assert.equal(await page.getByLabel("Reply target").innerText(), "End · end");
    assert.equal(await page.getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth), true);
  });

  test("A06 a verified follow check rejects an offer on the unknown exit", async (t) => {
    const page = await editor(t);
    await click(page, "Add follow check");
    await pick(page, "Unknown target", "Message · offer");
    await page.getByRole("switch", { name: "Require verified follow" }).click();
    const step = page.getByRole("group", { name: "Follow check · follow" });
    await step.getByText("The unknown exit must wait for a verified follow.").waitFor();
  });

  test("A06 fitting a reopened diagram shows negative coordinates without changing the draft", async (t) => {
    const { id: accountId } = await connect("instagram");
    const draft = await call("preview_flow", { accountId, sample: "conversation" });
    draft.layout = { open: { x: -300, y: -200 }, offer: { x: 350, y: 450 } };
    await call("manage_flow", { action: "save", accountId, requestId: randomUUID(), name: "Offset", draft });
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "Edit Offset");
    await click(page, "Message · open");
    assert.ok(await page.getByRole("button", { name: "Save draft" }).isDisabled());
    await click(page, "Fit diagram");
    const diagram = page.getByLabel("Flow diagram");
    await eventually(async () => {
      const view = await diagram.boundingBox();
      for (const name of ["Message · open", "Wait for reply · response", "Message · offer"]) {
        const rect = await diagram.getByRole("button", { name, exact: true }).boundingBox();
        if (rect.x < view.x || rect.y < view.y ||
          rect.x + rect.width > view.x + view.width || rect.y + rect.height > view.y + view.height) return false;
      }
      return true;
    });
    await page.getByLabel("Message text").fill("Reply for a new link");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 2", { exact: true }).waitFor();
    const { flows: [saved] } = await call("manage_flow", { accountId, action: "list" });
    assert.deepEqual(saved.draft.layout, draft.layout);
  });
}
