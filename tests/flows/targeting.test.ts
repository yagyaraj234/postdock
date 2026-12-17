import assert from "node:assert/strict";
import test from "node:test";
import { call, profile, setProvider } from "./harness";
import { comment, eventually, publish } from "./webhook";

test("a permalink must resolve to a published post on the chosen profile", async () => {
  const { id: accountId } = await profile("501");
  await profile("502");
  process.env.MCP_ACCOUNT_IDS = accountId;
  const scope = { type: "permalink", permalink: "https://www.instagram.com/reel/example502/" };
  setProvider(url => {
    if (url.includes("/501/media?")) return Response.json({ data: [
      { id: "50177", permalink: "https://www.instagram.com/reel/example501/", timestamp: new Date().toISOString() },
    ] });
  });
  try {
    await assert.rejects(publish("501", { scope }), /ownership/i);
    const { flows } = await call("manage_flow", { action: "list", accountId });
    assert.equal(flows[0].active, null);
  } finally {
    delete process.env.MCP_ACCOUNT_IDS;
  }
});

test("preview and publication resolve a shared Reel link to the same media without retaining tracking parameters", async () => {
  const { id: accountId } = await profile("503");
  const scope = { type: "permalink", permalink: "https://instagram.com/reel/example503?igsh=tracking" };
  setProvider(url => {
    if (url.includes("/503/media?")) return Response.json({ data: [
      { id: "50377", permalink: "https://www.instagram.com/reel/example503/", timestamp: new Date().toISOString() },
    ] });
  });
  const flow = { ...await call("preview_flow", { accountId, sample: "direct" }), scope };
  const scenario = { mediaId: "50377", comment: "link" };
  const preview = await call("preview_flow", { accountId, scenario, flow });
  assert.equal(preview.winner?.id, "draft");
  const saved = await publish("503", { scope });
  assert.doesNotMatch(JSON.stringify(saved), /tracking/);
  assert.deepEqual(saved.active.scope, { type: "media", mediaId: "50377" });
  assert.equal((await call("preview_flow", { accountId, scenario })).winner?.id, saved.id);
  assert.equal((await call("preview_flow", { accountId, scenario: { ...scenario, mediaId: "999" } })).winner, null);
});

const post = (accountId: string) => ({
  accountId, channel: "instagram", kind: "image", body: "Jobs", requestId: crypto.randomUUID(),
  mediaUrl: "https://example.test/image.jpg", action: "publish",
});

test("two simultaneous verified publications bind a next-post flow exactly once across receipt replays", async () => {
  const { accountId, id } = await publish("504", { scope: { type: "next" } });
  const receipts = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
  let sends = 0;
  let containers = 0;
  setProvider(url => {
    if (url.endsWith("/media")) return Response.json({ id: String(100 + ++containers) });
    if (url.endsWith("?fields=status_code")) return Response.json({ status_code: "FINISHED" });
    if (url.endsWith("/media_publish")) return receipts[sends++].promise;
  });
  const inputs = [post(accountId), post(accountId)];
  const read = async () => (await call("manage_flow", { accountId, action: "list" })).flows[0];
  try {
    await Promise.all(inputs.map(input => call("save_post", input)));
    await eventually(() => sends === 2);
    assert.equal((await read()).nextMediaId, null);
  } finally {
    receipts.forEach((receipt, i) => receipt.resolve(Response.json({ id: String(710 + i) })));
  }
  await eventually(async () => (await call("list_posts", { accountId })).every((p: { status: string }) => p.status === "published"));
  const winner = (await read()).nextMediaId;
  assert.match(winner, /^(710|711)$/);
  for (const input of inputs) {
    const { id, revision } = await call("save_post", input);
    await call("reconcile_instagram_publish", { accountId, id, revision });
  }
  assert.equal(sends, 2);
  assert.equal((await read()).nextMediaId, winner);
  for (const mediaId of ["710", "711"]) {
    const preview = await call("preview_flow", { accountId, scenario: { mediaId, comment: "link" } });
    assert.equal(preview.winner?.id, mediaId === winner ? id : undefined);
  }
});

test("an early signed comment retries rather than losing the next publication to a profile fallback", async () => {
  const { accountId } = await publish("505", { scope: { type: "next" } });
  const receipt = Promise.withResolvers<Response>();
  const messages: string[] = [];
  let sending = false;
  setProvider((url, init) => {
    if (url.endsWith("/media")) return Response.json({ id: "50501" });
    if (url.endsWith("?fields=status_code")) return Response.json({ status_code: "FINISHED" });
    if (url.endsWith("/media_publish")) { sending = true; return receipt.promise; }
    if (url.endsWith("/messages")) {
      messages.push(JSON.parse(String(init.body)).message.text);
      return Response.json({ message_id: "message-id" });
    }
  });
  await call("save_rule", { accountId, keyword: "*", enabled: true, profileWide: true,
    requestId: crypto.randomUUID(), dm: "General offer" });
  const replay = () => comment("505", "8501", "905");
  try {
    await call("save_post", post(accountId));
    await eventually(() => sending);
    assert.equal((await replay()).status, 503);
  } finally {
    receipt.resolve(Response.json({ id: "50577" }));
  }
  await eventually(async () => (await call("manage_flow", { accountId, action: "list" })).flows[0].nextMediaId === "50577");
  await Promise.all([replay(), replay()]);
  await eventually(() => messages.length > 0);
  assert.deepEqual(messages, ["Reply for 505"]);
});

test("next-post ignores a pre-activation dispatch and explicit attachments", async () => {
  const { id: accountId } = await profile("506");
  const late = Promise.withResolvers<Response>();
  let attempts = 0;
  setProvider(url => {
    if (url.endsWith("/media")) return Response.json({ id: String(900 + attempts) });
    if (url.endsWith("?fields=status_code")) return Response.json({ status_code: "FINISHED" });
    if (url.endsWith("/media_publish")) return ++attempts === 1 ? late.promise : Response.json({ id: "50678" });
  });
  try {
    await call("save_post", post(accountId));
    await eventually(() => attempts === 1);
    await publish("506", { scope: { type: "next" } });
  } finally {
    late.resolve(Response.json({ id: "50677" }));
  }
  await call("save_post", { ...post(accountId), automation: { enabled: true, keyword: "*", dm: "Reserved" } });
  await eventually(async () => (await call("list_posts", { accountId })).every((p: { status: string }) => p.status === "published"));
  const { flows: [flow] } = await call("manage_flow", { accountId, action: "list" });
  assert.equal(flow.nextMediaId, null);
  const preview = await call("preview_flow", { accountId, scenario: { mediaId: "50677", comment: "link" } });
  assert.equal(preview.winner, null);
  assert.match(preview.skipped.find((item: {id: string}) => item.id === flow.id).reason, /waiting.*publication/i);
});

test("whole words ignore case and punctuation, with excluded phrases taking priority", async () => {
  const { accountId, id } = await publish("507", {
    trigger: { type: "keywords", keywords: ["JOB"], match: "whole_word", exclusions: ["NO job"] },
  });
  const check = (comment: string) => call("preview_flow", { accountId, scenario: { mediaId: "50777", comment } });
  const yes = await check("👋 job!");
  assert.equal(yes.winner.id, id);
  assert.match(yes.winner.reason, /whole word/i);
  for (const text of ["jobs", "my_job", "नौकरीjob"]) assert.equal((await check(text)).winner, null);
  const excluded = await check("no JOB thanks, job");
  assert.equal(excluded.winner, null);
  assert.match(excluded.skipped[0].reason, /excluded.*before/i);
});

test("a one-letter typo matches only on opt-in in preview and signed deliveries", async () => {
  const trigger = { type: "keywords", keywords: ["JOB"], match: "whole_word", exclusions: ["skip"] };
  const strict = await publish("508", { trigger });
  const tolerant = await publish("509", { trigger: { ...trigger, allowTypos: true } });
  const sends: string[] = [];
  setProvider((url, init) => {
    if (url.endsWith("/messages")) {
      sends.push(JSON.parse(String(init.body)).recipient.comment_id);
      return Response.json({ message_id: "fake" });
    }
  });
  const check = (accountId: string, mediaId: string, comment: string) =>
    call("preview_flow", { accountId, scenario: { mediaId, comment } });
  assert.equal((await check(strict.accountId, "50877", "job")).winner.id, strict.id);
  assert.equal((await check(strict.accountId, "50877", "jbo")).winner, null);
  const typo = await check(tolerant.accountId, "50977", "please JBO!");
  assert.equal(typo.winner.id, tolerant.id);
  assert.match(typo.winner.reason, /typo/i);
  for (const text of ["jzz", "skip jbo"]) assert.equal((await check(tolerant.accountId, "50977", text)).winner, null);
  await comment("508", "801", "401", "jbo");
  await comment("509", "802", "402", "skip jbo");
  const replay = () => comment("509", "803", "403", "please JBO!");
  await Promise.all([replay(), replay()]);
  await eventually(() => sends.length > 0);
  assert.deepEqual(sends, ["803"]);
});

test("any-comment includes emoji-only comments and honors exclusions in both preview and signed delivery", async () => {
  const { accountId, id } = await publish("510", { trigger: { type: "any_comment", exclusions: ["stop"] } });
  const sent: string[] = [];
  setProvider((url, init) => {
    if (!url.endsWith("/messages")) return;
    sent.push(JSON.parse(String(init.body)).recipient.comment_id);
    return Response.json({ message_id: "fake" });
  });
  for (const [commentId, text] of [["501", "STOP 👋"], ["502", "👋"]]) {
    const preview = await call("preview_flow", { accountId, scenario: { mediaId: "51077", comment: text } });
    assert.equal(preview.winner?.id, commentId === "502" ? id : undefined);
    await comment("510", commentId, "909", text);
  }
  await eventually(() => sent.length > 0);
  assert.deepEqual(sent, ["502"]);
});

test("plain preview rejects unverified, foreign and malformed post links", async () => {
  const { id: accountId } = await profile("511");
  const flow = await call("preview_flow", { accountId, sample: "direct" });
  const own = "https://www.instagram.com/reel/example511/";
  setProvider(url => {
    if (url.includes("/511/media?")) return Response.json({ data: [
      { id: "51177", permalink: own, timestamp: new Date().toISOString() },
      { id: "51277", permalink: "https://www.instagram.com/reel/example512/", timestamp: new Date().toISOString() },
    ] });
  });
  const preview = (permalink: string) => call("preview_flow", {
    accountId, flow: { ...flow, scope: { type: "permalink", permalink } },
  });
  for (const link of ["https://www.instagram.com/reel/example512/", "https://instagram.com/p/missing/", "not-a-link",
    "https://www.instagram.com.example.test/reel/example511/"]) {
    await assert.rejects(preview(link), /ownership|permalink/i);
  }
  assert.equal((await preview(own)).dm, "Thanks for your comment!");
});
