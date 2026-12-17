import assert from "node:assert/strict";
import test from "node:test";
import { call, follows, profile } from "./harness";
import { comment, deliveries, eventually, message, publish, webhook } from "./webhook";

test("a missing name falls back and a copy needs fresh link review for the destination profile", async () => {
  const { accountId, id, revision } = await publish("171", {
    nodes: [{ id: "open", type: "message", text: "Hi {{name|there}} from {{profile|us}}",
      links: [{ label: "Apply", url: "https://jobs.test/hyd" }] }], edges: [],
  });
  await comment("171", "771", "811");
  await eventually(() => deliveries.some(d => d.profileId === "171"));
  assert.match(deliveries.find(d => d.profileId === "171")!.message.text, /^Hi there from @user171\nApply: .*\/c\//);
  const { id: destinationId } = await profile("172");
  const { flows: [copy] } = await call("manage_flow", {
    accountId, id, revision, action: "copy", destinationId, requestId: crypto.randomUUID(), name: "Copied",
  });
  assert.equal(copy.draft.nodes[0].links[0].url, "");
  copy.draft.nodes[0].links[0].url = "https://jobs.test/blr";
  copy.draft.scope = { type: "media", mediaId: "17277" };
  const destination = { accountId: destinationId, id: copy.id };
  const { flows: [saved] } = await call("manage_flow", {
    ...destination, action: "save", name: copy.name, revision: copy.revision, draft: copy.draft,
  });
  await assert.rejects(call("manage_flow", { ...destination, action: "publish", revision: saved.revision }), /review/i);
  const { flows: [reviewed] } = await call("manage_flow", { ...destination, action: "review", revision: saved.revision });
  await call("manage_flow", { ...destination, action: "publish", revision: reviewed.revision });
  await comment("172", "772", "811");
  await eventually(() => deliveries.some(d => d.profileId === "172"));
  assert.match(deliveries.find(d => d.profileId === "172")!.message.text, /^Hi there from @user172\nApply:/);
});

test("signed usernames are private, plain content and cannot inject variables", async () => {
  const { accountId } = await publish("173", {
    nodes: [{ id: "open", type: "message", text: "Hello {{name|there}}" }], edges: [],
  });
  const send = (id: string, username: string) => webhook({
    id: "173", time: Date.now(), changes: [{ field: "comments", value: {
      id, text: "link", from: { id, username }, media: { id: "17377" },
    } }],
  });
  await send("773", "private_actor");
  await send("774", "{{profile|oops}}");
  await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 2);
  assert.equal(deliveries.find(d => d.recipient.comment_id === "773")!.message.text, "Hello private_actor");
  assert.equal(deliveries.find(d => d.recipient.comment_id === "774")!.message.text, "Hello there");
  assert.doesNotMatch(JSON.stringify(await call("list_posts", { accountId })), /private_actor/);
  assert.doesNotMatch(JSON.stringify(await call("manage_flow", { accountId, action: "report" })), /private_actor/);
});

test("publication checks variable names, plain fallbacks and expanded lengths with tracked URLs", async () => {
  const { id: accountId } = await profile("174");
  async function attempt(text: string, links?: object[]) {
    const { flows: [draft] } = await call("manage_flow", {
      action: "save", accountId, requestId: crypto.randomUUID(), name: "Validation",
      draft: { version: 1, accountId, scope: { type: "media", mediaId: "17477" }, entry: "open",
        trigger: { type: "any_comment" }, nodes: [{ id: "open", type: "message", text, links }], edges: [] },
    });
    await call("manage_flow", { accountId, action: "publish", id: draft.id, revision: draft.revision });
  }
  for (const text of ["{{email|there}}", "{{name}}", "{{name| }}", "{{name|https://x.test}}", "{{profile|we}"])
    await assert.rejects(attempt(text), /variable|fallback/i);
  await assert.rejects(attempt("x".repeat(975) + " {{name|hi}}"), /1000/);
  await assert.rejects(attempt("x".repeat(860) + " {{profile|us}}", [{ label: "Open", url: "https://x.test" }]), /1000/);
});

test("personalized strict prompts retain the selected profile link", async () => {
  await publish("175", {
    nodes: [{ id: "open", type: "message", text: "Get started" }, { id: "wait", type: "wait" },
      { id: "check", type: "follow", strict: true }, { id: "prompt", type: "message", text: "Follow {{profile|us}}" },
      { id: "end", type: "end" }],
    edges: [{ from: "open", exit: "next", to: "wait" }, { from: "wait", exit: "reply", to: "check" },
      { from: "check", exit: "yes", to: "end" }, { from: "check", exit: "no", to: "prompt" },
      { from: "check", exit: "unknown", to: "end" }],
  });
  await comment("175", "775", "885");
  await eventually(() => deliveries.some(d => d.profileId === "175"));
  follows.set("175:885", false);
  await message("175", "885", "tap");
  await eventually(() => deliveries.some(d => d.recipient.id === "885"));
  assert.equal(deliveries.find(d => d.recipient.id === "885")!.message.text,
    "Follow @user175\nProfile: https://www.instagram.com/user175/");
});

test("scoped preview rejects variables that create destinations, including in alternate copy", async t => {
  const { id: accountId } = await profile("176");
  process.env.MCP_ACCOUNT_IDS = accountId;
  t.after(() => { delete process.env.MCP_ACCOUNT_IDS; });
  for (const node of [
    { text: "{{name|jobs}}.com" }, { alternate: "https://jobs.test/{{name|there}}" },
    { links: [{ label: "{{name|there}}", url: "https://jobs.test" }] },
    { links: [{ label: "Open", url: "https://jobs.test/{{name|there}}" }] },
  ]) {
    await assert.rejects(call("preview_flow", { accountId, scenario: { mediaId: "17677", comment: "link" },
      flow: { version: 1, accountId, trigger: { type: "any_comment" }, scope: { type: "profile" }, entry: "open",
        nodes: [{ id: "open", type: "message", text: "Welcome", ...node }], edges: [] } }), /variable/i);
  }
});

test("variation reports count unique exposures, subsequent responses and clickers on each pinned version", async () => {
  const { accountId, id, draft, revision, name, activeVersionId } = await publish("177", { nodes: [
    { id: "open", type: "message", text: "A", alternate: "B" }, { id: "wait", type: "wait" },
    { id: "offer", type: "message", text: "A jobs", alternate: "B jobs", links: [{ label: "Go", url: "https://jobs.test" }] },
  ] });
  const sent = (n: number) => eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === n);
  for (const person of ["810", "811", "812"]) await comment("177", person, person);
  await sent(3);
  const openers = deliveries.filter(d => d.profileId === "177");
  const peers = openers.filter(d => openers.some(other => other !== d && other.message.text === d.message.text));
  const { message: { text: variant }, recipient: { comment_id: actor } } = peers[0];
  await message("177", actor!, "interested");
  await sent(4);
  const offer = deliveries.find(d => d.profileId === "177" && d.recipient.id === actor)!.message.text;
  assert.equal(offer.split("\n")[0], variant + " jobs");
  const url = offer.split("Go: ")[1];
  const { GET } = await import("../../app/c/[token]/route");
  for (let i = 0; i < 2; i++)
    assert.equal((await GET(new Request(url), { params: Promise.resolve({ token: new URL(url).pathname.split("/").at(-1)! }) })).status, 302);
  await comment("177", "813", actor!);
  await sent(5);
  draft.nodes[0].text = "New A";
  const { flows: [edit] } = await call("manage_flow", { accountId, id, revision, name, action: "save", draft });
  await call("manage_flow", { accountId, id, revision: edit.revision, action: "publish" });
  await comment("177", "814", actor!);
  await sent(6);
  const { report: [latest, old] } = await call("manage_flow", { accountId, action: "report" });
  assert.equal(old.versionId, activeVersionId);
  assert.deepEqual(old.variations?.filter((v: { variant: string }) => v.variant === variant), [
    { nodeId: "offer", variant, exposed: 1, responders: 0, estimatedClickers: 1, estimatedClickerShare: 1 },
    { nodeId: "open", variant, exposed: peers.length, responders: 1, estimatedClickers: 1, estimatedClickerShare: 1 / peers.length },
  ]);
  assert.equal(latest.variations.length, 1);
  assert.equal(latest.variations[0].estimatedClickers, 0);
});

test("simulation shows both DM versions with profile-bound fallback copy", async () => {
  const { id: accountId } = await profile("178");
  const flow = {
    accountId, version: 1, trigger: { type: "any_comment" }, scope: { type: "profile" }, entry: "open", edges: [],
    nodes: [{ id: "open", type: "message", text: "Welcome {{name|friend}}", alternate: "From {{profile|our team}}" }],
  };
  const { steps } = await call("preview_flow", { accountId, flow, scenario: { mediaId: "17877", comment: "hi" } });
  assert.equal(steps[0].text, "Welcome friend");
  assert.match(steps[0].note, /B · From @user178/);
});

test("a late click on the opener never credits the later offer", async () => {
  const links = [{ label: "Go", url: "https://jobs.test" }];
  const { accountId } = await publish("179", { nodes: [
    { id: "open", type: "message", text: "Start", alternate: "Hello", links }, { id: "wait", type: "wait" },
    { id: "offer", type: "message", text: "Apply", alternate: "Visit", links },
  ] });
  await comment("179", "17977", "893");
  const sent = (n: number) => eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === n);
  await sent(1);
  await message("179", "893", "later");
  await sent(2);
  const url = deliveries.find(d => d.recipient.comment_id === "17977")!.message.text.split("Go: ")[1];
  const { GET } = await import("../../app/c/[token]/route");
  assert.equal((await GET(new Request(url), { params: Promise.resolve({ token: new URL(url).pathname.split("/").at(-1)! }) })).status, 302);
  const { report: [row] } = await call("manage_flow", { accountId, action: "report" });
  assert.deepEqual(row.variations.map((v: { nodeId: string; estimatedClickers: number }) =>
    [v.nodeId, v.estimatedClickers]), [["offer", 0], ["open", 1]]);
});
