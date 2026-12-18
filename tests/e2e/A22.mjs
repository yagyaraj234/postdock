import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

export default function ({ connect, open, login, navigate, click, pick, call, webhook, event, eventually }) {
  test("A22 owner exports one reviewed field and erases all answers and segment membership", async t => {
    const profile = await connect("instagram");
    const accountId = profile.id;
    const draft = await call("preview_flow", { accountId, sample: "conversation" });
    draft.scope = { type: "media", mediaId: "10177" };
    draft.nodes.push(...["email", "phone"].map(field => ({
      id: field, field, type: "question", purpose: "Job alerts",
    })));
    draft.edges[1].to = "email";
    for (const exit of ["answered", "skip"]) draft.edges.push(
      { from: "email", to: "phone", exit }, { from: "phone", to: "offer", exit },
    );
    const { flows: [saved] } = await call("manage_flow", {
      action: "save", accountId, draft, name: "Contact", requestId: randomUUID(),
    });
    await call("manage_flow", { action: "publish", accountId, id: saved.id, revision: saved.revision });
    const { segmentId } = await call("manage_audience", { accountId, action: "save", name: "Leads", field: "email" });
    const published = async count => eventually(async () =>
      (await call("list_posts", { accountId, status: "published" })).length === count);
    let count = 0;
    for (const sender of ["44", "45"]) {
      await webhook(event(profile, { id: "40" + sender, from: { id: sender } }));
      await published(++count);
      for (const text of ["yes", "YES synthetic@example.org", "YES +9198765432" + sender]) {
        await webhook(JSON.stringify({ object: "instagram", entry: [{ id: profile.externalId, messaging: [{
          sender: { id: sender }, recipient: { id: profile.externalId }, timestamp: Date.now(),
          message: { mid: randomUUID(), text },
        }] }] }));
        await published(++count);
      }
    }
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "Private audience");
    await pick(page, "Audience field", "email");
    await click(page, "Review answers");
    await page.getByText("synthetic@example.org", { exact: true }).first().waitFor();
    const contacts = page.getByRole("group", { name: /^Contact [a-f0-9]+$/ });
    assert.equal(await contacts.count(), 2);
    const [download] = await Promise.all([page.waitForEvent("download"), click(page, "Export email")]);
    const rows = JSON.parse(await readFile(await download.path(), "utf8"));
    assert.deepEqual(rows, [{ email: "synthetic@example.org" }, { email: "synthetic@example.org" }]);
    await pick(page, "Audience field", "phone");
    await click(page, "Review answers");
    const first = await contacts.filter({ hasText: "+919876543244" }).getAttribute("aria-label");
    const second = await contacts.filter({ hasText: "+919876543245" }).getAttribute("aria-label");
    assert.notEqual(first, second);
    await pick(page, "Audience field", "email");
    await click(page, "Review answers");
    await click(page.getByRole("group", { name: first, exact: true }), "Erase contact");
    await page.getByText("Erase " + first + "?").waitFor();
    await click(page, "Erase and opt out");
    await page.getByText("Contact erased and opted out.").waitFor();
    assert.deepEqual(await call("manage_audience", { accountId, action: "count", segmentId }), { count: 1 });
    assert.deepEqual(await call("manage_audience", { accountId, action: "count", field: "phone" }), { count: 1 });
    await pick(page, "Audience field", "phone");
    await click(page, "Review answers");
    await page.getByRole("group", { name: second, exact: true }).getByText("+919876543245").waitFor();
    assert.equal(await contacts.count(), 1);
    await webhook(event(profile, { id: "402" }));
    assert.equal((await call("list_posts", { accountId })).length, count);
  });

  test("A22 visual questions survive a guided edit and preview both exits", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "New flow");
    await click(page, "Trigger");
    await page.getByLabel("Flow name").fill("Survey");
    await page.getByLabel("Post ID", { exact: true }).fill("10177");
    await click(page, "Close panel");
    await click(page, "Add question");
    await pick(page, "Audience field", "role");
    await page.getByLabel("Purpose").fill("Choose jobs");
    await page.getByLabel("Choices").fill("Design\nEngineering");
    await pick(page, "Answered target", "Message · offer");
    await click(page, "Add end");
    await click(page, "Question · question");
    await pick(page, "Skip target", "End · end");
    await click(page, "Wait for reply · response");
    await pick(page, "Reply target", "Question · question");
    await click(page, "Guided");
    await page.getByText(/custom paths.*locked/i).waitFor();
    await page.getByLabel("Opening DM", { exact: true }).fill("Interested?");
    await page.getByLabel("Phone preview").getByText(/Optional role/).waitFor();
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const { flows: [{ draft }] } = await call("manage_flow", { accountId, action: "list" });
    assert.deepEqual(draft.nodes.find(n => n.type === "question"), {
      type: "question", id: "question", purpose: "Choose jobs", field: "role", choices: ["Design", "Engineering"],
    });
    const simulator = page.getByLabel("Conversation simulator");
    await simulator.getByLabel("Sample comment").fill("jobs");
    for (const choice of ["Skip question", "Answer question"]) {
      await click(simulator, "Simulate comment");
      await simulator.getByText("Waiting for a reply.").waitFor();
      await click(simulator, "Reply");
      await simulator.getByText(/Optional role/).waitFor();
      await click(simulator, choice);
      await simulator.getByText(choice === "Skip question" ? "Question skipped." : /Here is the link/).waitFor();
    }
    assert.deepEqual(await call("list_posts", { accountId }), []);
  });
}
