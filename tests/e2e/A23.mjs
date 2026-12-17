import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

export default function ({ connect, open, login, navigate, click, call, pick, stop, start, eventually, secret, webhook, event }) {
  async function workspace(t) {
    const profile = await connect("instagram");
    const accountId = profile.id;
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "Private audience");
    await click(page, "Form exports");
    const history = async () => (await call("manage_flow", { accountId, action: "exports" })).exports;
    return { page, accountId, history, profile };
  }

  test("A23 replay writes one mapped simulated sheet row and sends no DM", async t => {
    const { page, accountId, history } = await workspace(t);
    await page.getByLabel("Sheet name").fill("Applications");
    await page.getByLabel("Column name").fill("Location");
    await click(page, "Approve mapping");
    const submission = randomUUID();
    await page.getByLabel("Submission ID").fill(submission);
    await page.getByLabel("Form answer").fill("=Synthetic");
    await page.getByLabel("Consent to export").check();
    for (let i = 0; i < 2; i++) {
      await click(page, "Submit form");
      await page.getByText("Simulated row · Location = '=Synthetic", { exact: true }).waitFor();
    }
    const rows = await history();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "simulated");
    assert.equal(rows[0].attempts, 1);
    assert.doesNotMatch(JSON.stringify(rows), /Synthetic|Applications/);
    assert.deepEqual(await call("list_posts", { accountId }), []);
  });

  test("A23 reconnect requires owner review while temporary failures recover independently after restart", async t => {
    const { page, accountId, history } = await workspace(t);
    await page.getByLabel("Sheet name").fill("Jobs");
    await page.getByLabel("Column name").fill("Area");
    await click(page, "Approve mapping");
    async function submit(scenario) {
      await page.getByLabel("Form answer").fill("West");
      await page.getByLabel("Consent to export").check();
      await pick(page, "Simulate result", scenario);
      await click(page, "Submit form");
    }
    await submit("Expired connection");
    await page.getByText("Reconnect required", { exact: true }).waitFor();
    assert.equal((await history())[0].status, "reconnect");
    await click(page, "Reconnect and retry");
    await page.getByText("Simulated row · Area = West", { exact: true }).waitFor();
    await click(page, "New submission");
    await submit("Temporary error");
    await page.getByText("Temporary error · retry scheduled", { exact: true }).waitFor();
    await stop();
    await start();
    await eventually(async () => (await history()).filter(row => row.status === "simulated").length === 2, 20000);
    assert.deepEqual((await history()).map(row => row.attempts), [2, 2]);
    await page.reload();
    await click(page, "Private audience");
    await click(page, "Form exports");
    await submit("Persistent error");
    await eventually(async () => (await history())[0]?.status === "exhausted", 20000);
    assert.equal((await history())[0].attempts, 3);
    assert.deepEqual(await call("list_posts", { accountId }), []);
  });

  test("A23 rejects unapproved destinations and unconsented fields, isolates mappings by account", async t => {
    const { page, history, accountId } = await workspace(t);
    await pick(page, "Audience field", "email");
    await pick(page, "Export destination", "HTTPS webhook");
    await page.getByLabel("Column name").fill("Contact");
    const target = page.getByLabel("Webhook URL");
    for (const url of ["https://127.0.0.1/leads", "https://hooks.example.test/leads?redirect=http://[::1]"]) {
      await target.fill(url);
      await click(page, "Approve mapping");
      await page.getByText("Use the approved HTTPS webhook only. Redirects are disabled.").waitFor();
      assert.equal(await page.getByLabel("Form answer").count(), 0);
    }
    await target.fill("https://hooks.example.test/leads");
    await click(page, "Approve mapping");
    await page.getByLabel("Form answer").fill("sample@example.test");
    await click(page, "Submit form");
    await page.getByText("Confirm consent for this field and destination.").waitFor();
    assert.deepEqual(await history(), []);
    await page.getByLabel("Consent to export").check();
    await click(page, "Submit form");
    await page.getByText("Simulated webhook · Contact = sample@example.test").waitFor();
    await page.getByLabel("Form answer").fill("other@example.test");
    await page.getByLabel("Consent to export").check();
    await click(page, "Submit form");
    await page.getByText("Submission ID already used. Review the original export.").waitFor();
    assert.equal((await history()).length, 1);
    assert.doesNotMatch(JSON.stringify(await history()), /example|Contact/);
    await pick(page, "Export destination", "Google Sheets");
    await page.getByLabel("Sheet name").fill("Review");
    await click(page, "Approve mapping");
    await page.getByLabel("Approved mapping").getByText(/Review/).waitFor();
    const other = await connect("instagram", { token: secret() + "-202", externalId: "202" });
    await page.reload();
    await pick(page, "Flow profile", /202/);
    await click(page, "Private audience");
    await click(page, "Form exports");
    await page.getByLabel("Sheet name").waitFor();
    assert.equal(await page.getByLabel("Approved mapping").count(), 0);
    assert.deepEqual((await call("manage_flow", { accountId: other.id, action: "exports" })).exports, []);
    await stop();
    try {
      await start({ MCP_ACCOUNT_IDS: other.id });
      await assert.rejects(call("manage_flow", { accountId, action: "exports" }), /outside MCP access/);
    } finally {
      await stop();
      await start();
    }
  });

  test("A23 exports only the reviewed lead for its consented purpose and respects erasure on retry", async t => {
    const { page, accountId, profile, history } = await workspace(t);
    const draft = await call("preview_flow", { accountId, sample: "conversation" });
    draft.scope = { type: "media", mediaId: "10177" };
    draft.nodes.push({ id: "email", field: "email", type: "question", purpose: "Job alerts" });
    draft.edges[1].to = "email";
    for (const exit of ["answered", "skip"]) draft.edges.push({ from: "email", to: "offer", exit });
    const { flows: [saved] } = await call("manage_flow", {
      action: "save", accountId, draft, name: "Lead", requestId: randomUUID(),
    });
    await call("manage_flow", { action: "publish", accountId, id: saved.id, revision: saved.revision });
    await webhook(event(profile, { id: "4044", from: { id: "44" } }));
    const published = n => eventually(async () =>
      (await call("list_posts", { accountId, status: "published" })).length === n);
    await published(1);
    let count = 1;
    for (const text of ["yes", "YES synthetic@example.org"]) {
      await webhook(JSON.stringify({ object: "instagram", entry: [{ id: profile.externalId, messaging: [{
        sender: { id: "44" }, recipient: { id: profile.externalId }, timestamp: Date.now(),
        message: { mid: randomUUID(), text },
      }] }] }));
      await published(++count);
    }
    await pick(page, "Audience field", "email");
    await click(page, "Review answers");
    await page.getByText("synthetic@example.org", { exact: true }).waitFor();
    await page.getByLabel("Sheet name").fill("Applications");
    await page.getByLabel("Column name").fill("Applicant");
    await click(page, "Approve mapping");
    await page.getByLabel("Form answer").waitFor();
    const lead = page.getByRole("button", { name: /^Export Contact / });
    await lead.click();
    await page.getByText("Review the current answer and match its field and purpose.").waitFor();
    assert.deepEqual(await history(), []);
    await page.getByLabel("Export purpose").fill("Job alerts");
    await click(page, "Approve mapping");
    await pick(page, "Simulate result", "Expired connection");
    await lead.click();
    await page.getByText("Reconnect required", { exact: true }).waitFor();
    await click(page, "New submission");
    await pick(page, "Simulate result", "Success");
    await lead.click();
    await page.getByText("Simulated row · Applicant", { exact: true }).waitFor();
    await click(page, "Erase contact");
    await click(page, "Erase and opt out");
    await page.getByText("Contact erased and opted out.").waitFor();
    assert.equal(await page.getByText(/synthetic@example.org/).count(), 0);
    await click(page, "Reconnect and retry");
    await page.getByText("Review the current answer and match its field and purpose.").waitFor();
    assert.equal((await history()).filter(row => row.status === "simulated").length, 1);
    assert.equal((await call("list_posts", { accountId })).length, count);
  });

  test("A23 unreadable export after a key change cannot stall scheduled deliveries", async t => {
    const { page, history } = await workspace(t);
    await page.getByLabel("Sheet name").fill("Review");
    await page.getByLabel("Column name").fill("Area");
    await click(page, "Approve mapping");
    await page.getByLabel("Form answer").fill("West");
    await page.getByLabel("Consent to export").check();
    await pick(page, "Simulate result", "Temporary error");
    await click(page, "Submit form");
    await page.getByText("Temporary error · retry scheduled", { exact: true }).waitFor();
    await stop();
    try {
      await start({ ACCOUNT_KEY: secret() });
      const { id: accountId } = await connect("telegram", { chatId: "-723", token: "123:" + secret() });
      await call("save_post", {
        channel: "telegram", accountId, requestId: randomUUID(), kind: "text", body: "Synthetic",
        action: "schedule", scheduledAt: new Date(Date.now() + 2000).toISOString(),
      });
      await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 1);
      assert.equal((await history())[0].status, "canceled");
    } finally {
      await stop();
      await start();
    }
  });
}
