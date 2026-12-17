import assert from "node:assert/strict";
import test from "node:test";
import { call, profile } from "./harness";

test("scoped rich DMs need consent and cannot silently downgrade to text or activate outside simulation", async () => {
  const { id: accountId } = await profile("116");
  const other = await profile("117");
  const draft = await call("preview_flow", { accountId, sample: "conversation" });
  draft.scope = { type: "profile" };
  const [open, , offer] = draft.nodes;
  offer.rich = { type: "cards" };
  const preview = () => call("preview_flow", { accountId, flow: draft });
  try {
    process.env.MCP_ACCOUNT_IDS = accountId;
    await assert.rejects(call("manage_flow", { action: "list", accountId: other.id }), /outside MCP/);
    open.rich = offer.rich;
    await assert.rejects(preview(), /open.*reply/i);
    delete open.rich;
    offer.links[0].url = "javascript:alert(1)";
    await assert.rejects(preview(), /offer.*HTTPS/);
    offer.links[0].url = "https://example.test";
    const { flows: [saved] } = await call("manage_flow", {
      action: "save", name: "Card", draft, accountId, requestId: crypto.randomUUID(),
    });
    const publish = () => call("manage_flow", {
      action: "publish", accountId, id: saved.id, revision: saved.revision,
    });
    process.env.POSTDOCK_SIMULATION = "0";
    await assert.rejects(publish(), /offer.*simulation/i);
    process.env.POSTDOCK_SIMULATION = "1";
    assert.deepEqual((await publish()).flows[0].active.nodes[2].rich, { type: "cards" });
  } finally {
    delete process.env.MCP_ACCOUNT_IDS;
    process.env.POSTDOCK_SIMULATION = "1";
  }
});

test("raw URLs in rich message copy cannot bypass the card link limit", async () => {
  const { id: accountId } = await profile("118");
  const flow = await call("preview_flow", { accountId, sample: "conversation" });
  flow.scope = { type: "profile" };
  const offer = flow.nodes[2];
  offer.rich = { type: "cards" };
  offer.text = "Also visit https://example.test";
  offer.links = ["Design", "Sales", "Support"].map(label => ({ label, url: "https://example.test/" + label }));
  await assert.rejects(call("preview_flow", { accountId, flow }), /offer.*label/i);
});

test("a profile without messaging approval identifies the first unsupported rich step", async () => {
  process.env.POSTDOCK_SIMULATION = "0";
  const { id: accountId } = await profile("119").finally(() => { process.env.POSTDOCK_SIMULATION = "1"; });
  const draft = await call("preview_flow", { accountId, sample: "conversation" });
  draft.scope = { type: "profile" };
  draft.nodes[2].rich = { type: "cards" };
  const { flows: [saved] } = await call("manage_flow", {
    action: "save", name: "Unavailable", draft, accountId, requestId: crypto.randomUUID(),
  });
  await assert.rejects(call("manage_flow", {
    action: "publish", accountId, id: saved.id, revision: saved.revision,
  }), /offer.*media.*unavailable/i);
});
