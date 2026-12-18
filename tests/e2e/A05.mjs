import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

export default function ({ open, login, navigate, connect, click, call, deliveries, pick, eventually }) {
  async function dashboard(t) {
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await page.getByRole("heading", { name: "Conversation flows" }).waitFor();
    return page;
  }

  const replies = page => page.getByRole("textbox", { name: /^Public reply \d+$/ });
  async function checkDefaults(page) {
    const fields = await replies(page).evaluateAll(inputs => inputs.map(el => [el.type, el.value]));
    assert.equal(fields.length, 3);
    assert.ok(fields.every(([type, value]) => type === "text" && value.trim()));
    assert.equal(new Set(fields.map(([, value]) => value.trim())).size, 3);
  }

  test("A05 guided opener edits preserve locked visual paths and positions", async (t) => {
    const { id: accountId } = await connect("instagram");
    const draft = {
      version: 1, accountId, scope: { type: "media", mediaId: "9988" },
      trigger: { type: "any_comment" }, entry: "start",
      nodes: [
        { id: "start", type: "message", text: "Reply for details" },
        { id: "response", type: "wait" },
        { id: "fork", type: "follow", strict: false },
        { id: "known", type: "message", text: "Welcome back!" },
        { id: "unknown", type: "message", text: "Hello!" },
        { id: "end", type: "end" },
      ],
      edges: [
        { from: "start", exit: "next", to: "response" },
        { from: "response", exit: "reply", to: "fork" },
        { from: "fork", exit: "yes", to: "known" },
        { from: "fork", exit: "no", to: "unknown" },
        { from: "fork", exit: "unknown", to: "end" },
      ],
      layout: { fork: { x: 272, y: 15 } },
    };
    await call("manage_flow", { action: "save", requestId: randomUUID(), accountId, name: "Welcome", draft });
    const page = await dashboard(t);
    await click(page, "Edit Welcome");
    await click(page, "Guided");
    await page.getByText(/custom paths.*locked/i).waitFor();
    assert.equal(await replies(page).count(), 0);
    await page.getByLabel("Opening DM", { exact: true }).fill("Reply with Jobs");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 2", { exact: true }).waitFor();
    const { flows: [saved] } = await call("manage_flow", { action: "list", accountId });
    draft.nodes[0].text = "Reply with Jobs";
    assert.deepEqual(saved.draft, draft);
    assert.equal(saved.enabled, false);
  });

  test("A05 clearing a post keeps targeting unset and an invalid link focuses its URL", async (t) => {
    const { id: accountId } = await connect("instagram");
    const page = await dashboard(t);
    await click(page, "New flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("Review");
    const post = page.getByLabel("Post ID", { exact: true });
    await post.fill("9988");
    await post.clear();
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const { flows: [saved] } = await call("manage_flow", { action: "list", accountId });
    assert.deepEqual(saved.draft.scope, { type: "unset" });
    assert.ok(await page.getByRole("button", { name: "Publish", exact: true }).isDisabled());
    await post.fill("9988");
    const link = page.getByLabel("Offer message link 1 URL");
    await link.fill("http://example.test");
    await click(page, "Check flow");
    await page.getByText(/Add a label and a public HTTPS link/).waitFor();
    assert.equal(await link.evaluate(el => el === document.activeElement), true);
  });

  test("A05 keyboard user previews and reopens the same private offer on mobile", async (t) => {
    const account = await connect("instagram");
    const page = await dashboard(t);
    await page.setViewportSize({ width: 360, height: 820 });
    const enter = name => page.getByRole("button", { name, exact: true }).press("Enter");
    await enter("New flow");
    await enter("Guided");
    await page.getByLabel("Flow name").fill("City jobs");
    await page.getByLabel("Post ID", { exact: true }).fill("10177");
    await page.getByLabel("Offer message link 1 label").fill("Hyderabad");
    await page.getByLabel("Offer message link 1 URL").fill("https://jobs.example.test/hyd");
    await enter("Visual");
    await page.getByRole("region", { name: "Visual editor" }).waitFor();
    await enter("Preview");
    const preview = page.getByRole("region", { name: "Phone preview" });
    const text = await preview.innerText();
    assert.ok(text.includes(account.name));
    assert.ok(text.includes("10177"));
    assert.ok(text.includes("Hyderabad: https://jobs.example.test/hyd"));
    await enter("Guided");
    await enter("Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    await page.reload();
    await enter("Edit City jobs");
    await enter("Preview");
    assert.equal(await preview.innerText(), text);
    assert.ok(await page.getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(deliveries().filter(row => row.recipient).length, 0);
  });

  test("A05 follow preset preserves the offer and saves opt-in reminder settings", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await dashboard(t);
    await click(page, "New flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("Verified");
    await page.getByLabel("Post ID", { exact: true }).fill("10177");
    await page.getByLabel("Offer message link 1 URL").fill("https://jobs.example.test/hyd");
    await click(page, "Require verified follow");
    await page.getByLabel("Follow prompt", { exact: true }).fill("Please follow and reply.");
    await page.getByRole("switch", { name: "Incomplete follow reminder" }).click();
    await page.getByLabel("Incomplete follow delay in minutes").fill("13");
    await page.getByLabel("Incomplete follow reminder text").fill("Still interested?");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const { flows: [{ draft }] } = await call("manage_flow", { action: "list", accountId });
    assert.deepEqual(draft.reminders, { incompleteFollow: { delayMinutes: 13, text: "Still interested?" } });
    const check = draft.nodes.find(n => n.type === "follow");
    assert.equal(check.strict, true);
    const destination = exit => draft.nodes.find(n => n.id === draft.edges.find(e =>
      e.from === check.id && e.exit === exit).to);
    assert.equal(destination("yes").links[0].url, "https://jobs.example.test/hyd");
    assert.equal(destination("no").text, "Please follow and reply.");
    assert.equal(destination("unknown").type, "end");
  });

  test("A05 direct preset saves a profile-wide keyword reply with variations and labelled links", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await dashboard(t);
    await click(page, "New direct flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("Direct");
    await pick(page, "Target scope", "All posts and Reels");
    await pick(page, "Comment trigger", "Keywords");
    await page.getByRole("textbox", { name: "Keywords", exact: true }).fill("jobs\nlinks");
    await checkDefaults(page);
    await click(page, "Remove reply 3");
    await page.getByLabel("Public reply 1").fill("See DMs");
    await page.getByLabel("Public reply 2").fill("Sent");
    await click(page, "Add link");
    await page.getByLabel("Opening DM link 1 label").fill("Jobs");
    await page.getByLabel("Opening DM link 1 URL").fill("https://jobs.example.test");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const { flows: [{ draft }] } = await call("manage_flow", { action: "list", accountId });
    assert.deepEqual(draft.trigger, { type: "keywords", keywords: ["jobs", "links"] });
    assert.deepEqual(draft.publicReplies, ["See DMs", "Sent"]);
    assert.deepEqual(draft.scope, { type: "profile" });
    assert.equal(draft.nodes.length, 1);
    assert.deepEqual(draft.nodes[0].links, [{ label: "Jobs", url: "https://jobs.example.test" }]);
  });

  test("A05 Visual starts with three public replies and Guided reopens all fifteen edits", async t => {
    await connect("instagram");
    const page = await dashboard(t);
    await click(page, "New flow");
    await page.getByLabel("Flow name").fill("Reply variations");
    await click(page, "Settings");
    await checkDefaults(page);
    const add = page.getByRole("button", { name: "Add public reply", exact: true });
    const values = Array.from({ length: 15 }, (_, i) => "Thanks for commenting " + (i + 1));
    for (const [i, text] of values.entries()) {
      if (i >= 3) await add.click();
      await replies(page).nth(i).fill(text);
    }
    assert.equal(await add.isDisabled(), true);
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    await page.reload();
    await click(page, "Edit Reply variations");
    await click(page, "Guided");
    assert.deepEqual(await replies(page).evaluateAll(inputs => inputs.map(el => el.value)), values);
    await click(page, "Remove reply 1");
    assert.equal(await replies(page).first().inputValue(), values[1]);
    assert.equal(await add.isEnabled(), true);
  });

  test("A05 only untouched reply presets follow scope changes and removed replies stay removed", async t => {
    await connect("instagram");
    const page = await dashboard(t);
    await click(page, "New direct flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("DM only");
    await pick(page, "Target scope", "Incoming DM");
    assert.equal(await replies(page).count(), 0);
    await pick(page, "Target scope", "One post or Reel");
    await checkDefaults(page);
    await replies(page).first().fill("Custom reply");
    await pick(page, "Target scope", "Incoming DM");
    assert.equal(await replies(page).first().inputValue(), "Custom reply");
    for (let i = 3; i > 0; i--) await click(page, "Remove reply " + i);
    await pick(page, "Target scope", "One post or Reel");
    await page.getByLabel("Post ID", { exact: true }).fill("10177");
    assert.equal(await replies(page).count(), 0);
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    await page.reload();
    await click(page, "Edit DM only");
    await click(page, "Guided");
    assert.equal(await replies(page).count(), 0);
  });

  test("A05 pause and resume target the published version while edits stay private", async t => {
    const account = await connect("instagram");
    const page = await dashboard(t);
    await click(page, "New flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("Offer");
    await page.getByLabel("Post ID", { exact: true }).fill(account.externalId + "77");
    await click(page, "Save draft");
    await click(page, "Publish");
    await click(page, "Pause");
    await page.getByText("Paused · existing conversations continue").waitFor();
    await page.getByLabel("Opening DM", { exact: true }).fill("Keep this private.");
    await click(page, "Save draft");
    await click(page, "Resume");
    await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
    const { flows: [saved] } = await call("manage_flow", { action: "list", accountId: account.id });
    assert.equal(saved.enabled, true);
    assert.equal(saved.active.nodes[0].text, "Reply to get the link.");
    assert.equal(saved.draft.nodes[0].text, "Keep this private.");
  });

  test("A05 incomplete follow reminders cannot reveal the offer before verification", async () => {
    const { id: accountId } = await connect("instagram");
    const sample = await call("preview_flow", { accountId, sample: "conversation" });
    const flow = {
      ...sample, scope: { type: "media", mediaId: "10177" },
      reminders: { incompleteFollow: { delayMinutes: 20, text: "https://jobs.example.test/secret" } },
      nodes: [...sample.nodes, { id: "check", type: "follow", strict: true }, { id: "pending", type: "end" }],
      edges: [sample.edges[0], { from: "response", exit: "reply", to: "check" },
        { from: "check", exit: "yes", to: "offer" }, { from: "check", exit: "no", to: "pending" },
        { from: "check", exit: "unknown", to: "pending" }],
    };
    await assert.rejects(call("preview_flow", { accountId, flow }), /plain text reminder/i);
  });

  test("A05 keyboard edits to scope survive a cancelled reload", async t => {
    await connect("instagram");
    const page = await dashboard(t);
    await click(page, "New flow");
    await page.getByRole("button", { name: "Trigger", exact: true }).press("Enter");
    const scope = page.getByRole("combobox", { name: "Target scope" });
    await scope.press("Enter");
    const focused = name => eventually(() => page.getByRole("option", { name })
      .evaluate(el => el === document.activeElement), 2000);
    await focused("One post or Reel");
    await page.keyboard.type("All");
    await focused("All posts and Reels");
    await page.keyboard.press("Enter");
    await page.getByText("Every post and Reel on this profile can start the flow.").waitFor();
    const [dialog] = await Promise.all([
      page.waitForEvent("dialog"),
      page.evaluate(() => { setTimeout(() => location.reload(), 0); }),
    ]);
    assert.equal(dialog.type(), "beforeunload");
    await dialog.dismiss();
    assert.equal(await scope.innerText(), "All posts and Reels");
  });

  test("A05 oversized keyword lists focus the trigger before save", async t => {
    await connect("instagram");
    const page = await dashboard(t);
    await click(page, "New flow");
    await page.getByLabel("Flow name").fill("Jobs");
    await click(page, "Trigger");
    await page.getByLabel("Post ID", { exact: true }).fill("10177");
    await pick(page, "Comment trigger", "Keywords");
    const input = page.getByRole("textbox", { name: "Keywords" });
    await input.fill(Array.from({ length: 21 }, (_, i) => "job" + i).join("\n"));
    assert.equal(await page.getByRole("button", { name: "Save draft" }).isDisabled(), true);
    await click(page, "Check flow");
    assert.ok(await input.evaluate(el => el === document.activeElement));
    await input.fill("jobs");
    assert.equal(await page.getByRole("button", { name: "Save draft" }).isDisabled(), false);
  });

  test("A05 zero-minute reminders focus the delay and prevent saving", async t => {
    await connect("instagram");
    const page = await dashboard(t);
    await click(page, "New flow");
    await page.getByLabel("Flow name").fill("Jobs");
    await click(page, "Trigger");
    await page.getByLabel("Post ID", { exact: true }).fill("10177");
    await click(page, "Settings");
    await page.getByRole("switch", { name: "Unclicked link reminder" }).click();
    await page.getByLabel("Unclicked link reminder text").fill("Still looking?");
    const delay = page.getByLabel("Unclicked link delay in minutes");
    await delay.fill("0");
    await click(page, "Check flow");
    assert.ok(await delay.evaluate(el => el === document.activeElement));
    assert.equal(await page.getByRole("button", { name: "Save draft" }).isDisabled(), true);
    await delay.fill("1");
    assert.equal(await page.getByRole("button", { name: "Save draft" }).isDisabled(), false);
  });

  test("A05 phone shows the opener before one possible public reply", async t => {
    await connect("instagram");
    const page = await dashboard(t);
    await click(page, "New flow");
    await click(page, "Guided");
    await page.getByLabel("Opening DM", { exact: true }).fill("Send me a reply");
    await page.getByLabel("Public reply 1").fill("See DMs");
    await page.getByLabel("Public reply 2").fill("Sent");
    const text = await page.getByRole("region", { name: "Phone preview" }).innerText();
    assert.match(text, /Send me a reply.*One possible public reply.*See DMs.*Recipient replies/s);
    assert.doesNotMatch(text, /Sent/);
  });
}
