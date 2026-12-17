import assert from "node:assert/strict";
import test from "node:test";
import { call } from "./harness";
import { comment, deliveries, eventually, message, publish } from "./webhook";

const city = { type: "condition", field: "city", purpose: "Offer", operator: "equals", value: "Pune" };
function journey(branch: object, exits: string[]) {
  return {
    nodes: [
      { id: "open", type: "message", text: "Ready?" }, { id: "wait", type: "wait" },
      { id: "route", ...branch }, ...exits.map(id => ({ id, type: "message", text: id + " offer" })),
    ],
    edges: [
      { from: "open", exit: "next", to: "wait" }, { from: "wait", exit: "reply", to: "route" },
      ...exits.map(exit => ({ from: "route", exit, to: exit })),
    ],
  };
}

test("a missing city takes the explicit absent exit in preview and delivery", async () => {
  const { accountId } = await publish("241", journey(city, ["yes", "no", "absent"]));
  const { steps } = await call("preview_flow", { accountId,
    scenario: { mediaId: "24177", comment: "link", events: [{ type: "reply" }] } });
  assert.match(steps.at(-2).text, /city.*absent/i);
  assert.equal(steps.at(-1).text, "absent offer");
  await comment("241", "801", "991");
  await eventually(() => deliveries.some(d => d.profileId === "241"));
  await message("241", "991", "go");
  await eventually(() => deliveries.some(d => d.recipient.id === "991"));
  assert.equal(deliveries.find(d => d.recipient.id === "991")!.message.text, "absent offer");
});

const weighted = { type: "split", a: 30, b: 70 };

test("invalid totals, loops, a hidden bad send and bypassing consent all block publication", async () => {
  const paths = ["a", "b"];
  await assert.rejects(publish("242", journey({ ...weighted, b: 69 }, paths)), /total 100/);
  const loop = journey(weighted, paths);
  loop.edges.push({ from: "a", exit: "next", to: "route" });
  await assert.rejects(publish("242", loop), /Cycle/);
  const invalid = journey(weighted, paths);
  Object.assign(invalid.nodes.at(-1)!, { text: "" });
  await assert.rejects(publish("242", invalid), /Enter a message/);
  const bypass = journey(weighted, paths);
  bypass.edges[0].to = "route";
  await assert.rejects(publish("242", bypass), /qualifying reply/);
});

function sent(accountId: string, total: number) {
  return eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === total);
}

test("a split keeps the same participant on the previewed path across starts and duplicate events", async t => {
  const { accountId } = await publish("243", journey(weighted, ["a", "b"]));
  process.env.MCP_ACCOUNT_IDS = accountId;
  t.after(() => { delete process.env.MCP_ACCOUNT_IDS; });
  const { steps } = await call("preview_flow", { accountId,
    scenario: { mediaId: "24377", comment: "link", sampleKey: "993", events: [{ type: "reply" }] } });
  assert.match(steps.at(-2).text, /30%.*70%.*[ab]/);
  assert.match(steps.at(-1).text, /^[ab] offer$/);
  for (let i = 0; i < 2; i++) {
    await comment("243", "803" + i, "993");
    await sent(accountId, 2 * i + 1);
    await Promise.all([message("243", "993", "go" + i), message("243", "993", "go" + i)]);
    await sent(accountId, 2 * i + 2);
  }
  assert.deepEqual(deliveries.filter(d => d.recipient.id === "993").map(d => d.message.text),
    [steps.at(-1).text, steps.at(-1).text]);
});

test("a consented choice routes only for the same purpose, including on repeat starts", async () => {
  const route = journey({ ...city, operator: "notEquals" }, ["yes", "no", "absent"]);
  route.edges[1].to = "ask";
  const { accountId } = await publish("244", { ...route,
    nodes: [...route.nodes, { id: "ask", type: "question", field: "city", purpose: "Offer", choices: ["Pune", "Delhi"] }],
    edges: [...route.edges, ...["answered", "skip"].map(exit => ({ from: "ask", exit, to: "route" }))],
  });
  const preview = (purpose: string) => call("preview_flow", { accountId, scenario: {
    mediaId: "24477", comment: "link", events: [{ type: "reply" }], answers: [{ field: "city", purpose, value: "Delhi" }],
  } });
  assert.match((await preview("Other")).steps.at(-1).text, /Optional city/);
  const { steps } = await preview("Offer");
  assert.equal(steps.at(-1).text, "yes offer");
  assert.doesNotMatch(JSON.stringify(steps), /Delhi/);
  const answer = (choice: string) => call("preview_flow", { accountId, scenario: {
    mediaId: "24477", comment: "link", events: [{ type: "reply" }, { type: "answered", choice }],
  } });
  const answered = await answer("Delhi");
  assert.equal(answered.steps.at(-1).text, "yes offer");
  assert.equal((await answer("Pune")).steps.at(-1).text, "no offer");
  await assert.rejects(answer("Mumbai"), /choice/i);
  await comment("244", "804", "994");
  await sent(accountId, 1);
  await message("244", "994", "start");
  await sent(accountId, 2);
  await message("244", "994", "respond", "YES Delhi");
  await sent(accountId, 3);
  await comment("244", "805", "994");
  await sent(accountId, 4);
  await message("244", "994", "repeat");
  await sent(accountId, 5);
  assert.deepEqual(deliveries.filter(d => d.recipient.id === "994").slice(1).map(d => d.message.text),
    ["yes offer", "yes offer"]);
});

test("a delayed step wakes on its pinned path after pause and skips people who opted out", async t => {
  await publish("247");
  const { accountId, id, revision } = await publish("245", journey({ type: "delay", minutes: 10 }, ["next"]));
  const { steps } = await call("preview_flow", { accountId,
    scenario: { mediaId: "24577", comment: "link", events: [{ type: "reply", minute: 3 }] } });
  assert.equal(steps.at(-1).minute, 13);
  for (const [i, participant] of ["995", "996"].entries()) {
    await comment("245", "806" + i, participant);
    await sent(accountId, i + 1);
    await message("245", participant, "start" + i);
  }
  await message("245", "995", "stop", "STOP");
  await call("manage_flow", { action: "pause", accountId, id, revision });
  assert.deepEqual(deliveries.filter(d => d.profileId === "245" && d.recipient.id), []);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 601_000 });
  await comment("247", "807", "997");
  await sent(accountId, 3);
  assert.deepEqual(deliveries.filter(d => d.profileId === "245" && d.recipient.id)
    .map(d => [d.recipient.id, d.message.text]), [["996", "next offer"]]);
});

test("a delay reaching the reply deadline expires, even when someone clicks before the window closes", async t => {
  const route = journey({ type: "delay", minutes: 1440 }, ["next"]);
  Object.assign(route.nodes[0], { links: [{ label: "Open", url: "https://test.example/path" }] });
  const { accountId } = await publish("246", route);
  const { steps } = await call("preview_flow", { accountId, scenario: {
    mediaId: "24677", comment: "link", events: [{ type: "reply" }, { type: "click", minute: 3 }],
  } });
  assert.deepEqual(steps.slice(-2).map((s: { type: string }) => s.type), ["click", "expired"]);
  await comment("246", "808", "998");
  await sent(accountId, 1);
  await message("246", "998", "begin");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 86401_000 });
  await comment("246", "809", "999");
  await sent(accountId, 2);
  const { outcomes } = await call("manage_flow", { accountId, action: "outcomes" });
  assert.ok(outcomes.some((outcome: { status: string }) => outcome.status === "expired"));
  assert.deepEqual(deliveries.filter(d => d.profileId === "246" && d.recipient.id), []);
});

test("a click during a queued delay can still suppress the deferred link reminder", async t => {
  const route = journey({ type: "delay", minutes: 10 }, ["next"]);
  route.edges[1].to = "links";
  const { accountId } = await publish("248", {
    ...route, reminders: { unclickedLink: { delayMinutes: 5, text: "Reminder" } },
    nodes: [...route.nodes.slice(0, -1), { id: "next", type: "end" },
      { id: "links", type: "message", text: "Jobs", links: [{ label: "Go", url: "https://jobs.test" }] }],
    edges: [...route.edges, { from: "links", exit: "next", to: "route" }],
  });
  const preview = (events: object[]) => call("preview_flow", { accountId, scenario: {
    mediaId: "24877", comment: "link", events: [{ type: "reply" }, ...events],
  } });
  const { steps } = await preview([{ type: "click", minute: 7 }]);
  assert.equal(steps.some((step: { type: string }) => step.type === "reminder"), false);
  assert.equal((await preview([])).steps.at(-1).minute, 10);
  await comment("248", "810", "980");
  await sent(accountId, 1);
  await message("248", "980", "ready");
  await sent(accountId, 2);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 420_000 });
  const url = deliveries.find(d => d.recipient.id === "980")!.message.text.split("Go: ")[1];
  const { GET } = await import("../../app/c/[token]/route");
  assert.equal((await GET(new Request(url), { params: Promise.resolve({ token: new URL(url).pathname.split("/").at(-1)! }) })).status, 302);
  t.mock.timers.tick(181_000);
  await comment("248", "811", "981");
  await sent(accountId, 3);
  assert.deepEqual(deliveries.filter(d => d.profileId === "248" && d.message.text === "Reminder"), []);
});
