import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { testDatabaseUrl } from "../database.mjs";
import assert from "node:assert/strict";
import test from "node:test";

export default function({ open, connect, login, navigate, click, call, event, webhook, deliveries, eventually, start, stop, secret, base, pick }) {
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

  test("A14 walkthrough pins the reviewed Hyderabad Reel and shows scoped conversion estimates after restart", async t => {
    const hyd = await connect("instagram");
    const accountId = hyd.id;
    const page = await open(t);
    page.setDefaultTimeout(12000);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "New flow");
    await click(page, "Guided");
    await page.getByLabel("Flow name").fill("Hyderabad");
    await pick(page, "Target scope", "Upcoming post");
    const original = "https://jobs.example.test/hyd";
    await page.getByLabel("Offer message link 1 URL").fill(original);
    await click(page, "Require verified follow");
    for (const label of ["Incomplete follow", "Unclicked link"]) {
      await page.getByRole("switch", { name: label + " reminder" }).click();
      await page.getByLabel(label + " reminder text").fill(label);
    }
    await click(page, "Visual");
    await click(page, "Preview");
    const preview = page.getByRole("region", { name: "Phone preview" });
    await preview.getByText(/Verified follower/).waitFor();
    assert.ok((await preview.innerText()).includes(original));
    await click(page, "Guided");
    await click(page, "Save draft");
    await click(page, "Publish");
    await page.getByText("Available for attachment").waitFor();
    await page.keyboard.press("Escape");

    const flow = (action, args = {}) => call("manage_flow", { accountId, action, ...args });
    const { flows: [source] } = await flow("list");
    const { id, revision, activeVersionId, name, draft } = source;
    const blr = await connect("instagram", { token: secret() + "-202", externalId: "202" });
    const { flows: [copy] } = await flow("copy", {
      id, revision, destinationId: blr.id, name: "Bangalore", requestId: randomUUID(),
    });
    assert.equal(copy.enabled, false);
    assert.equal(copy.draft.scope.type, "unset");
    const link = draft => draft.nodes.find(n => n.links?.length).links[0];
    assert.equal(link(copy.draft).url, "");
    const destination = { accountId: blr.id, id: copy.id };
    copy.draft.scope = { type: "media", mediaId: "20277" };
    link(copy.draft).url = "https://jobs.example.test/blr";
    const { flows: [saved] } = await flow("save", {
      ...destination, name: copy.name, revision: copy.revision, draft: copy.draft,
    });
    await assert.rejects(flow("publish", { ...destination, revision: saved.revision }), /review/i);
    const { flows: [reviewed] } = await flow("review", { ...destination, revision: saved.revision });
    await flow("publish", { ...destination, revision: reviewed.revision });

    const reel = await call("save_post", {
      accountId, action: "schedule", scheduledAt: new Date(Date.now() + 3000).toISOString(), requestId: randomUUID(),
      channel: "instagram", kind: "video", body: "Hyderabad jobs", mediaUrl: "https://example.test/hyd.mp4",
      automation: { enabled: true, flowVersionId: activeVersionId },
    });
    const posts = status => call("list_posts", { accountId, status });
    await eventually(async () => (await posts("published")).some(p =>
      p.id === reel.id && p.remoteId === "701" && p.automation.state === "bound"), 30000);
    const comment = id => event(hyd, { id: "55" + id, from: { id }, media: { id: "701" } });
    const reply = id => webhook(JSON.stringify({ object: "instagram", entry: [{
      id: hyd.externalId, messaging: [{ sender: { id }, recipient: { id: hyd.externalId },
        timestamp: Date.now(), message: { mid: randomUUID(), text: "yes" } }],
    }] }));
    const sent = () => deliveries().filter(d => d.recipient);
    await Promise.all([webhook(comment("14101")), webhook(comment("14101"))]);
    await eventually(async () => (await posts("published")).length === 3);
    assert.deepEqual(sent().map(d => [d.account, d.recipient.comment_id]), [["101", "5514101"]]);
    await webhook(comment("14102"));
    await eventually(async () => (await posts("published")).length === 5);
    const replies = (await posts("published")).filter(p => p.kind === "reply");
    assert.deepEqual(replies.map(p => p.commentId).sort(), ["5514101", "5514102"]);
    assert.ok(replies.every(p => draft.publicReplies.includes(p.body)));
    const { flows: [paused] } = await flow("pause", { id, revision });
    link(draft).url = "https://jobs.example.test/replacement";
    const { flows: [edit] } = await flow("save", { id, name, revision: paused.revision, draft });
    const { flows: [changed] } = await flow("publish", { id, revision: edit.revision });
    assert.equal(changed.enabled, false);
    assert.notEqual(changed.activeVersionId, activeVersionId);
    await webhook(comment("14103"));
    await reply("14101");
    await eventually(async () => (await flow("outcomes")).outcomes.some(r => r.follow === "unknown" && r.status === "waiting"));
    assert.equal(sent().length, 2);
    await reply("14101");
    await reply("14102");
    await eventually(async () => (await posts("published")).length === 7);
    const offers = sent().filter(d => d.recipient.id);
    assert.equal(offers.length, 2);
    const clicked = offers.find(d => d.recipient.id === "14101").message.text.split("Open: ")[1];
    assert.equal(new URL(clicked).origin, base);
    const response = await page.request.get(clicked, { maxRedirects: 0 });
    assert.equal(response.headers().location, original);
    const reminders = await posts("scheduled");
    assert.equal(reminders.length, 2);
    await stop();
    // Advance only these synthetic deadlines while the scheduler is stopped.
    const sql = postgres(testDatabaseUrl(process.env.TEST_DATABASE_URL).href);
    try {
      for (const row of reminders)
        await sql`update posts set scheduled_at = now() - interval '1 second' where id = ${row.id}`;
    } finally {
      await sql.end();
    }
    try {
      await start({ MCP_SCOPE: "full", MCP_ACCOUNT_IDS: accountId });
      await assert.rejects(flow("report", { accountId: blr.id }), /account|denied|scope/i);
      await eventually(async () => (await posts("published")).length === 8 && (await posts("cancelled")).length === 1);
      assert.deepEqual(sent().slice(4).map(d => [d.recipient.id, d.message.text]), [["14102", "Unclicked link"]]);
      const { report } = await flow("report", { mediaId: "701" });
      assert.equal(report.length, 1);
      const [row] = report;
      assert.equal(row.versionId, activeVersionId);
      assert.deepEqual([row.eligiblePeople, row.checks, row.unknownChecks, row.linksSent, row.estimatedClicks, row.remindersSent],
        [2, 3, 1, 2, 1, 1]);

      await page.reload();
      await navigate(page, "Analytics");
      await pick(page, "Instagram account", /101$/);
      const outcomes = page.getByRole("region", { name: "Conversation outcomes" });
      await click(outcomes, "Load report");
      await outcomes.getByText(new RegExp(activeVersionId.slice(0, 8))).waitFor();
      await outcomes.getByText("1 / 2 estimated clicks per eligible person").waitFor();
      await outcomes.getByText("1 reminder sent").waitFor();
      await pick(page, "Instagram account", /202$/);
      await click(outcomes, "Load report");
      await outcomes.getByText("No matches in this period.").waitFor();
    } finally {
      await stop();
      await start();
    }
  });
}
