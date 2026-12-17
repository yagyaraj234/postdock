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
    await page.getByLabel("Post ID", { exact: true }).fill("2345");
    await page.getByRole("button", { name: "Visual", exact: true }).press("Enter");
    await page.getByLabel("Visual editor").waitFor();
    return page;
  }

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
    const preview = page.getByLabel("Phone preview");
    const content = await preview.innerText();
    assert.match(content, /Reply to get the link/);
    const step = page.getByRole("button", { name: "Message · open" });
    await step.click();
    const position = await step.boundingBox();
    await step.press("ArrowRight");
    await eventually(async () => (await step.boundingBox()).x > position.x);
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
    assert.ok((await opener.boundingBox()).x >= start.x + 58);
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
    await click(page, "Visual");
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
