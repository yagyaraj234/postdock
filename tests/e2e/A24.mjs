import assert from "node:assert/strict";
import test from "node:test";

export default function ({ open, login, navigate, connect, click, pick, call, event, webhook, stop, start, eventually, deliveries }) {
  test("A24 Visual branches stay locked through a Guided edit and simulate each exit", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "New flow");
    await click(page, "Trigger");
    await page.getByLabel("Flow name").fill("Paths");
    await page.getByLabel("Post ID", { exact: true }).fill("10177");
    await click(page, "Close panel");
    await click(page, "Step list");
    await click(page, "Add delay");
    await page.getByLabel("Delay in minutes").fill("8");
    await pick(page, "Next target", "Message · offer");
    await click(page, "Add weighted split");
    await page.getByLabel("Path A (%)").fill("25");
    await page.getByLabel("Path B (%)").fill("75");
    await pick(page, "A target", "Message · offer");
    await pick(page, "B target", "Delay · delay");
    await click(page, "Add condition");
    await pick(page, "Compare field", "role");
    await page.getByLabel("Question purpose").fill("Jobs");
    await page.getByLabel("Compare choice").fill("Design");
    await pick(page, "Yes target", "Weighted split · split");
    await pick(page, "No target", "Message · offer");
    await pick(page, "Absent target", "Delay · delay");
    await click(page, "Wait for reply · response");
    await pick(page, "Reply target", "Condition · condition");
    await click(page, "Guided");
    await page.getByText(/custom paths.*locked/i).waitFor();
    await page.getByLabel("Opening DM", { exact: true }).fill("Updated");
    await click(page, "Save draft");
    await page.getByText("Saved · revision 1", { exact: true }).waitFor();
    const { flows: [{ draft }] } = await call("manage_flow", { accountId, action: "list" });
    assert.equal(draft.nodes.find(n => n.id === "open").text, "Updated");
    assert.equal(draft.edges.length, 8);
    const simulator = page.getByLabel("Conversation simulator");
    await simulator.getByLabel("Sample comment").fill("jobs");
    for (const [choice, exit] of [["", "absent"], ["Design", "yes"], ["Sales", "no"]]) {
      await simulator.getByLabel("Sample role for Jobs").fill(choice);
      await click(simulator, "Simulate comment");
      await simulator.getByText("Waiting for a reply.").waitFor();
      await click(simulator, "Reply");
      await simulator.getByText("role → " + exit, { exact: true }).waitFor();
      if (!choice) await simulator.getByText(/Wait 8 minutes/).waitFor();
      if (exit === "yes") await simulator.getByText(/25%.*75%/).waitFor();
    }
    assert.deepEqual(await call("list_posts", { accountId }), []);
  });

  test("A24 an overdue delay resumes once after restart on the paused original version", async () => {
    const profile = await connect("instagram");
    const accountId = profile.id;
    const draft = await call("preview_flow", { accountId, sample: "conversation" });
    draft.scope = { type: "media", mediaId: "10177" };
    draft.nodes.push({ type: "delay", id: "later", minutes: 1 });
    draft.edges[1].to = "later";
    draft.edges.push({ from: "later", exit: "next", to: "offer" });
    const save = args => call("manage_flow", { accountId, action: "save", name: "Later", draft, ...args });
    const publish = ({ id, revision }) => call("manage_flow", { accountId, action: "publish", id, revision });
    const { flows: [current] } = await publish((await save({ requestId: crypto.randomUUID() })).flows[0]);
    await webhook(event(profile, { id: "840" }));
    const published = () => call("list_posts", { accountId, status: "published" });
    await eventually(async () => (await published()).length === 1);
    const reply = JSON.stringify({ object: "instagram", entry: [{ id: profile.externalId, messaging: [{
      sender: { id: "44" }, recipient: { id: profile.externalId }, timestamp: Date.now(),
      message: { mid: "proceed", text: "yes" },
    }] }] });
    await Promise.all([webhook(reply), webhook(reply)]);
    const { id, revision } = current;
    const { flows: [paused] } = await call("manage_flow", { accountId, id, action: "pause", revision });
    draft.nodes.find(n => n.id === "offer").text = "Replacement";
    await publish((await save({ id, revision: paused.revision })).flows[0]);
    assert.equal((await published()).length, 1);
    await stop();
    try {
      const clock = encodeURIComponent("const now = Date.now; Date.now = () => now() + 61000;");
      await start({ NODE_OPTIONS: "--import=data:text/javascript," + clock });
      await eventually(async () => (await published()).length === 2);
      await webhook(reply);
      assert.deepEqual(deliveries().filter(d => d.recipient?.id === "44")
        .map(d => d.message.text.split("\n")[0]), ["Here is the link."]);
    } finally {
      await stop();
      await start();
    }
  });

  test("A24 a pending question offers choices even after a simulated reminder", async t => {
    const { id: accountId } = await connect("instagram");
    const draft = await call("preview_flow", { accountId, sample: "conversation" });
    draft.scope = { type: "media", mediaId: "10177" };
    draft.reminders = { unclickedLink: { delayMinutes: 5, text: "Reminder" } };
    draft.nodes.push(
      { type: "question", id: "ask", field: "city", purpose: "Jobs", choices: ["Pune", "Delhi"] },
      { type: "condition", id: "route", field: "city", purpose: "Jobs", operator: "equals", value: "Pune" },
      { type: "end", id: "done" },
    );
    draft.edges.push({ from: "offer", exit: "next", to: "ask" },
      ...["answered", "skip"].map(exit => ({ from: "ask", exit, to: "route" })),
      ...["yes", "no", "absent"].map(exit => ({ from: "route", exit, to: "done" })));
    await call("manage_flow", { accountId, action: "save", name: "Question", draft, requestId: crypto.randomUUID() });
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "Edit Question");
    await click(page, "Preview");
    const simulator = page.getByLabel("Conversation simulator");
    await simulator.getByLabel("Sample comment").fill("jobs");
    await click(simulator, "Simulate comment");
    await click(simulator, "Reply");
    await simulator.getByText("Reminder", { exact: true }).waitFor();
    await click(simulator, "Answer · Pune");
    await simulator.getByText("city → yes").waitFor();
  });
}
