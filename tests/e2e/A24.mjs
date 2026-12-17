import assert from "node:assert/strict";
import test from "node:test";

export default function ({ open, login, navigate, connect, click, pick, call }) {
  test("A24 Visual branches stay locked through a Guided edit and simulate each exit", async t => {
    const { id: accountId } = await connect("instagram");
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "New flow");
    await page.getByLabel("Flow name").fill("Paths");
    await page.getByLabel("Post ID", { exact: true }).fill("10177");
    await click(page, "Visual");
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
}
