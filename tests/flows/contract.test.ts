import assert from "node:assert/strict";
import test from "node:test";
import { call, profile } from "./harness";

function direct(accountId: string) {
  return {
    version: 1, accountId, scope: { type: "media", mediaId: "123" },
    trigger: { type: "keywords", keywords: ["jobs"] }, entry: "open",
    nodes: [{ id: "open", type: "message", text: "Hyderabad" }],
    edges: [],
  };
}

test("a second private reply before a response identifies the offending step", async () => {
  const { id: accountId } = await profile();
  const flow = direct(accountId);
  await assert.rejects(call("preview_flow", { accountId, flow: {
    ...flow, nodes: [...flow.nodes, { id: "extra", type: "message", text: "Again" }],
    edges: [{ from: "open", exit: "next", to: "extra" }],
  } }), /extra.*response/i);
});

test("legacy rule and direct flow preview the same private and public replies", async () => {
  const { id: accountId } = await profile();
  const rule = await call("save_rule", {
    requestId: crypto.randomUUID(), accountId, keyword: "jobs", mediaId: "123",
    dm: "Hyderabad", reply: "Sent", enabled: true,
  });
  const expected = { dm: "Hyderabad", publicReplies: ["Sent"] };
  assert.deepEqual(await call("preview_flow", { accountId, ruleId: rule.id }), expected);
  assert.deepEqual(await call("preview_flow", {
    accountId, flow: { ...direct(accountId), publicReplies: ["Sent"] },
  }), expected);
});

test("flow preview accepts 15 public reply variations and rejects a sixteenth", async () => {
  const { id: accountId } = await profile();
  const preview = (publicReplies: string[]) =>
    call("preview_flow", { accountId, flow: { ...direct(accountId), publicReplies } });
  const replies = Array.from({ length: 15 }, (_, i) => `Reply ${i + 1}`);
  assert.deepEqual((await preview(replies)).publicReplies, replies);
  await assert.rejects(preview([...replies, "Reply 16"]), /publicReplies/);
});

test("a scoped preview rejects another profile without editing saved rules", async () => {
  const { id: accountId } = await profile();
  const { id: other } = await profile("102");
  const rule = await call("save_rule", {
    requestId: crypto.randomUUID(), accountId, keyword: "work", mediaId: "124",
    dm: "Local offer", enabled: true,
  });
  process.env.MCP_ACCOUNT_IDS = accountId;
  try {
    const before = await call("list_rules");
    assert.ok(before.some((r: { id: string }) => r.id === rule.id));
    await assert.rejects(call("preview_flow", { accountId, flow: direct(other) }), /account/i);
    await assert.rejects(call("preview_flow", { accountId: other, flow: direct(other) }), /outside MCP/i);
    assert.deepEqual(await call("list_rules"), before);
  } finally {
    delete process.env.MCP_ACCOUNT_IDS;
  }
});

test("moving a step does not change the preview", async () => {
  const { id: accountId } = await profile();
  const flow = { ...direct(accountId), layout: { open: { x: 16, y: -18 } } };
  assert.deepEqual(await call("preview_flow", { accountId, flow }), { dm: "Hyderabad", publicReplies: [] });
});

test("broken graph references identify the affected step", async () => {
  const { id: accountId } = await profile();
  const flow = direct(accountId);
  const preview = (patch: object) => call("preview_flow", { accountId, flow: { ...flow, ...patch } });
  await assert.rejects(preview({ edges: [{ from: "open", exit: "next", to: "gone" }] }), /open.*gone/);
  await assert.rejects(preview({ entry: "gone" }), /gone.*entry/i);
  await assert.rejects(preview({ nodes: [...flow.nodes, ...flow.nodes] }), /open.*duplicate/i);
  await assert.rejects(preview({ edges: [{ from: "gone", exit: "next", to: "open" }] }), /gone.*missing/i);
});

function conversation(accountId: string) {
  const flow = direct(accountId);
  return {
    ...flow, nodes: [...flow.nodes, { id: "response", type: "wait" },
      { id: "offer", type: "message", text: "Apply", links: [{ label: "Job", url: "https://example.test/job" }] }],
    edges: [{ from: "open", exit: "next", to: "response" }, { from: "response", exit: "reply", to: "offer" }],
  };
}

test("a qualifying reply permits another DM, a wait without an opener does not", async () => {
  const { id: accountId } = await profile();
  const flow = conversation(accountId);
  assert.equal((await call("preview_flow", { accountId, flow })).dm, "Hyderabad");
  await assert.rejects(call("preview_flow", { accountId, flow: { ...flow, entry: "response" } }), /response.*opener/i);
});

test("loops and unreachable steps cannot be published", async () => {
  const { id: accountId } = await profile();
  const flow = conversation(accountId);
  const cycle = [...flow.edges, { from: "offer", exit: "next", to: "open" }];
  await assert.rejects(call("preview_flow", { accountId, flow: { ...flow, edges: cycle } }), /cycle/i);
  await assert.rejects(call("preview_flow", { accountId, flow: { ...flow, edges: [] } }), /unreachable/i);
});

test("follow checks require a response and one edge for each named exit", async () => {
  const { id: accountId } = await profile();
  const flow = conversation(accountId);
  const nodes = [...flow.nodes, { id: "check", type: "follow", strict: true }, { id: "stop", type: "end" }];
  const edges = [
    flow.edges[0], { from: "response", exit: "reply", to: "check" },
    { from: "check", exit: "yes", to: "offer" }, { from: "check", exit: "no", to: "stop" },
    { from: "check", exit: "unknown", to: "stop" },
  ];
  const preview = (connections: typeof edges) => call("preview_flow", {
    accountId, flow: { ...flow, nodes, edges: connections },
  });
  assert.equal((await preview(edges)).dm, "Hyderabad");
  await assert.rejects(preview(edges.slice(0, 4)), /check.*unknown/i);
  await assert.rejects(preview([...edges, edges[2]]), /check.*yes/i);
  await assert.rejects(preview([{ from: "open", exit: "next", to: "check" }, ...edges.slice(1)]), /check.*response/i);
  await assert.rejects(preview([...edges, { from: "stop", exit: "reply", to: "offer" }]), /stop.*reply/i);
});

test("activation requires explicit scope, trigger and complete content", async () => {
  const { id: accountId } = await profile();
  const flow = direct(accountId);
  const preview = (patch: object) => call("preview_flow", { accountId, flow: { ...flow, ...patch } });
  await assert.rejects(preview({ scope: { type: "media", mediaId: "" } }), /media/i);
  await assert.rejects(preview({ scope: { type: "unset" } }), /target/i);
  await assert.rejects(preview({ trigger: { type: "keywords", keywords: [""] } }), /keyword/i);
  await assert.rejects(preview({ nodes: [{ ...flow.nodes[0], text: " " }] }), /open.*message/i);
  await assert.rejects(preview({ nodes: [{ ...flow.nodes[0], links: [{ label: "Apply", url: "http://example.test" }] }] }), /open.*https/i);
  await assert.rejects(preview({ publicReplies: [" "] }), /public/i);
});

test("legacy public-only rules have no private opener", async () => {
  const { id: accountId } = await profile();
  const rule = await call("save_rule", {
    requestId: crypto.randomUUID(), accountId, keyword: "*", profileWide: true,
    reply: "Thanks", enabled: true,
  });
  assert.deepEqual(await call("preview_flow", { accountId, ruleId: rule.id }), { dm: null, publicReplies: ["Thanks"] });
});

test("starter flows require a deliberate target before preview", async () => {
  const { id: accountId } = await profile();
  for (const sample of ["direct", "conversation"]) {
    const flow = await call("preview_flow", { accountId, sample });
    assert.deepEqual(flow.scope, { type: "unset" });
    await assert.rejects(call("preview_flow", { accountId, flow }), /target/);
    const result = await call("preview_flow", { accountId, flow: { ...flow, scope: { type: "profile" } } });
    assert.equal(result.dm, sample === "direct" ? "Thanks for your comment!" : "Reply to get the link.");
  }
});

test("strict follow checks cannot release the offer through a negative or unknown exit", async () => {
  const { id: accountId } = await profile();
  const flow = conversation(accountId);
  const check = { id: "check", type: "follow", strict: true };
  const prompt = { id: "prompt", type: "message", text: "Please follow this profile, then reply again." };
  const preview = (no: string, unknown: string, message = prompt, extra: object[] = []) =>
    call("preview_flow", { accountId, flow: {
      ...flow,
      nodes: [...flow.nodes, check, ...([no, unknown].includes("stop") ? [{ id: "stop", type: "end" }] : []),
        ...([no, unknown].includes("prompt") ? [message] : [])],
      edges: [
        flow.edges[0], { from: "response", exit: "reply", to: "check" },
        { from: "check", exit: "yes", to: "offer" },
        { from: "check", exit: "no", to: no }, { from: "check", exit: "unknown", to: unknown }, ...extra,
      ],
    } });
  assert.equal((await preview("prompt", "stop")).dm, "Hyderabad");
  await assert.rejects(preview("prompt", "offer"), /check.*unknown/i);
  await assert.rejects(preview("offer", "stop"), /check.*no/i);
  await assert.rejects(preview("prompt", "stop", { ...prompt, text: "https://example.test/job" }), /check.*no/i);
  await assert.rejects(preview("prompt", "stop", prompt, [{ from: "prompt", exit: "next", to: "offer" }]), /check.*no/i);
});

for (const source of ["offer", "second check"]) {
  test(`a strict follow prompt cannot also be reached from the ${source}`, async () => {
    const { id: accountId } = await profile();
    const flow = conversation(accountId);
    const check = { id: "check", type: "follow", strict: true };
    const nodes = [...flow.nodes, check, { id: "stop", type: "end" },
      { id: "prompt", type: "message", text: "Follow and reply again." }];
    const edges = [
      flow.edges[0], { from: "response", exit: "reply", to: "check" },
      { from: "check", exit: "yes", to: "offer" }, { from: "check", exit: "no", to: "prompt" },
      { from: "check", exit: "unknown", to: "stop" },
    ];
    if (source === "offer") edges.push({ from: "offer", exit: "next", to: "prompt" });
    else {
      nodes.push({ ...check, id: "second" });
      edges.push({ from: "offer", exit: "next", to: "second" },
        { from: "second", exit: "yes", to: "stop" }, { from: "second", exit: "no", to: "prompt" },
        { from: "second", exit: "unknown", to: "stop" });
    }
    await assert.rejects(call("preview_flow", { accountId, flow: { ...flow, nodes, edges } }), /check.*no/i);
  });
}

test("opener preview renders the reviewed labels and links without URL.parse", async () => {
  const { id: accountId } = await profile();
  const flow = direct(accountId);
  const links = [{ label: "Apply", url: "https://example.test/job" }];
  const preview = () => call("preview_flow", { accountId, flow: {
    ...flow, nodes: [{ ...flow.nodes[0], links }],
  } });
  const expected = "Hyderabad\nApply: https://example.test/job";
  assert.equal((await preview()).dm, expected);
  const parse = URL.parse;
  try {
    Reflect.deleteProperty(URL, "parse");
    assert.equal((await preview()).dm, expected);
  } finally {
    URL.parse = parse;
  }
});

test("message length includes the label and URL at the affected step", async () => {
  const { id: accountId } = await profile();
  const flow = direct(accountId);
  const links = [{ label: "Apply", url: "https://example.test/job" }];
  const preview = (text: string) => call("preview_flow", { accountId, flow: {
    ...flow, nodes: [{ ...flow.nodes[0], text, links }],
  } });
  await assert.rejects(preview("x".repeat(969)), /open.*1000/);
  assert.equal((await preview("x".repeat(968))).dm.length, 1000);
});
