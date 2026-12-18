import assert from "node:assert/strict";
import test from "node:test";
import { sampleFlow, validateFlow, type Flow } from "../lib/flow";
import { insertStep } from "../lib/flow-insert";

const delay = { id: "delay", type: "delay", minutes: 10 } as const;

test("inserting a delay keeps the offer and moves the rest of the path down one row", () => {
  const flow = sampleFlow(crypto.randomUUID(), "conversation");
  flow.scope = { type: "media", mediaId: "123" };
  flow.nodes.push({ id: "done", type: "end" });
  flow.edges.push({ from: "offer", exit: "next", to: "done" });
  const positions = new Map(flow.nodes.map((node, i) => [node.id, { x: 0, y: 184 * i }]));
  const before = structuredClone(flow);
  const result = insertStep(flow, flow.edges[1], delay, "next", positions);
  assert.deepEqual(flow, before);
  assert.equal(positions.get("offer")?.y, 368);
  assert.deepEqual(result.nodes, [...flow.nodes.slice(0, 2), delay, ...flow.nodes.slice(2)]);
  assert.deepEqual(result.edges, [
    flow.edges[0], { from: "response", exit: "reply", to: "delay" }, flow.edges[2],
    { from: "delay", exit: "next", to: "offer" },
  ]);
  assert.deepEqual(result.layout, {
    open: { x: 0, y: 0 }, response: { x: 0, y: 184 }, delay: { x: 0, y: 368 },
    offer: { x: 0, y: 552 }, done: { x: 0, y: 736 },
  });
  assert.deepEqual(validateFlow(result, flow.accountId), []);
});

test("only the selected branch changes, and its destination follows the chosen exit", () => {
  const flow: Flow = {
    ...sampleFlow(crypto.randomUUID(), "conversation"),
    nodes: [
      { id: "fork", type: "split", a: 50, b: 50 },
      { id: "offer", type: "message", text: "Offer" },
    ],
    entry: "fork",
    edges: [{ from: "fork", exit: "a", to: "offer" }, { from: "fork", exit: "b", to: "offer" }],
    layout: { fork: { x: -200, y: -100 }, offer: { x: 100, y: 400 } },
  };
  const branch = { id: "follow", type: "follow", strict: false } as const;
  const result = insertStep(flow, flow.edges[1], branch, "no", new Map(Object.entries(flow.layout!)));
  assert.deepEqual(result.edges, [
    flow.edges[0], { from: "fork", exit: "b", to: "follow" }, { from: "follow", exit: "no", to: "offer" },
  ]);
  assert.deepEqual(result.layout, { ...flow.layout, follow: { x: -50, y: 150 } });
});

test("an occupied destination row keeps existing nodes in place and uses a free column", () => {
  const flow = sampleFlow(crypto.randomUUID(), "conversation");
  flow.nodes.push({ id: "other", type: "end" });
  const layout = {
    open: { x: 0, y: 0 }, response: { x: 0, y: 184 }, offer: { x: 0, y: 368 }, other: { x: 0, y: 552 },
  };
  const result = insertStep(flow, flow.edges[1], delay, "next", new Map(Object.entries(layout)));
  assert.deepEqual(result.layout, { ...layout, delay: { x: 320, y: 276 } });
});
