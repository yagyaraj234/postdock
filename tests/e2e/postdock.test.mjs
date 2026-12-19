import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { randomBytes, randomUUID, createHash, createHmac } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { chromium } from "playwright-core";
import { tsImport } from "tsx/esm/api";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import registerA04 from "./A04.mjs";
import registerA05 from "./A05.mjs";
import registerA06 from "./A06.mjs";
import registerA09 from "./A09.mjs";
import registerA07 from "./A07.mjs";
import registerA13 from "./A13.mjs";
import registerA12 from "./A12.mjs";
import registerA15 from "./A15.mjs";
import registerA21 from "./A21.mjs";
import registerA11 from "./A11.mjs";
import registerA22 from "./A22.mjs";
import registerA19 from "./A19.mjs";
import registerA18 from "./A18.mjs";
import registerA16 from "./A16.mjs";
import registerA14 from "./A14.mjs";
import registerA20 from "./A20.mjs";
import registerA23 from "./A23.mjs";
import registerSocialAuth from "./social-auth.mjs";
import registerSocialChannels from "./social-channels.mjs";
import registerA27 from "./A27.mjs";
import registerA17 from "./A17.mjs";
import registerA26 from "./A26.mjs";
import registerA25 from "./A25.mjs";
import registerA24 from "./A24.mjs";
import { resetDatabase, testDatabaseUrl } from "../database.mjs";

const target = testDatabaseUrl(process.env.TEST_DATABASE_URL);

const dir = mkdtempSync(join(tmpdir(), "postdock-"));
const secret = () => randomBytes(32).toString("hex");
const base = "http://127.0.0.1:3487";
const environment = {
  PATH: process.env.PATH,
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  NEXT_MANUAL_SIG_HANDLE: "true",
  DATABASE_URL: target.href,
  POSTDOCK_SIMULATION: "1",
  POSTDOCK_SIMULATE_STRICT_POLICY: "1",
  DIRECT_URL: target.href,
  APP_URL: base,
  OWNER_EMAIL: "owner@example.test",
  OWNER_PASSWORD: secret(),
  SESSION_SECRET: secret(),
  ACCOUNT_KEY: secret(),
  MCP_TOKEN: secret(),
  INSTAGRAM_VERIFY_TOKEN: secret(),
  INSTAGRAM_APP_ID: "instagram",
  INSTAGRAM_CONFIG_ID: "",
  INSTAGRAM_INSIGHTS: "true",
  POSTDOCK_BETA_INVITE_SECRET: secret(),
  INSTAGRAM_APP_SECRET: secret(),
  INSTAGRAM_API_VERSION: "v25.0",
  YOUTUBE_APP_ID: "youtube", YOUTUBE_APP_SECRET: secret(),
  REDDIT_APP_ID: "reddit", REDDIT_APP_SECRET: secret(),
  X_APP_ID: "x", X_APP_SECRET: secret(),
  LINKEDIN_APP_ID: "linkedin",
  LINKEDIN_APP_SECRET: secret(),
  THREADS_APP_ID: "threads",
  THREADS_APP_SECRET: secret(),
  MEDIA_DIR: join(dir, "media"),
  RECEIPTS: join(dir, "receipts"),
  AWS_ENDPOINT_URL_S3: "",
  AWS_ACCESS_KEY_ID: "",
  AWS_SECRET_ACCESS_KEY: "",
  AWS_REGION: "",
  STORAGE_BUCKET: "",
};
let server, client;
async function eventually(check, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await wait(100);
  } while (Date.now() < end);
  assert.fail("Timed out waiting for expected result");
}
async function start(overrides = {}) {
  server = spawn(
    process.execPath,
    [
      "--import",
      "./tests/e2e/provider.mjs",
      "node_modules/next/dist/bin/next",
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      new URL(base).port,
    ],
    { env: { ...environment, ...overrides }, stdio: ["ignore", "pipe", "pipe"] },
  );
  server.stderr.resume();
  server.stdout.resume();
  await eventually(async () => {
    assert.equal(
      server.exitCode,
      null,
      "Test server exited. Check the production build and port 3487.",
    );
    return fetch(base + "/api/ready", { signal: AbortSignal.timeout(3000) }).then(
      (r) => r.status === 204,
      () => false,
    );
  }, 20000);
  client = new Client({ name: "e2e", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", base), {
      requestInit: { headers: { authorization: "Bearer " + environment.MCP_TOKEN } },
    }),
  );
}
async function stop() {
  await client?.close();
  if (server && server.exitCode === null && !server.signalCode) {
    const stopped = once(server, "exit");
    server.kill("SIGKILL");
    await stopped;
  }
}
async function reset() {
  writeFileSync(environment.RECEIPTS, "");
  const sql = postgres(target.href);
  try {
    await resetDatabase(sql);
  } finally {
    await sql.end();
  }
}
before(async () => {
  await reset();
  await start();
  await eventually(async () => (await fetch(base + "/api/scheduler")).status === 204);
});
afterEach(reset);
after(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});

async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(name + ": " + result.content[0].text);
  const data = JSON.parse(result.content[0].text);
  if (name === "list_accounts" || name === "disconnect_account") {
    for (const account of name === "list_accounts" ? data : [data]) {
      assert.deepEqual(Object.keys(account).sort(), [
        "channel",
        "connected",
        "expiresAt",
        "externalId",
        "id",
        ...(name === "list_accounts" && account.channel === "instagram" ? ["instagramCapabilities"] : []),
        "name",
        "refreshFailedAt",
        ...(name === "list_accounts" && ["youtube","reddit","bluesky","x"].includes(account.channel) ? ["socialCapabilities"] : []),
      ]);
    }
  }
  return data;
}

test("Codex approves a bounded scheduling grant after signing in", async (t) => {
  const unauthorized = await fetch(base + "/mcp", { method: "POST" });
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get("www-authenticate"),
    'Bearer resource_metadata="' + base + '/.well-known/oauth-protected-resource/mcp"');
  const resource = base + "/mcp";
  const discovery = await (await fetch(base + "/.well-known/oauth-protected-resource/mcp")).json();
  assert.equal(discovery.resource, resource);
  assert.deepEqual(discovery.authorization_servers, [base]);
  const metadata = await (await fetch(base + "/.well-known/oauth-authorization-server")).json();
  assert.equal(metadata.issuer, base);
  assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
  assert.equal(metadata.authorization_response_iss_parameter_supported, true);

  const account = await telegram("-231");
  const other = await telegram("-232");
  const page = await open(t);
  const verifier = secret();
  const redirect_uri = "http://127.0.0.1:9371/callback";
  const state = secret();
  const request = {
    response_type: "code",
    redirect_uri,
    resource,
    state,
    client_id: "postdock-codex",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  };
  await page.route(redirect_uri + "**", (route) => route.fulfill({ body: "Return to Codex" }));
  await page.goto(metadata.authorization_endpoint + "?" + new URLSearchParams(request));
  await page.getByRole("heading", { name: "Sign in to Postdock" }).waitFor();
  assert.equal(await button(page, "Approve").count(), 0);
  await field(page, "email").fill(environment.OWNER_EMAIL);
  await field(page, "password").fill(environment.OWNER_PASSWORD);
  await click(page, "Sign in");
  await page.getByRole("radio", { name: "View and schedule", exact: true }).waitFor();
  assert.equal(await page.getByRole("radio", { name: "View and schedule", exact: true }).isChecked(), true);
  await click(page, "Approve");
  await page.waitForURL(redirect_uri + "**");
  const callback = new URL(page.url()).searchParams;
  assert.equal(callback.get("state"), state);
  assert.equal(callback.get("iss"), base);
  const code = callback.get("code");
  assert.ok(code);
  const exchange = (overrides = {}) => fetch(metadata.token_endpoint, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: request.client_id,
      redirect_uri,
      resource,
      ...overrides,
    }),
  });
  assert.equal((await exchange({ code_verifier: secret() })).status, 400);
  assert.equal((await exchange({ resource: base + "/accounts" })).status, 400);
  assert.equal((await exchange({ redirect_uri: "http://127.0.0.1:9372/callback" })).status, 400);
  const redeemed = await Promise.all([exchange(), exchange()]);
  assert.deepEqual(redeemed.map((reply) => reply.status).sort(), [200, 400]);
  async function codexClient(response) {
    assert.ok(response.ok);
    const { access_token } = await response.json();
    const agent = new Client({ name: "codex-fixture", version: "1" });
    t.after(() => agent.close());
    await agent.connect(new StreamableHTTPClientTransport(new URL(resource), {
      requestInit: { headers: { authorization: "Bearer " + access_token } },
    }));
    return agent;
  }
  async function codexCall(agent, name, args = {}) {
    const result = await agent.callTool({ name, arguments: args });
    if (result.isError) throw Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }

  const codex = await codexClient(redeemed.find((reply) => reply.ok));
  const discovered = await codexCall(codex, "list_accounts");
  assert.deepEqual(discovered.map(({ id }) => id).sort(), [account.id, other.id].sort());
  const toolNames = async (agent) => (await agent.listTools()).tools.map(({ name }) => name).sort();
  const reads = ["list_accounts", "list_instagram_media", "list_posts", "list_rules", "list_social_engagement", "list_social_rules"];
  assert.deepEqual(await toolNames(codex), ["cancel_post", "discard_media_upload", ...reads, "reconcile_instagram_publish", "recover_post_media", "save_post"]);
  const draft = { channel: "telegram", kind: "text", body: "Codex draft", accountId: account.id, action: "draft" };
  const future = new Date(Date.now() + 86400000).toISOString();
  const queued = { ...draft, body: "Codex scheduled post", action: "schedule", scheduledAt: future, requestId: randomUUID() };
  assert.equal((await codexCall(codex, "save_post", draft)).status, "draft");
  const post = await codexCall(codex, "save_post", queued);
  assert.equal(post.status, "scheduled");
  assert.equal(post.scheduledAt, future);
  assert.ok((await codexCall(codex, "list_posts", { status: "scheduled" })).some(({ id }) => id === post.id));
  await assert.rejects(codexCall(codex, "save_post", { ...draft, action: "publish", requestId: randomUUID() }), /action/i);
  const edit = { id: post.id, revision: post.revision, accountId: account.id };
  await assert.rejects(codexCall(codex, "reconcile_instagram_publish", edit), /review the instagram post/i);
  await assert.rejects(codexCall(codex, "save_post", { ...edit, accountId: other.id, body: "Wrong account" }));
  await assert.rejects(codexCall(codex, "save_post", { ...edit, action: "publish" }), /action/i);
  await assert.rejects(codexCall(codex, "cancel_post", { ...edit, accountId: other.id }));
  const edited = await codexCall(codex, "save_post", { ...edit, body: "Revised caption" });
  assert.equal(edited.body, "Revised caption");
  assert.equal(edited.scheduledAt, future);
  assert.equal(edited.status, "scheduled");
  await assert.rejects(codexCall(codex, "cancel_post", edit), /changed/i);
  assert.equal((await codexCall(codex, "cancel_post", { ...edit, revision: edited.revision })).status, "cancelled");
  await assert.rejects(codexCall(codex, "save_post", { ...edit, revision: edited.revision, body: "Too late" }), /changed/i);
  assert.deepEqual(deliveries(), []);

  const instagram = await connect("instagram");
  const reel = {
    accountId: instagram.id, channel: "instagram", kind: "video", body: "Covered Reel",
    action: "schedule", scheduledAt: future, requestId: randomUUID(),
    mediaUrl: "https://example.test/video.mp4", coverUrl: "https://example.test/cover.jpg",
  };
  await assert.rejects(codexCall(codex, "save_post", { ...reel, kind: "image" }), /only available.*Reel/i);
  await assert.rejects(codexCall(codex, "save_post", { ...reel, coverUrl: "http://example.test/cover.jpg" }), /HTTPS/);
  await assert.rejects(codexCall(codex, "save_post", { ...reel, coverUploadToken: "invalid" }), /omit coverUrl/);
  const savedReel = await codexCall(codex, "save_post", reel);
  assert.equal(savedReel.coverUrl, reel.coverUrl);
  await assert.rejects(codexCall(codex, "save_post", { ...reel, coverUrl: null }), /different post/);
  const reelEdit = { id: savedReel.id, accountId: instagram.id, revision: savedReel.revision };
  const revised = await codexCall(codex, "save_post", { ...reelEdit, body: "Revised Reel" });
  assert.equal(revised.coverUrl, reel.coverUrl);
  const removed = await codexCall(codex, "save_post", { ...reelEdit, revision: revised.revision, coverUrl: null });
  assert.equal(removed.coverUrl, null);
  assert.equal(removed.mediaUrl, reel.mediaUrl);
  const carousel = {
    accountId: instagram.id, channel: "instagram", kind: "carousel", body: "Jobs carousel",
    action: "schedule", scheduledAt: future, requestId: randomUUID(), isAiGenerated: true,
    mediaUrls: ["https://example.test/one.jpg", "https://example.test/two.jpg"],
  };
  const automation = { keyword: "Link", dm: "https://example.test/jobs", enabled: true };
  await assert.rejects(codexCall(codex, "save_post", { ...carousel, automation }), /Unrecognized/i);
  const scheduledCarousel = await codexCall(codex, "save_post", carousel);
  assert.deepEqual(scheduledCarousel.mediaUrls, carousel.mediaUrls);
  assert.equal(scheduledCarousel.isAiGenerated, true);
  await page.goto(metadata.authorization_endpoint + "?" + new URLSearchParams({ ...request, state: secret() }));
  await page.getByRole("radio", { name: "Schedule with comment replies", exact: true }).check();
  await click(page, "Approve");
  await page.waitForURL(redirect_uri + "**");
  const replies = await codexClient(await exchange({ code: new URL(page.url()).searchParams.get("code") }));
  assert.deepEqual(await toolNames(replies), ["cancel_post", "discard_media_upload", "list_accounts", "list_flow_attachments", ...reads.slice(1), "reconcile_instagram_publish", "recover_post_media", "save_post"]);
  const flowAccount = { accountId: instagram.id };
  const { flows: [offer] } = await call("manage_flow", {
    ...flowAccount, action: "save", name: "Jobs", requestId: randomUUID(),
    draft: {
      version: 1, ...flowAccount, scope: { type: "attachment" },
      trigger: { type: "any_comment" }, entry: "open",
      nodes: [{ id: "open", type: "message", text: "Jobs" }], edges: [],
    },
  });
  const { flows: [active] } = await call("manage_flow", {
    ...flowAccount, action: "publish", id: offer.id, revision: offer.revision,
  });
  await call("manage_flow", {
    ...flowAccount, action: "save", id: active.id, revision: active.revision, name: "Private rename",
    draft: { ...active.active, nodes: [{ id: "open", type: "message", text: "Private replacement" }] },
  });
  const [choice] = await codexCall(replies, "list_flow_attachments", flowAccount);
  assert.deepEqual(Object.keys(choice).sort(), ["flow", "flowVersionId"]);
  assert.equal(choice.flowVersionId, active.activeVersionId);
  assert.equal(choice.flow.nodes[0].text, "Jobs");
  assert.ok(!("draft" in choice));
  const attached = { ...reel, requestId: randomUUID(), automation: { enabled: true, flowVersionId: choice.flowVersionId } };
  await assert.rejects(codexCall(codex, "save_post", attached), /Unrecognized/i);
  await assert.rejects(codexCall(replies, "manage_flow", { ...flowAccount, action: "pause", id: active.id, revision: active.revision }), /not found/i);
  const pending = await codexCall(replies, "save_post", attached);
  assert.equal(pending.automation.state, "pending");
  assert.equal((await codexCall(replies, "save_post", attached)).id, pending.id);
  await assert.rejects(codexCall(replies, "save_post", {
    ...attached, automation: { enabled: true, flowVersionId: randomUUID() },
  }), /different post/i);
  const withReplies = { ...carousel, requestId: randomUUID(), automation };
  const scheduledWithReplies = await codexCall(replies, "save_post", withReplies);
  assert.deepEqual(scheduledWithReplies.automation, automation);
  const replyEdit = { id: scheduledWithReplies.id, revision: scheduledWithReplies.revision, accountId: instagram.id };
  const retained = await codexCall(codex, "save_post", { ...replyEdit, body: "Updated jobs" });
  assert.deepEqual(retained.automation, automation);
  assert.deepEqual(retained.mediaUrls, carousel.mediaUrls);
  assert.equal(retained.isAiGenerated, true);
  await assert.rejects(codexCall(replies, "save_post", {
    ...replyEdit, revision: retained.revision, action: "draft", automation,
  }), /only scheduled or immediate/i);
  const privateDraft = await codexCall(codex, "save_post", {
    ...replyEdit, revision: retained.revision, action: "draft",
  });
  assert.equal(privateDraft.status, "draft");
  assert.deepEqual(privateDraft.automation, automation);
  assert.deepEqual(await codexCall(replies, "list_rules"), []);
  const rescheduled = await codexCall(codex, "save_post", {
    ...replyEdit, revision: privateDraft.revision, action: "schedule", scheduledAt: carousel.scheduledAt,
  });
  assert.equal(rescheduled.status, "scheduled");
  assert.deepEqual(rescheduled.automation, automation);
  const cleared = await codexCall(replies, "save_post", {
    ...replyEdit, revision: rescheduled.revision, automation: null, isAiGenerated: false,
  });
  assert.equal(cleared.automation, null);
  assert.equal(cleared.isAiGenerated, false);
  assert.deepEqual(await codexCall(replies, "list_rules"), []);
  await assert.rejects(codexCall(replies, "save_post", { ...withReplies, action: "publish" }), /action/i);

  const publishedRule = { ...automation, accountId: instagram.id, postId: "10177", requestId: randomUUID() };
  const setDm = "set_instagram_comment_dm";
  await assert.rejects(codexCall(replies, setDm, publishedRule), /not found/i);
  await page.goto(metadata.authorization_endpoint + "?" + new URLSearchParams({ ...request, state: secret() }));
  await page.getByRole("radio", { name: "Schedule and manage comment replies", exact: true }).check();
  await click(page, "Approve");
  await page.waitForURL(redirect_uri + "**");
  const manage = await codexClient(await exchange({ code: new URL(page.url()).searchParams.get("code") }));
  assert.deepEqual(await toolNames(manage), ["cancel_post", "discard_media_upload", "list_accounts", "list_flow_attachments", ...reads.slice(1), "manage_audience", "manage_faq", "manage_flow", "preview_flow", "reconcile_instagram_publish", "recover_post_media", "save_post", setDm]);
  assert.equal((await codexCall(manage, setDm, publishedRule)).mediaId, "10177");
  const fullAutomation = {
    enabled: true,
    trigger: { type: "any_comment" },
    dm: automation.dm,
    publicReplies: ["Check your DMs", "Sent the links"],
  };
  assert.deepEqual((await codexCall(manage, "save_post", {
    ...withReplies, requestId: randomUUID(), automation: fullAutomation,
  })).automation, fullAutomation);

  await page.goto(metadata.authorization_endpoint + "?" + new URLSearchParams({ ...request, state: secret() }));
  await page.getByRole("radio", { name: "Schedule and manage social engagement", exact: true }).check();
  await click(page, "Approve");
  await page.waitForURL(redirect_uri + "**");
  const socialClient = await codexClient(await exchange({ code: new URL(page.url()).searchParams.get("code") }));
  const socialTools = await toolNames(socialClient);
  for (const name of ["reply_social","send_social_dm","save_social_rule"]) assert.ok(socialTools.includes(name));
  assert.equal(socialTools.includes("manage_flow"),false);

  await page.goto(metadata.authorization_endpoint + "?" + new URLSearchParams({ ...request, state: secret() }));
  await page.getByRole("radio", { name: "View only", exact: true }).check();
  await click(page, "Approve");
  await page.waitForURL(redirect_uri + "**");
  const read = await codexClient(await exchange({ code: new URL(page.url()).searchParams.get("code") }));
  assert.deepEqual(await toolNames(read), reads);
  await assert.rejects(codexCall(read, "send_social_dm", {}), /not found/i);
  await assert.rejects(codexCall(manage, "reply_social", {}), /not found/i);
  await assert.rejects(codexCall(read, "list_social_engagement", {accountId: account.id, postId: post.id}), /published post/i);
  await assert.rejects(codexCall(read, "save_post", draft), /not found/i);
  await assert.rejects(codexCall(read, "reconcile_instagram_publish", edit), /not found/i);

  const deniedState = secret();
  await page.goto(metadata.authorization_endpoint + "?" + new URLSearchParams({
    ...request, state: deniedState,
  }));
  await click(page, "Deny");
  await page.waitForURL(redirect_uri + "**");
  const denial = new URL(page.url()).searchParams;
  assert.equal(denial.get("error"), "access_denied");
  assert.equal(denial.get("state"), deniedState);
  assert.equal(denial.get("iss"), base);
  assert.equal(denial.has("code"), false);

  await page.goto(metadata.authorization_endpoint + "?" + new URLSearchParams({
    ...request, redirect_uri: "http://127.0.0.1:9371/callback?forward=anything",
  }));
  await page.getByRole("heading", { name: "Invalid access request" }).waitFor();
  assert.equal(await button(page, "Approve").count(), 0);

  await stop();
  try {
    await start({ MCP_SCOPE: "full", MCP_ACCOUNT_IDS: account.id });
    await assert.rejects(codexCall(replies, "list_flow_attachments", flowAccount), /outside MCP access/i);
    await assert.rejects(codexCall(replies, "save_post", attached), /outside MCP access/i);
    await assert.rejects(codexCall(manage, setDm, publishedRule), /outside MCP access/i);
    assert.deepEqual(await codexCall(manage, "list_rules"), []);
    await stop();
    await start({ MCP_SCOPE: "schedule", MCP_ACCOUNT_IDS: instagram.id });
    await assert.rejects(codexCall(replies, "save_post", { ...withReplies, requestId: randomUUID() }), /Unrecognized/i);
    await assert.rejects(codexCall(manage, setDm, publishedRule), /not found/i);
    await stop();
    await start({ MCP_SCOPE: "draft", MCP_ACCOUNT_IDS: account.id.toUpperCase() });
    assert.deepEqual((await codexCall(codex, "list_accounts")).map(({ id }) => id), [account.id]);
    await assert.rejects(codexCall(codex, "save_post", { ...draft, accountId: other.id }), /outside MCP access/i);
    await assert.rejects(codexCall(codex, "save_post", { ...queued, requestId: randomUUID() }), /action/i);
    assert.equal((await codexCall(codex, "save_post", draft)).status, "draft");
    assert.deepEqual(await toolNames(read), reads);
    await stop();
    await assert.rejects(start({ MCP_SCOPE: "" }), /Invalid MCP permission settings/);
    await assert.rejects(codexCall(codex, "list_accounts"), /Invalid MCP permission settings/);
  } finally {
    await stop();
    await start();
  }
});

test("MCP retries return the same private draft even when submitted concurrently", async () => {
  const input = {
    requestId: randomUUID(),
    channel: "linkedin",
    kind: "text",
    body: "Concurrent draft",
    action: "draft",
  };
  const saved = await Promise.all(Array.from({ length: 8 }, () => call("save_post", input)));
  assert.ok(saved.every((p) => p.id === saved[0].id && p.status === "draft"));
  const list = await call("list_posts", { status: "draft" });
  assert.equal(list.filter((p) => p.requestId === input.requestId).length, 1);
  await call("cancel_post", { id: saved[0].id, revision: saved[0].revision });
});

test("reusing a request ID for different content cannot report a successful save", async () => {
  const input = {
    requestId: randomUUID(),
    channel: "threads",
    kind: "text",
    body: "Original",
    action: "draft",
  };
  const saved = await call("save_post", input);
  await assert.rejects(call("save_post", { ...input, body: "Replacement" }), /request ID/i);
  await call("cancel_post", { id: saved.id, revision: saved.revision });
});

const button = (page, name) => page.getByRole("button", { name, exact: true });
const click = (page, name) => button(page, name).click();
const field = (page, name) =>
  name === "enabled" ? page.getByRole("switch", { name: "Enable for new comments" }) : page.locator(`[name="${name}"]`);
const tab = (page, name) =>
  page.getByRole("tablist", { name: "Post status" }).getByText(name).click();
const row = (page, text) => page.locator("main article, main tbody tr").filter({ hasText: text });
async function navigate(page, name) {
  await page.getByRole("link", { name, exact: true }).click();
  await page.getByRole("heading", { name, level: 1, exact: true }).waitFor();
}
async function pick(page, label, option) {
  const trigger = page.getByRole("combobox", { name: label, exact: true });
  assert.equal(await trigger.getAttribute("data-slot"), "select-trigger");
  await trigger.click();
  await page
    .getByRole("listbox")
    .getByRole("option", { name: option, exact: typeof option === "string" })
    .click();
}
async function chooseAction(page, name) {
  await click(page, name.endsWith("rule") ? "Rule actions" : "Post actions");
  await page.getByRole("menuitem", { name }).click();
}
let browser;
after(async () => browser?.close());
async function open(t, timezoneId = "Asia/Kolkata") {
  browser ??= await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  const page = await browser.newPage({
    timezoneId,
    reducedMotion: "reduce",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.name));
  t?.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
  );
  // Most tests read posts as rows; calendar tests switch to the week grid themselves.
  await page.addInitScript(() => localStorage.getItem("postdock:view") ?? localStorage.setItem("postdock:view", "list"));
  await page.goto(base);
  return page;
}
async function login(page, destination = "Planner") {
  await click(page, "Start posting free");
  await field(page, "email").fill(environment.OWNER_EMAIL);
  await field(page, "password").fill(environment.OWNER_PASSWORD);
  await click(page.getByRole("dialog"), "Sign in");
  await page.getByRole("heading", { name: destination, level: 1, exact: true }).waitFor();
}

test("privacy and terms stay on the public site and out of desktop and mobile workspaces", async (t) => {
  const page = await open(t);
  const policies = [
    ["Privacy", "/privacy", /pauses its rules/],
    ["Terms", "/terms", /one owner/],
  ];
  for (const [name, path, text] of policies) {
    const link = page.getByRole("contentinfo").getByRole("link", { name, exact: true });
    assert.equal(await link.getAttribute("href"), path);
    await click(page, "Start posting free");
    await page.getByRole("dialog").getByRole("link", { name }).click();
    await page.waitForURL(base + path);
    await page.reload();
    await page.getByRole("heading", { name, exact: true }).waitFor();
    assert.match(await page.locator("main").innerText(), text);
    await page.getByRole("link", { name: "Postdock home" }).click();
    await button(page, "Start posting free").waitFor();
  }
  await login(page);
  const links = page.getByRole("link", { name: /^(Privacy|Terms)$/ });
  await button(page, "Personal menu").waitFor();
  assert.equal(await links.count(), 0);
  await page.setViewportSize({ width: 360, height: 780 });
  await button(page, "Personal menu").waitFor({ state: "detached" });
  await click(page, "Toggle Sidebar");
  await button(page, "Personal menu").waitFor();
  assert.equal(await links.count(), 0);
});

test("landing sections, FAQ, theme, failed and successful login, MCP URL and logout", async (t) => {
  const page = await open(t);
  assert.equal(await page.title(), "Postdock • Social planner");
  await page.locator("header").getByText("Postdock", { exact: true }).waitFor();
  assert.equal(client.getServerVersion().name, "postdock");
  for (const link of await page.locator('nav[aria-label="Features"] a').all()) {
    await link.click();
    assert.equal(new URL(page.url()).hash, await link.getAttribute("href"));
  }
  for (const summary of await page.locator("#faq button").all()) {
    await summary.click();
    assert.equal(await page.locator("#faq button[aria-expanded=true]").count(), 1);
    await summary.click();
  }
  await click(page, "Toggle color theme");
  await page.reload();
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme),
    "dark",
  );
  await page.locator("header").getByText("Sign in").click();
  await field(page, "email").fill(environment.OWNER_EMAIL);
  await field(page, "password").fill("incorrect");
  await click(page.getByRole("dialog"), "Sign in");
  await page.getByText("Check your email and password.").waitFor();
  await page.keyboard.press("Escape");
  await login(page);
  await navigate(page, "MCP server");
  await page.locator("pre").filter({ hasText: "mcp_servers.postdock" }).waitFor();
  await click(page, "Copy URL");
  await button(page, "Copied").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), base + "/mcp");
  assert.equal((await page.request.post(base + "/mcp")).status(), 401);
  await click(page, "Personal menu");
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await button(page, "Start posting free").waitFor();
  await page.reload();
  await button(page, "Start posting free").waitFor();
  assert.equal(
    (await page.request.get(base + "/api/connect/instagram", { maxRedirects: 0 })).status(),
    401,
  );
});

test("agent setup copies client settings without secrets and offers a manual fallback", async (t) => {
  const page = await open(t);
  const skill = "/skills/postdock/SKILL.md";
  const response = await page.request.get(base + skill);
  assert.equal(response.status(), 200);
  assert.equal(await response.text(), readFileSync("public" + skill, "utf8"));

  await login(page);
  await navigate(page, "MCP server");
  await page.addInitScript(() => {
    delete URL.parse;
  });
  await page.reload();
  assert.equal(await page.evaluate(() => typeof URL.parse), "undefined");
  const download = page.getByRole("link", { name: "Download SKILL.md" });
  assert.equal(await download.getAttribute("href"), skill);
  assert.ok(await download.evaluate((a) => a.hasAttribute("download")));
  await page.setViewportSize({ width: 360, height: 780 });
  for (const [name, folder, reference] of [
    ["Codex", ".agents", 'client_id = "postdock-codex"'],
    ["Claude Code", ".claude", "Bearer ${POSTDOCK_MCP_TOKEN}"],
    ["Cursor", ".cursor", "Bearer ${env:POSTDOCK_MCP_TOKEN}"],
  ]) {
    await page.getByRole("tab", { name, exact: true }).click();
    await click(page, "Copy setup prompt");
    await button(page, "Prompt copied").waitFor();
    const prompt = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(!prompt.includes(environment.MCP_TOKEN));
    assert.ok(prompt.includes(base + "/mcp") && prompt.includes(reference));
    assert.ok(
      prompt.includes(base + skill) && prompt.includes(`~/${folder}/skills/postdock/SKILL.md`),
    );
    assert.ok(prompt.includes("list_accounts"));
    assert.ok(prompt.includes("Reuse identical entries and ask before replacing a conflicting server or skill."));
    assert.ok(prompt.includes("without credentials or redirects"));
    if (name === "Codex") {
      const config = await page.getByRole("tabpanel").locator("pre").textContent();
      assert.equal(config, `[mcp_servers.postdock]
url = "${base}/mcp"

[mcp_servers.postdock.oauth]
client_id = "postdock-codex"
callback_url = "http://127.0.0.1/callback"`);
      assert.ok(prompt.includes(config) && prompt.includes("codex mcp login postdock"));
      assert.doesNotMatch(prompt, /bearer_token_env_var|POSTDOCK_MCP_TOKEN/);
      await page.getByText("codex mcp login postdock", { exact: true }).waitFor();
    }
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
  }
  await page.getByRole("tab", { name: "Cursor" }).press("ArrowRight");
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await click(page, "Copy setup prompt");
  await page
    .getByRole("alert")
    .filter({ hasText: /Clipboard access blocked/ })
    .waitFor();
  const preview = page.getByRole("textbox", { name: "Setup prompt" });
  assert.ok((await preview.inputValue()).includes("mcp_servers.postdock"));
  assert.ok(
    await preview.evaluate((el) => el.selectionEnd - el.selectionStart === el.value.length),
  );
  assert.deepEqual(await call("list_accounts"), []);
  assert.deepEqual(await call("list_posts"), []);
  assert.deepEqual(await call("list_rules"), []);
});

test("planner and MCP tabs keep AA contrast and visible keyboard focus", async (t) => {
  const page = await open(t);
  await login(page);
  for (const name of ["Post status", "AI agent"]) {
    if (name === "AI agent") await navigate(page, "MCP server");
    const tabs = page.getByRole("tablist", { name }).getByRole("tab");
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        await tabs.first().press("ArrowRight");
        const selected = tabs.nth(1).and(page.locator(':focus-visible[aria-selected="true"]'));
        await selected.waitFor();
        assert.equal(await selected.evaluate((el) => getComputedStyle(el).outlineStyle), "solid");
        const ratios = await tabs.evaluateAll(async (elements) => {
          await Promise.all(elements.flatMap((el) => el.getAnimations().map((a) => a.finished)));
          const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
          const paint = (color) => {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
          };
          const luminance = () => {
            const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (byte) => {
              const c = byte / 255;
              return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          return elements.map((el) => {
            const layers = [];
            for (let node = el; node; node = node.parentElement)
              layers.unshift(getComputedStyle(node).backgroundColor);
            layers.forEach(paint);
            const bg = luminance();
            paint(getComputedStyle(el).color);
            const fg = luminance();
            return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
          });
        });
        assert.ok(ratios.every((ratio) => ratio >= 4.5), `${name} ${width} ${colorScheme}: ${ratios}`);
      }
    }
  }
});

test("existing sessions and appearance survive the rename until logout", async (t) => {
  const page = await open(t);
  await login(page);
  const context = page.context();
  const session = (await context.cookies()).find((c) => c.name === "postdock");
  assert.ok(session);
  await context.clearCookies();
  await context.addCookies([{ ...session, name: "postline" }]);
  await page.evaluate(() => localStorage.setItem("postline-theme", "dark"));
  await page.reload();
  await page.getByRole("heading", { name: "Planner" }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("postdock-theme")), "dark");
  await click(page, "Personal menu");
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await button(page, "Start posting free").waitFor();
  await page.reload();
  await button(page, "Start posting free").waitFor();
});

test("dashboard keeps navigation visible while waiting for workspace data", async (t) => {
  const page = await open(t);
  await login(page);
  const sql = postgres(target.href);
  try {
    for (const [path, label] of [["/", "Planner"], ["/accounts", "Accounts"], ["/automations", "Automations"]]) {
      await sql.begin(async (tx) => {
        await tx`lock table accounts in access exclusive mode`;
        await page.goto(base + path, { waitUntil: "commit" });
        await page.getByRole("status", { name: "Loading " + label }).waitFor();
        await page.getByRole("link", { name: "Planner" }).waitFor();
      });
      await page.waitForLoadState();
      await page.getByRole("status", { name: "Loading " + label }).waitFor({ state: "hidden" });
    }
  } finally {
    await sql.end();
  }
});

test("Planner keeps search available while loading and after a failed read", async (t) => {
  const page = await open(t);
  await login(page);
  await button(page, "Create post").waitFor();
  const search = page.getByLabel("Search posts");
  const loading = page.getByRole("status", { name: "Loading posts" });
  const sql = postgres(target.href);
  try {
    await sql.begin(async (tx) => {
      await tx`lock table posts in access exclusive mode`;
      await search.fill("first");
      await loading.waitFor();
      assert.ok(await search.evaluate((el) => el === document.activeElement));
      await search.fill("latest");
    });
    await page.getByText("No matching posts.").waitFor();
    await sql`alter table posts rename column body to unavailable`;
    try {
      await search.fill("outage");
      await page.getByText("Could not load posts.").waitFor();
      assert.ok(await search.evaluate((el) => el === document.activeElement));
      assert.equal(await loading.count(), 0);
    } finally {
      await sql`alter table posts rename column unavailable to body`;
    }
    await click(page, "Retry");
    await page.getByText("No matching posts.").waitFor();
    assert.equal(await search.inputValue(), "outage");
  } finally {
    await sql.end();
  }
});

test("dashboard keeps independent reads and recovers each failed query", async (t) => {
  const page = await open(t);
  await login(page);
  const sql = postgres(target.href);
  try {
    await sql`insert into posts(channel, kind, body, status)
      values ('linkedin', 'text', 'Outage draft', 'draft'), ('linkedin', 'text', 'Other draft', 'draft')`;
    for (const [table, column, section, action] of [
      ["accounts", "name", "Connected accounts", "Add account"],
      ["rules", "keyword", "Automations", "New rule"],
      ["posts", "body", "Planner", "New post"],
    ]) {
      await sql`alter table ${sql(table)} rename column ${sql(column)} to unavailable`;
      try {
        await page.goto(base);
        await page.getByText("Could not load " + table + ".").waitFor();
        await navigate(page, section);
        assert.ok(await button(page, action).isDisabled());
        assert.doesNotMatch(await page.locator("main").innerText(), /select |column |does not exist|no (upcoming posts|reply rules)/i);
        await navigate(page, "MCP server");
        await page.getByRole("link", { name: "Download SKILL.md" }).waitFor();
        await navigate(page, table === "accounts" ? "Planner" : "Connected accounts");
        if (table !== "accounts") await button(page, "Connect your first account").waitFor();
        if (table === "accounts") {
          await tab(page, "Drafts");
          await page.getByLabel("Search posts").fill("outage");
          await row(page, "Outage draft").waitFor();
          assert.equal(await row(page, "Other draft").count(), 0);
        }
        await navigate(page, section);
        await button(page, "Retry").waitFor();
      } finally {
        await sql`alter table ${sql(table)} rename column unavailable to ${sql(column)}`;
      }
      await click(page, "Retry");
      await button(page, "Retry").waitFor({ state: "hidden" });
      assert.ok(await button(page, action).isEnabled());
    }
  } finally {
    await sql.end();
  }
});

test("planner pages history and searches and counts every matching local date", async (t) => {
  const page = await open(t);
  const sql = postgres(target.href, { transform: postgres.camel });
  let beforeBytes;
  try {
    const [account] = await sql`insert into accounts(channel, external_id, name)
      values ('threads', '101', 'Planning team') returning id`;
    await sql`insert into posts(channel, kind, body, status, updated_at)
      select 'linkedin', 'text', 'Draft sample ' || i, 'draft', now() - i * interval '1 minute'
      from generate_series(1, 150) i`;
    await sql`insert into posts(channel, account_id, kind, body, status, scheduled_at)
      select 'threads', ${account.id}, 'text', 'Future sample ' || i, 'scheduled',
        (date_trunc('week', now() at time zone 'Asia/Kolkata')
          + case when i <= 100 then interval '7 days' else interval '8 days' end
          + i * interval '1 second') at time zone 'Asia/Kolkata'
      from generate_series(1, 101) i`;
    await sql`insert into posts(channel, kind, body, status, remote_id)
      values ('telegram', 'text', 'Delivered', 'published', 'receipt_%')`;
    beforeBytes = Buffer.byteLength(JSON.stringify(await sql`select * from posts`));
  } finally {
    await sql.end();
  }
  const initial = page.waitForResponse((r) => r.request().postData()?.includes("boundaries"));
  await login(page);
  await page.getByText("1–100 of 101").waitFor();
  await page.getByRole("tab", { name: /Drafts\s*150/ }).waitFor();
  const afterBytes = (await (await initial).body()).length;
  t.diagnostic(`Initial history: ${beforeBytes} bytes of all-row JSON, ${afterBytes} bytes for the first planner action response`);
  assert.ok(afterBytes < beforeBytes);
  assert.equal(await page.locator("main article").count(), 100);
  await click(page, "Calendar view");
  await click(page, "Next week");
  await page.locator("main article").getByText("Future sample 1", { exact: true }).waitFor();
  // A crowded slot folds into "+N", which opens that day as a list.
  await page.getByRole("button", { name: /^98 more posts on / }).click();
  await button(page, "Show all").waitFor();
  await eventually(async () => (await page.locator("main article").count()) === 100);
  await click(page, "Show all");
  await pick(page, "Filter by account", "Planning team · 101");
  await page.getByText("1–100 of 101").waitFor();
  await page.getByLabel("Search posts").fill("PLANNING TEAM");
  await page.getByText("1–100 of 101").waitFor();
  await click(page, "Next");
  await row(page, "Future sample 101").waitFor();
  await pick(page, "Filter by account", "All accounts");
  await page.getByLabel("Search posts").fill("");
  await tab(page, "Drafts");
  await page.getByText("1–100 of 150").waitFor();
  await click(page, "Next");
  await row(page, "Draft sample 150").waitFor();
  await click(page, "Previous");
  await page.getByText("1–100 of 150").waitFor();
  await page.getByLabel("Search posts").fill("sample 150");
  await row(page, "Draft sample 150").waitFor();
  assert.equal(await page.locator("main article").count(), 1);
  await tab(page, "Published");
  await page.getByLabel("Search posts").fill("receipt_%");
  await row(page, "Delivered").waitFor();
});

test("dashboard routes support direct loads, history and old bookmarks", async (t) => {
  const page = await open(t);
  await page.goto(base + "/accounts");
  await login(page, "Connected accounts");
  await page.waitForURL(base + "/accounts");
  await click(page, "Connect your first account");
  await page.getByRole("dialog", { name: "Connect account" }).waitFor();
  await click(page, "Close");
  for (const [name, path] of [
    ["Automations", "/automations"],
    ["Analytics", "/analytics"],
    ["MCP server", "/mcp-server"],
    ["Connected accounts", "/accounts"],
    ["Planner", "/"],
  ]) {
    await navigate(page, name);
    await page.waitForURL(base + path);
    await page.reload();
    await page.getByRole("heading", { name, level: 1, exact: true }).waitFor();
    const current = page.locator('a[aria-current="page"]');
    assert.equal(await current.getAttribute("href"), path);
  }
  await page.goto(base + "/?page=accounts");
  await page.waitForURL(base + "/accounts");
  await button(page, "Connect your first account").waitFor();
  await navigate(page, "Planner");
  await page.goBack();
  await button(page, "Connect your first account").waitFor();
  await page.goForward();
  await page.getByLabel("Search posts").waitFor();
  await page.context().clearCookies();
  await page.goto(base + "/?page=mcp-server");
  await login(page, "MCP server");
  await page.waitForURL(base + "/mcp-server");
  await page.goto(base + "/?connection=denied");
  await page.waitForURL(base + "/accounts");
  await page.getByText(/Authorization cancelled/).waitFor();
});

test("workspace navigation, command palette, filters and sorting keep the active view", async (t) => {
  const page = await open(t);
  for (const body of ["First sample", "Second sample"]) {
    await call("save_post", {
      requestId: randomUUID(),
      action: "draft",
      kind: "text",
      channel: "threads",
      body,
    });
  }
  await login(page);
  await click(page, "New post");
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("header button:focus").waitFor();
  assert.equal(
    await button(page, "New post").evaluate((el) => el === document.activeElement),
    true,
  );
  await click(page, "Calendar view");
  await click(page, "Jump to date");
  await page.getByRole("gridcell").nth(9).getByRole("button").click();
  await click(page, "List view");
  assert.equal(await button(page, "Next week").count(), 0);
  await click(page, "Calendar view");
  await button(page, "Next week").waitFor();
  await tab(page, "Drafts");
  await row(page, "Second sample").waitFor();
  assert.match(await page.locator("main article").first().innerText(), /Second sample/);
  await page.getByRole("combobox", { name: "Sort posts" }).press("Enter");
  await page.locator('[role="option"]:focus').waitFor();
  await page.keyboard.press("Home");
  const oldest = page.getByRole("option", { name: "Oldest first" }).and(page.locator(":focus-visible"));
  await oldest.waitFor();
  assert.equal(await oldest.evaluate((el) => getComputedStyle(el).outlineStyle), "solid");
  await page.keyboard.press("Enter");
  await page.locator("main article").first().filter({ hasText: "First sample" }).waitFor();
  await page.getByRole("combobox", { name: "Sort posts" }).and(page.locator(":focus")).waitFor();
  const search = page.getByLabel("Search posts");
  await search.fill("second");
  // Stale rows stay on screen until the search answers.
  await eventually(async () => (await page.locator("main article").count()) === 1);
  await row(page, "Second sample").waitFor();
  assert.equal(await search.evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Control+k");
  await page.getByRole("option", { name: "Connected accounts" }).click();
  await page.getByRole("heading", { name: "Connected accounts" }).waitFor();
  await page.waitForURL(base + "/accounts");
  await page.reload();
  await button(page, "Connect your first account").waitFor();
  await navigate(page, "Automations");
  await page.goBack();
  await page.getByRole("heading", { name: "Connected accounts" }).waitFor();
  await click(page, "Search workspace");
  await page.getByRole("option", { name: "New rule" }).click();
  await page.getByRole("dialog", { name: "New reply rule" }).waitFor();
  assert.equal(await field(page, "enabled").isChecked(), false);
  await page.keyboard.press("Escape");
  await click(page, "Personal menu");
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await click(page, "Personal menu");
  await page.getByRole("menuitemradio", { name: "System" }).click();
  assert.equal(await page.locator("html").getAttribute("data-theme"), null);
});

test("media library retries a failed load and offers the first upload without losing the draft", async (t) => {
  const page = await open(t);
  await login(page);
  await page.setViewportSize({ width: 375, height: 800 });
  await click(page, "New post");
  const dialog = page.getByRole("dialog");
  await field(dialog, "body").fill("Keep this");
  const url = base + "/api/media?kind=image&offset=0";
  await page.route(url, (route) => route.fulfill({ status: 503 }), { times: 1 });
  await checkPending(page, url, button(dialog, "Media library"), "Loading media");
  await dialog.getByRole("alert").filter({ hasText: /Cannot load media/ }).waitFor();
  await click(dialog, "Retry");
  await dialog.getByText("No image uploads yet.").waitFor();
  assert.equal(await field(dialog, "body").inputValue(), "Keep this");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    click(dialog, "Upload your first image"),
  ]);
  await chooser.setFiles([]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("upload requires an owner session and origin, then previews and saves a reusable draft", async (t) => {
  const page = await open(t);
  const url = base + "/api/media";
  assert.equal((await fetch(url + "?kind=image")).status, 401);
  assert.equal((await fetch(url, { method: "POST" })).status, 401);
  await login(page);
  const foreign = await page.request.post(url, { headers: { Origin: "https://other.test" } });
  assert.equal(foreign.status(), 403);
  await click(page, "New post");
  const dialog = page.getByRole("dialog");
  await field(dialog, "body").fill("Local image");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  await dialog.locator("input[type=file]").setInputFiles({ name: "image.png", mimeType: "image/png", buffer: png });
  await dialog.getByAltText("Image preview").waitFor();
  const link = await field(dialog, "mediaUrl").inputValue();
  assert.ok(link.startsWith(url + "/"));
  const partial = await fetch(link, { headers: { Range: "bytes=0-7" } });
  assert.equal(partial.status, 206);
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), png.subarray(0, 8));
  await field(dialog, "mediaUrl").fill("");
  await click(dialog, "Media library");
  await dialog.locator('button img').first().click();
  assert.equal(await field(dialog, "mediaUrl").inputValue(), link);
  await click(dialog, "Save draft");
  await row(page, "Local image").waitFor();
  assert.equal((await call("list_posts", { status: "draft" }))[0].mediaUrl, link);
});

test("the Instagram composer uploads and removes a Reel cover independently of the video", async (t) => {
  await connect("instagram");
  const page = await open(t);
  await login(page);
  await click(page, "New post");
  const dialog = page.getByRole("dialog");
  const mediaUrl = "https://example.test/movie.mp4";
  assert.equal(await field(dialog, "coverUrl").count(), 0);
  await click(dialog, "Reel");
  await field(dialog, "body").fill("Custom cover");
  await field(dialog, "mediaUrl").fill(mediaUrl);
  const jpeg = await page.evaluate(() => document.createElement("canvas").toDataURL("image/jpeg").split(",")[1]);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), click(dialog, "Upload cover")]);
  await chooser.setFiles({ name: "cover.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpeg, "base64") });
  await dialog.getByAltText("Cover preview").waitFor();
  const coverUrl = await field(dialog, "coverUrl").inputValue();
  assert.ok(coverUrl.startsWith(base + "/api/media/") && coverUrl.endsWith(".jpg"));
  await click(dialog, "Save draft");
  await row(page, "Custom cover").waitFor();
  const [draft] = await call("list_posts", { status: "draft" });
  assert.equal(draft.coverUrl, coverUrl);
  assert.equal(draft.mediaUrl, mediaUrl);

  await chooseAction(page, "Edit post");
  assert.equal(await field(dialog, "coverUrl").inputValue(), coverUrl);
  await click(dialog, "Remove cover");
  await click(dialog, "Schedule post");
  const scheduled = await status(draft.id, "scheduled");
  assert.equal(scheduled.coverUrl, null);
  assert.equal(scheduled.mediaUrl, mediaUrl);
});

test("the Instagram composer uploads and schedules a manual Trial Reel", async (t) => {
  const ig = await connect("instagram");
  const page = await open(t);
  await login(page);
  await click(page, "New post");
  const dialog = page.getByRole("dialog");
  const trial = dialog.getByRole("switch", { name: "Trial Reel" });
  assert.equal(await trial.count(), 0);
  await click(dialog, "Reel");
  assert.equal(await trial.isChecked(), false);
  await trial.click();
  await field(dialog, "body").fill("Trial Reel composer");
  const bytes = Buffer.from("000000186674797069736f6d0000000069736f6d6d703431", "hex");
  await dialog.locator('input[type=file]').first().setInputFiles({
    name: "trial.mp4", mimeType: "video/mp4", buffer: bytes,
  });
  await eventually(async () => (await field(dialog, "mediaUrl").inputValue()).endsWith(".mp4"));
  // The local owner upload is a draft asset; dispatch uses a synthetic HTTPS fixture.
  await click(dialog, "Save draft");
  const draftRow = row(page, "Trial Reel composer");
  await draftRow.getByText("Trial Reel · manual sharing").waitFor();
  const [draft] = await call("list_posts", { status: "draft" });
  assert.equal(draft.isTrialReel, true);
  assert.match(draft.mediaUrl, /api\/media\/.*\.mp4$/);

  await chooseAction(page, "Edit post");
  assert.equal(await trial.isChecked(), true);
  await field(dialog, "mediaUrl").fill("https://example.test/trial.mp4");
  await click(dialog, "Schedule post");
  const scheduled = await status(draft.id, "scheduled");
  assert.equal(scheduled.isTrialReel, true);
  assert.equal(scheduled.accountId, ig.id);
  assert.deepEqual(deliveries(), []);
  const sql = postgres(target.href);
  try {
    await sql`update posts set scheduled_at = now() - interval '1 second' where id = ${draft.id}`;
    await stop();
    await start();
    await status(draft.id, "published");
  } finally { await sql.end(); }
  const [container] = deliveries().filter((d) => d.media_type === "REELS");
  assert.equal(container.video_url, "https://example.test/trial.mp4");
  assert.equal(container.share_to_feed, undefined);
  assert.deepEqual(JSON.parse(container.trial_params), { graduation_strategy: "MANUAL" });
});

test("switching the composer away from a Reel drops the hidden Trial Reel setting", async (t) => {
  await connect("instagram");
  const page = await open(t);
  await login(page);
  await click(page, "New post");
  const dialog = page.getByRole("dialog");
  const trial = dialog.getByRole("switch", { name: "Trial Reel" });
  await click(dialog, "Reel");
  await trial.click();
  assert.equal(await trial.isChecked(), true);
  await dialog.locator("button[aria-pressed]", { hasText: /^image$/i }).click();
  assert.equal(await trial.count(), 0);
  await field(dialog, "body").fill("Trial switched to photo");
  await click(dialog, "Save draft");
  await row(page, "Trial switched to photo").waitFor();
  const draft = (await call("list_posts", { status: "draft" })).find(({ body }) => body === "Trial switched to photo");
  assert.equal(draft.kind, "image");
  assert.equal(draft.isTrialReel, false);
});

test("Trial Reel conflicts never replay as a standard reel, and rejection has no fallback", async () => {
  const ig = await connect("instagram");
  const input = {
    accountId: ig.id, channel: "instagram", kind: "video", body: "Trial rejected",
    mediaUrl: "https://example.test/rejection.mp4", action: "publish",
    requestId: randomUUID(), isTrialReel: true,
  };
  await assert.rejects(call("save_post", { ...input, kind: "image" }), /only available for Instagram Reels/);
  await assert.rejects(call("save_post", { ...input, channel: "threads" }), /only available for Instagram Reels/);
  const trial = await call("save_post", input);
  const failed = await status(trial.id, "failed");
  assert.match(failed.error, /HTTP 403/);
  assert.match(failed.error, /no standard Reel was sent/);
  assert.equal((await call("save_post", input)).id, trial.id);
  await assert.rejects(call("save_post", { ...input, isTrialReel: false }), /different post/);
  const standardInput = { ...input, isTrialReel: undefined, requestId: randomUUID(), body: "Standard control" };
  const standard = await call("save_post", standardInput);
  await status(standard.id, "published");
  assert.equal((await call("save_post", { ...standardInput, isTrialReel: false })).id, standard.id);
  const requests = deliveries().filter((d) => d.media_type === "REELS");
  assert.deepEqual(requests.map(({ caption, trial_params }) => [caption, trial_params && JSON.parse(trial_params)]), [
    ["Trial rejected", { graduation_strategy: "MANUAL" }],
    ["Standard control", undefined],
  ]);
});

test("the Instagram composer uploads ordered carousel slides and schedules them with the AI label", async (t) => {
  const profile = await connect("instagram");
  const page = await open(t);
  await login(page);
  await click(page, "New post");
  const dialog = page.getByRole("dialog");
  await click(dialog, "Carousel");
  await field(dialog, "body").fill("Six-slide carousel");
  const aiLabel = dialog.getByRole("switch", { name: "Label as AI-generated" });
  await aiLabel.click();

  const jpeg = Buffer.alloc(16);
  jpeg.set([0xff, 0xd8, 0xff]);
  await dialog.locator("input[type=file]").setInputFiles([
    { name: "slide-1.jpg", mimeType: "image/jpeg", buffer: jpeg },
    { name: "slide-2.jpg", mimeType: "image/jpeg", buffer: jpeg },
  ]);
  await dialog.getByText(/2 added/).waitFor();
  const uploaded = (await field(dialog, "mediaUrls").inputValue()).split("\n");
  assert.equal(uploaded.length, 2);
  assert.notEqual(uploaded[0], uploaded[1]);
  assert.ok(uploaded.every((url) => url.startsWith(base + "/api/media/") && url.endsWith(".jpg")));
  await click(dialog, "Save draft");
  await row(page, "Six-slide carousel").waitFor();
  const [draft] = await call("list_posts", { status: "draft" });
  assert.deepEqual(draft.mediaUrls, uploaded);

  await chooseAction(page, "Edit post");
  assert.equal(await aiLabel.isChecked(), true);
  assert.equal(await field(dialog, "mediaUrls").inputValue(), uploaded.join("\n"));
  const slides = Array.from({ length: 6 }, (_, i) => `https://example.test/slide-${i + 1}.jpg`);
  await field(dialog, "mediaUrls").fill(slides.join("\n"));
  await click(dialog, "Schedule post");
  await row(page, "Six-slide carousel").getByText("6 slides").waitFor();
  const [scheduled] = await call("list_posts", { status: "scheduled" });
  assert.equal(scheduled.accountId, profile.id);
  assert.equal(scheduled.kind, "carousel");
  assert.deepEqual(scheduled.mediaUrls, slides);
  assert.equal(scheduled.isAiGenerated, true);
});

test("reviewed bulk schedules retain independent destinations, times and request IDs", async (t) => {
  const a = await telegram("-101");
  const b = await telegram("-102");
  const page = await open(t);
  await login(page);
  await click(page, "Bulk schedule");
  const dialog = page.getByRole("dialog");
  await pick(page, "Account", /Chat -101/);
  await dialog.getByLabel("Post content").fill("Morning");
  await dialog.getByLabel("Local time").fill("2035-01-10T09:00");
  await click(dialog, "Duplicate");
  await click(dialog, "Review posts");
  await dialog.getByText(/Duplicate delivery/).waitFor();
  await dialog.getByLabel("Account", { exact: true }).last().click();
  await page.getByRole("option", { name: /Chat -102/ }).click();
  await dialog.getByLabel("Post content").last().fill("Evening");
  await dialog.getByLabel("Local time").last().fill("2035-01-10T19:00");
  await click(dialog, "Review posts");
  assert.deepEqual(await call("list_posts"), []);
  await click(dialog, "Schedule 2 posts");
  await dialog.waitFor({ state: "detached" });
  const rows = await call("list_posts", { status: "scheduled" });
  assert.equal(new Set(rows.map((r) => r.requestId)).size, 2);
  assert.deepEqual(rows.map((r) => [r.body, r.accountId, r.scheduledAt]).sort(), [
    ["Evening", b.id, "2035-01-10T13:30:00.000Z"], ["Morning", a.id, "2035-01-10T03:30:00.000Z"],
  ]);
  assert.deepEqual(deliveries(), []);
});

test("mobile composer saves private drafts, edits, filters and cancels across reloads", async (t) => {
  const page = await open(t);
  await page.setViewportSize({ width: 320, height: 720 });
  await login(page);
  await click(page, "Calendar view");
  await click(page, "Next week");
  await click(page, "Today");
  await click(page, "List view");
  await click(page, "New post");
  assert.ok(await button(page, "Schedule post").isDisabled());
  await click(page, "Reel");
  await field(page, "body").fill("First draft");
  await field(page, "mediaUrl").fill("http://example.test/movie.mp4");
  await click(page, "Save draft");
  await page.getByRole("dialog").getByRole("alert").waitFor();
  await field(page, "mediaUrl").fill("https://example.test/movie.mp4");
  const sql = postgres(target.href);
  try {
    await sql.begin(async (tx) => {
      await tx`lock table posts in share mode`;
      await click(page, "Save draft");
      assert.ok(await button(page, "Saving draft…").isDisabled());
      assert.ok(await button(page, "Schedule post").isDisabled());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    });
  } finally {
    await sql.end();
  }
  await row(page, "First draft").waitFor();
  await chooseAction(page, "Edit post");
  assert.equal(await field(page, "mediaUrl").inputValue(), "https://example.test/movie.mp4");
  await field(page, "body").fill("Final draft");
  await click(page, "Save draft");
  await row(page, "Final draft").waitFor();
  await page.reload();
  await tab(page, "Drafts");
  await pick(page, "Filter by account", "All LinkedIn");
  await page.getByText("No matching posts.").waitFor();
  await click(page, "Clear filters");
  await row(page, "Final draft").waitFor();
  await pick(page, "Filter by account", "All Instagram");
  await row(page, "Final draft").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await chooseAction(page, "Cancel post");
  await click(page, "Go back");
  await chooseAction(page, "Cancel post");
  await click(page.getByRole("alertdialog"), "Cancel post");
  await click(page, "Clear filters");
  await page.getByText("No drafts", { exact: true }).waitFor();
  await tab(page, "Cancelled");
  await row(page, "Final draft").waitFor();
  assert.equal(
    (await call("list_posts", { status: "cancelled" })).find((p) => p.body === "Final draft").kind,
    "video",
  );
  await click(page, "Toggle Sidebar");
  await navigate(page, "Automations");
  await click(page, "New rule");
  await field(page, "keyword").fill("keep me");
  await page.route(base + "/api/connect/instagram", (route) => route.abort());
  page.once("dialog", (dialog) => dialog.dismiss());
  await click(page, "Connect Instagram");
  assert.equal(await field(page, "keyword").inputValue(), "keep me");
  page.once("dialog", (dialog) => dialog.accept());
  const destination = await authorize(page, "Instagram", button(page, "Connect Instagram"));
  assert.equal(destination.hostname, "www.instagram.com");
});

test("the composer remembers a replacement image only for the current draft", async (t) => {
  const original = "https://example.test/original.jpg";
  const replacement = "https://example.test/replacement.jpg";
  await call("save_post", {
    channel: "telegram",
    action: "draft",
    kind: "image",
    mediaUrl: original,
    body: "Original draft",
  });
  const page = await open(t);
  await login(page);
  await tab(page, "Drafts");
  await chooseAction(page, "Edit post");
  assert.equal(await field(page, "mediaUrl").inputValue(), original);
  await field(page, "mediaUrl").fill(replacement);
  await click(page.getByRole("dialog"), "Telegram");
  assert.equal(await field(page, "mediaUrl").inputValue(), replacement);
  await page.getByRole("button", { name: /^text$/i }).click();
  await page.getByRole("button", { name: /^image$/i }).click();
  assert.equal(await field(page, "mediaUrl").inputValue(), replacement);
  await click(page, "Save draft");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal((await call("list_posts"))[0].mediaUrl, replacement);

  await chooseAction(page, "Edit post");
  await page.getByRole("button", { name: /^text$/i }).click();
  await click(page, "Save draft");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  const [saved] = await call("list_posts");
  assert.equal(saved.kind, "text");
  assert.equal(saved.mediaUrl, null);
  await click(page, "New post");
  assert.equal(await field(page, "mediaUrl").inputValue(), "");
});

// Keep consent local while exercising the real sign-in redirect and state cookie.
async function authorize(page, channel, trigger) {
  const url = base + "/api/connect/" + channel.toLowerCase();
  await page.route(url, async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    await route.fulfill({ response, status: 200, body: "Simulated consent" });
  }, { times: 1 });
  const [redirect] = await Promise.all([page.waitForResponse(url), trigger.click()]);
  return new URL(redirect.headers().location);
}

test("OAuth requires a valid state, handles denial and exchanges each supported login exactly once", async (t) => {
  const page = await open(t);
  await login(page);
  assert.equal((await page.request.get(base + "/api/connect/telegram")).status(), 404);
  await navigate(page, "Connected accounts");
  for (const [channel, host, identity] of [
    ["Instagram", "www.instagram.com", "@studio101"],
    ["Threads", "threads.net", "@threadstudio"],
    ["LinkedIn", "www.linkedin.com", "Taylor"],
  ]) {
    await click(page, "Add account");
    const dialog = page.getByRole("dialog");
    assert.equal(await field(dialog, "token").count(), 0);
    const url = base + "/api/connect/" + channel.toLowerCase();
    const destination = await authorize(page, channel, button(dialog, channel));
    assert.equal(destination.hostname, host);
    if (channel === "Instagram")
      assert.ok(destination.searchParams.get("scope").split(",").includes("instagram_business_manage_insights"));
    assert.equal(destination.searchParams.get("redirect_uri"), url);
    const state = destination.searchParams.get("state");
    assert.ok(state);
    await page.goto(url + "?code=approved&state=wrong");
    await page.getByText(/Authorization expired/).waitFor();
    const callback = url + "?code=approved&state=" + state;
    await page.goto(callback);
    await page.getByText("Account connected.").waitFor();
    await page.waitForURL(base + "/accounts");
    await row(page, identity).waitFor();
    await page.goto(callback);
    await page.getByText(/Authorization expired/).waitFor();
  }
  await page.goto(base + "/api/connect/instagram?error=temporarily_unavailable&error_description=private-detail");
  await page.getByText(/Connection failed.*try again/).waitFor();
  assert.doesNotMatch(await page.locator("main").innerText(), /temporarily_unavailable|private-detail/);
  await page.goto(base + "/api/connect/instagram?error=access_denied");
  await page.getByText(/Authorization cancelled/).waitFor();
  await page.waitForURL(base + "/accounts");
  await click(page, "Add account");
  const auth = await authorize(page, "Instagram", button(page.getByRole("dialog"), "Instagram"));
  await page.goto(base + "/api/connect/instagram?code=invalid&state=" + auth.searchParams.get("state"));
  await page.getByText(/Connection failed.*permissions/).waitFor();
  const accounts = await call("list_accounts");
  assert.equal(accounts.length, 3);
  assert.ok(accounts.every((a) => a.connected && Date.parse(a.expiresAt) > Date.now()));
  const sql = postgres(target.href);
  try {
    const credentials = async () =>
      (await sql`select token, refresh_token from accounts where channel='linkedin'`)[0];
    const before = await credentials();
    assert.ok(before.refresh_token && before.refresh_token !== "fixture-refresh");
    await click(page, "Add account");
    const dialog = page.getByRole("dialog");
    await click(dialog, "Use an access token");
    await click(dialog, "LinkedIn");
    await field(dialog, "token").fill(secret());
    await click(dialog, "Import token");
    await page.getByText(/LinkedIn renewal is active/).waitFor();
    const retained = await credentials();
    assert.ok(retained.token === before.token && retained.refresh_token === before.refresh_token);
    await stop();
    await start();
    await eventually(
      async () =>
        (await call("list_accounts")).filter(
          (a) => Date.parse(a.expiresAt) > Date.now() + 30 * 86400000,
        ).length === 3,
    );
    assert.deepEqual(
      deliveries()
        .map((d) => d.refresh)
        .sort(),
      ["ig_refresh_token", "linkedin", "th_refresh_token"],
    );
    const after = await credentials();
    assert.ok(
      after.refresh_token &&
        after.refresh_token !== "fixture-rotated" &&
        after.refresh_token !== before.refresh_token,
    );
    // The fixture accepts only the new grant's refresh token, never the rotated one.
    const url = base + "/api/connect/linkedin";
    const redirect = await page.request.get(url, { maxRedirects: 0 });
    const state = new URL(redirect.headers().location).searchParams.get("state");
    await page.goto(url + "?code=approved&state=" + state);
    await page.getByText("Account connected.").waitFor();
    await stop();
    await start();
    await eventually(() => deliveries().filter((d) => d.refresh === "linkedin").length === 2);
    await call("disconnect_account", { id: accounts.find((a) => a.channel === "linkedin").id });
    const removed = await credentials();
    assert.equal(removed.token, null);
    assert.equal(removed.refresh_token, null);
    await stop();
    await start();
    assert.equal(deliveries().length, 4);
  } finally {
    await sql.end();
  }
});

test("Instagram Unified Login connects one assigned account and keeps its system token across restarts", async (t) => {
  const config = { INSTAGRAM_CONFIG_ID: "123456" };
  const callback = base + "/api/connect/instagram";
  await stop();
  try {
    await start(config);
    const page = await open(t);
    await login(page);
    for (const code of ["multiple", "unsubscribed", "approved"]) {
      const url = await authorize(page, "Instagram", button(page, "Connect Instagram"));
      assert.equal(url.origin + url.pathname, "https://www.facebook.com/dialog/oauth");
      const query = url.searchParams;
      assert.equal(query.get("client_id"), environment.INSTAGRAM_APP_ID);
      assert.equal(query.get("config_id"), config.INSTAGRAM_CONFIG_ID);
      assert.equal(query.get("prompt"), "login");
      assert.equal(query.get("response_type"), "code");
      assert.equal(query.get("redirect_uri"), callback);
      assert.ok(!query.has("client_secret") && !query.has("scope") && query.get("state"));
      await page.goto(callback + "?code=" + code + "&state=" + query.get("state"));
      if (code !== "approved") {
        await page.getByText(code === "multiple" ? /one Instagram account/i : /comments webhook/i).waitFor();
        await page.waitForURL(base + "/accounts");
        assert.deepEqual(await call("list_accounts"), []);
        assert.deepEqual(deliveries(), []);
      }
    }
    await page.getByText("Account connected.").waitFor();
    await row(page, "@studio303").waitFor();
    await stop();
    await start(config);
    await eventually(async () => (await fetch(base + "/api/scheduler")).status === 204);
    assert.deepEqual(deliveries(), [{ path: "/v27.0/303/subscribed_apps" }]);
    const accounts = await call("list_accounts");
    assert.equal(accounts.length, 1);
    const [account] = accounts;
    assert.equal(account.externalId, "303");
    assert.equal(account.expiresAt, null);
    assert.equal(account.refreshFailedAt, null);
    const [media] = await call("list_instagram_media", { accountId: account.id });
    assert.equal(media.permalink, "https://www.instagram.com/reel/unified/");
  } finally {
    await stop();
    await reset();
    await start();
  }
});

async function connect(channel, { token = secret(), chatId, externalId = chatId } = {}) {
  const page = await open();
  try {
    await login(page);
    await navigate(page, "Connected accounts");
    await click(page, "Add account");
    const dialog = page.getByRole("dialog");
    if (!chatId) await click(dialog, "Use an access token");
    await dialog.getByRole("button", { name: new RegExp("^" + channel + "$", "i") }).click();
    await field(dialog, "token").fill(token);
    if (chatId) await field(dialog, "chatId").fill(chatId);
    await click(dialog, chatId ? "Connect" : "Import token");
    await dialog.waitFor({ state: "detached" });
    const account = (await call("list_accounts")).find(
      (a) => a.channel === channel && (!externalId || a.externalId === externalId),
    );
    assert.ok(account?.connected);
    return account;
  } finally {
    await page.close();
  }
}
const bot = () => "123:" + secret();
const telegram = (chatId, token = bot()) => connect("telegram", { chatId, token });

test("switching platforms preserves the chosen chat only for the current post", async (t) => {
  const first = await telegram("-812");
  const second = await telegram("-813");
  const draft = await call("save_post", {
    channel: "telegram", accountId: first.id, kind: "text", body: "Move chat", action: "draft",
  });
  const page = await open(t);
  await login(page);
  await tab(page, "Drafts");
  await chooseAction(page, "Edit post");
  const dialog = page.getByRole("dialog");
  await pick(page, "Account", second.name + " · " + second.externalId);
  await click(dialog, "Threads");
  await click(dialog, "Telegram");
  assert.equal(await field(page, "accountId").inputValue(), second.id);
  await click(dialog, "Save draft");
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await status(draft.id, "draft")).accountId, second.id);
  await click(page, "New post");
  assert.equal(await field(page, "accountId").inputValue(), "");
});

test("the composer retains a changed destination when account reads recover", async (t) => {
  const first = await telegram("-810");
  const second = await telegram("-811");
  const draft = await call("save_post", {
    channel: "telegram", accountId: first.id, kind: "text", body: "Move me", action: "draft",
  });
  const page = await open(t);
  await login(page);
  await tab(page, "Drafts");
  await chooseAction(page, "Edit post");
  await pick(page, "Account", second.name + " · " + second.externalId);
  const dialog = page.getByRole("dialog");
  const sql = postgres(target.href);
  try {
    await sql`alter table accounts rename column name to unavailable`;
    try {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await button(dialog, "Retry").waitFor();
      assert.ok(await button(dialog, "Save draft").isDisabled());
    } finally {
      await sql`alter table accounts rename column unavailable to name`;
    }
  } finally {
    await sql.end();
  }
  await click(dialog, "Retry");
  await button(dialog, "Retry").waitFor({ state: "hidden" });
  assert.equal(await field(page, "accountId").inputValue(), second.id);
  await click(dialog, "Save draft");
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await status(draft.id, "draft")).accountId, second.id);
});

test("Instagram capabilities reflect each profile’s own subscriptions", async (t) => {
  const a = await connect("instagram", { token: secret() + "-404", externalId: "404" });
  const b = await connect("instagram", { token: secret() + "-202", externalId: "202" });
  const page = await open(t);
  await login(page);
  await navigate(page, "Connected accounts");
  for (const [profile, expected] of [[a, "Missing"], [b, "Simulated"]]) {
    const account = row(page, profile.name);
    await account.waitFor();
    assert.equal(await account.getByText("Messaging capabilities").count(), 1);
    await account.getByText("Messaging capabilities").click();
    const dialog = page.getByRole("dialog");
    assert.match(await dialog.innerText(), new RegExp("Message subscription\\s+" + expected));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  }
});

test("Instagram capabilities report missing comments after a successful subscription request", async () => {
  const { instagramCapabilities } = await connect("instagram", { token: secret() + "-missing-comments" });
  assert.equal(instagramCapabilities.comments, "Missing");
  assert.equal(instagramCapabilities.messages, "Simulated");
  assert.match(instagramCapabilities.recovery, /reconnect/);
});

test("Instagram capabilities keep strict and technical clearance separate without direct fallback", async () => {
  const account = await connect("instagram", { token: secret() + "-404", externalId: "404" });
  await assert.rejects(call("save_rule", {
    requestId: randomUUID(), accountId: account.id, keyword: "city", dm: "Offer",
    mediaId: "40477", enabled: true, strict: true,
  }), /strict/);
  assert.deepEqual(await call("list_rules"), []);
  assert.deepEqual(deliveries(), []);
  assert.equal(account.instagramCapabilities.followLookup, "Unavailable");
  assert.equal(account.instagramCapabilities.strictPolicy, "Unverified");
});

test("Instagram capabilities keep technical follow support without granting strict policy clearance", async () => {
  const { instagramCapabilities: initial } = await connect("instagram");
  assert.equal(initial.strictPolicy, "Simulated");
  await stop();
  try {
    await start({ POSTDOCK_SIMULATE_STRICT_POLICY: "" });
    const [{ instagramCapabilities: saved }] = await call("list_accounts");
    assert.equal(saved.followLookup, "Simulated");
    assert.equal(saved.strictPolicy, "Unverified");
  } finally {
    await stop();
    await start();
  }
});

test("Instagram capabilities keep dated simulated evidence after a restart", async () => {
  const { instagramCapabilities: initial } = await connect("instagram");
  await stop();
  try {
    await start({ POSTDOCK_SIMULATION: "" });
    const [{ instagramCapabilities: saved }] = await call("list_accounts");
    assert.equal(saved.login, "Instagram Login");
    assert.match(saved.checkedAt ?? "", /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(saved.checkedAt, initial.checkedAt);
    assert.equal(saved.messages, "Simulated");
    assert.equal(saved.strictPolicy, "Unverified");
  } finally {
    await stop();
    await start();
  }
});

test("Instagram capabilities explain recovery after disconnect without affecting another profile", async () => {
  const account = await connect("instagram");
  const other = await connect("instagram", { token: secret() + "-202", externalId: "202" });
  await call("disconnect_account", { id: account.id });
  const [a, b] = await call("list_accounts");
  assert.equal(a.instagramCapabilities.textOpener, "Unavailable");
  assert.match(a.instagramCapabilities.recovery, /reconnect.*Connected accounts/i);
  assert.deepEqual(other.instagramCapabilities, b.instagramCapabilities);
  const rule = await call("save_rule", {
    requestId: randomUUID(), accountId: b.id, mediaId: "20277",
    enabled: true, dm: "Direct offer", keyword: "city",
  });
  assert.equal(rule.enabled, true);
});

test("Connected accounts lists profiles and chats, with filters and separate history", async (t) => {
  const page = await open(t);
  const profile = await connect("instagram");
  await telegram("-100");
  await telegram("-200");
  await login(page);
  await navigate(page, "Connected accounts");
  const rows = page.locator("main tbody tr");
  await row(page, profile.name).getByText("Instagram", { exact: true }).waitFor();
  assert.equal(await rows.count(), 3);
  await pick(page, "Filter by platform", "Telegram");
  assert.equal(await rows.count(), 2);
  const search = page.getByLabel("Search accounts");
  await search.fill("-100");
  assert.equal(await rows.count(), 1);
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 720 });
    const heading = page.getByRole("heading", { name: "Connected accounts" });
    assert.ok(await heading.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.locator("header").getByText("3", { exact: true }).waitFor();
    const action = button(row(page, "Long channel name"), "Disconnect");
    assert.ok(await action.evaluate((el) => el.getBoundingClientRect().right <= innerWidth));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await search.fill("studio");
  await page.getByText("No matching accounts.").waitFor();
  await click(page, "Clear filters");
  assert.equal(await rows.count(), 3);
  await call("disconnect_account", { id: profile.id });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.reload();
  await page.locator("header").getByText("2", { exact: true }).waitFor();
  assert.equal(await rows.count(), 2);
  await page.getByRole("combobox", { name: "Filter by status" }).getByText("Current accounts").waitFor();
  await pick(page, "Filter by status", "All statuses");
  assert.equal(await rows.count(), 3);
  await row(page, profile.name).getByText("Disconnected", { exact: true }).waitFor();
  await pick(page, "Filter by platform", "Telegram");
  assert.equal(await rows.count(), 2);
  assert.equal(await row(page, profile.name).count(), 0);
  await pick(page, "Filter by platform", "All platforms");
  await pick(page, "Filter by status", "Disconnected");
  assert.equal(await rows.count(), 1);
  const reconnect = button(row(page, profile.name), "Reconnect");
  const destination = await authorize(page, "Instagram", reconnect);
  assert.equal(destination.hostname, "www.instagram.com");
});

test("two Telegram chats share one bot; schedule in local time, reschedule, disconnect and reconnect", async (t) => {
  const page = await open(t);
  const token = bot();
  const other = await telegram("-100", token);
  await login(page);
  await navigate(page, "Connected accounts");
  await click(page, "Add account");
  await click(page.getByRole("dialog"), "Telegram");
  await field(page, "token").fill(token);
  await field(page, "chatId").fill("missing");
  await click(page.getByRole("dialog"), "Connect");
  await page.getByText(/Provider returned HTTP 403/).waitFor();
  await field(page, "chatId").fill("-200");
  await click(page.getByRole("dialog"), "Connect");
  await row(page, "Chat -200").waitFor();
  const accounts = await call("list_accounts");
  const account = accounts.find((a) => a.externalId === "-200");
  assert.notEqual(account.id, other.id);
  assert.equal(accounts.length, 2);
  await click(page, "Filter by Telegram");
  await page.waitForURL(base + "/");
  await page.getByRole("combobox", { name: "Filter by account" }).getByText("All Telegram").waitFor();
  await pick(page, "Filter by account", account.name + " · " + account.externalId);
  await click(page, "New post");
  assert.equal(await field(page, "accountId").inputValue(), account.id);
  await page.setViewportSize({ width: 320, height: 720 });
  await pick(page, "Account", other.name + " · " + other.externalId);
  assert.equal(await field(page, "accountId").inputValue(), other.id);
  const selected = page.locator('#account-picker [data-slot="select-value"]');
  assert.ok(await selected.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await selected.getByText("· " + other.externalId, { exact: true }).waitFor();
  await page.setViewportSize({ width: 1280, height: 720 });
  await pick(page, "Account", account.name + " · " + account.externalId);
  await field(page, "body").fill("Local schedule");
  await field(page, "time").fill("2035-10-01T11:00");
  await click(page, "Publish now");
  await click(page, "Schedule");
  assert.equal(await field(page, "time").inputValue(), "2035-10-01T11:00");
  await click(page, "Schedule post");
  await row(page, "Local schedule").waitFor();
  const [post] = await call("list_posts", { accountId: account.id, status: "scheduled" });
  assert.equal(post.scheduledAt, "2035-10-01T05:30:00.000Z");
  await chooseAction(page, "Edit post");
  await field(page, "time").fill("2035-10-03T12:00");
  await field(page, "body").fill("Moved");
  await click(page, "Schedule post");
  await row(page, "Moved").waitFor();
  const [edited] = await call("list_posts", { status: "scheduled" });
  assert.equal(edited.id, post.id);
  assert.equal(edited.scheduledAt, "2035-10-03T06:30:00.000Z");
  await navigate(page, "Connected accounts");
  await click(row(page, "Chat -200"), "Disconnect");
  const dialog = page.getByRole("alertdialog");
  assert.match(await dialog.innerText(), /Telegram.*-200.*Chat -200/);
  assert.match(await dialog.innerText(), /cancels queued posts and pauses/);
  const sql = postgres(target.href);
  try {
    await sql.begin(async (tx) => {
      await tx`lock table accounts in share mode`;
      await click(dialog, "Disconnect");
      await button(dialog, "Disconnecting…").waitFor();
      assert.ok(await button(dialog, "Disconnecting…").isDisabled());
    });
  } finally {
    await sql.end();
  }
  await dialog.waitFor({ state: "hidden" });
  await page.locator("header").getByText("1", { exact: true }).waitFor();
  assert.equal(await row(page, "Chat -200").count(), 0);
  await pick(page, "Filter by status", "Disconnected");
  await row(page, "Chat -200").getByText("Disconnected", { exact: true }).waitFor();
  await navigate(page, "Planner");
  await click(page, "New post");
  assert.equal(await field(page, "accountId").inputValue(), other.id);
  await click(page, "Close");
  assert.equal((await call("list_posts", { status: "cancelled" }))[0].id, post.id);
  assert.equal((await telegram("-200", token)).id, account.id);
  assert.equal((await call("list_accounts")).filter((a) => a.connected).length, 2);
});

function deliveries() {
  return readFileSync(environment.RECEIPTS, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
async function status(id, state) {
  return eventually(async () =>
    (await call("list_posts", { status: state })).find((p) => p.id === id),
  );
}

const r2MediaPath = /^\/uploads\/postdock\/media\/[a-f0-9-]{36}$/;

async function privateR2({ beforeVerification, canDelete } = {}) {
  const objects = new Map();
  const requests = [];
  const fetches = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const signed = /^[a-f0-9]{64}$/.test(url.searchParams.get("X-Amz-Signature") ?? "");
    const headerSigned = req.headers.authorization?.startsWith("AWS4-HMAC-SHA256 ");
    if (!r2MediaPath.test(url.pathname) || !(signed || headerSigned)) {
      res.writeHead(403).end();
      return;
    }
    const object = objects.get(url.pathname);
    requests.push({ method: req.method, path: url.pathname, range: req.headers.range, signed });
    if (req.method === "PUT" && signed && req.headers["if-none-match"] === "*") {
      if (object) {
        req.resume();
        res.writeHead(412).end();
        return;
      }
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const bytes = Buffer.concat(chunks);
        if (Number(req.headers["content-length"]) !== bytes.length) {
          res.writeHead(400).end();
          return;
        }
        objects.set(url.pathname, { bytes, type: req.headers["content-type"], etag: '"fixture-media"' });
        res.writeHead(200).end();
      } catch {
        res.writeHead(400).end();
      }
      return;
    }
    if (req.method === "DELETE" && headerSigned) {
      if (canDelete && !canDelete()) {
        res.writeHead(503).end();
        return;
      }
      objects.delete(url.pathname);
      res.writeHead(204).end();
      return;
    }
    if (!object) {
      res.writeHead(404).end();
      return;
    }
    const { bytes, type, etag } = object;
    const headers = { "Content-Type": type, "Content-Length": bytes.length, ETag: etag };
    if (req.method === "HEAD" && headerSigned) {
      if (beforeVerification) await beforeVerification();
      res.writeHead(200, headers).end();
    } else if (req.method === "GET" && headerSigned && req.headers.range === "bytes=0-15" && req.headers["if-match"] === etag)
      res.writeHead(206, { ...headers, "Content-Length": 16, "Content-Range": `bytes 0-15/${bytes.length}` }).end(bytes.subarray(0, 16));
    else if (req.method === "GET" && signed) res.writeHead(200, headers).end(bytes);
    else res.writeHead(403).end();
  });
  fetches.listen(0, "127.0.0.1");
  await once(fetches, "listening");
  const env = {
    AWS_ENDPOINT_URL_S3: `http://127.0.0.1:${fetches.address().port}`,
    AWS_ACCESS_KEY_ID: "fixture-access-key",
    AWS_SECRET_ACCESS_KEY: "fixture-secret-key",
    AWS_REGION: "auto",
    STORAGE_BUCKET: "uploads",
  };
  return { env, objects, requests, close: () => new Promise((resolve, reject) => {
    fetches.close((error) => error ? reject(error) : resolve());
    fetches.closeAllConnections();
  }) };
}

test("MCP schedules a Reel, adds a private R2 cover and cleans up both after the publish receipt", async (t) => {
  const storage = await privateR2();
  const sql = postgres(target.href);
  await stop();
  try {
    await start(storage.env);
    const ig = await connect("instagram");
    const other = await connect("instagram", { token: secret() + "-202", externalId: "202" });
    const body = Buffer.from("000000186674797069736f6d0000000069736f6d6d703431", "hex");
    assert.ok((await client.listTools()).tools.some(({ name }) => name === "prepare_media_upload"));
    const ticket = await call("prepare_media_upload", { accountId: ig.id, contentType: "video/mp4", sizeBytes: body.length });
    const put = new URL(ticket.uploadUrl);
    assert.equal(put.origin, storage.env.AWS_ENDPOINT_URL_S3);
    assert.match(put.pathname, r2MediaPath);
    const headers = new Headers(ticket.uploadHeaders);
    assert.equal(headers.get("Content-Type"), "video/mp4");
    assert.equal(headers.get("Content-Length"), String(body.length));
    assert.equal(headers.get("If-None-Match"), "*");
    assert.match(put.searchParams.get("X-Amz-SignedHeaders"), /if-none-match/);
    const input = {
      channel: "instagram", kind: "video", accountId: ig.id, body: "Private Reel",
      action: "schedule", scheduledAt: "2035-10-04T12:00:00+05:30", requestId: randomUUID(),
      mediaUploadToken: ticket.uploadToken,
    };
    const inspect = { accountId: ig.id, mediaUploadToken: ticket.uploadToken };
    assert.equal((await call("inspect_media_upload", inspect)).status, "missing");
    await assert.rejects(call("inspect_media_upload", { ...inspect, accountId: other.id }), /selected account/);
    await assert.rejects(call("save_post", input), /upload/i);
    assert.equal((await fetch(put, { method: "PUT", headers, body })).status, 200);
    assert.equal((await fetch(put, { method: "PUT", headers, body })).status, 412);
    assert.deepEqual(await call("inspect_media_upload", inspect), { status: "uploaded" });
    assert.equal((await fetch(put.origin + put.pathname)).status, 403);
    await assert.rejects(call("save_post", { ...input, accountId: other.id }), /account/i);
    await assert.rejects(call("save_post", { ...input, mediaUrl: "https://example.test/clip.mp4" }), /media|upload/i);
    const scheduled = await call("save_post", input);
    assert.deepEqual(scheduled.r2Media.map(({ id, kind }) => ({ id, kind })), [{ id: put.pathname.split("/").at(-1), kind: "video" }]);
    assert.match(scheduled.r2Media[0].locationId, /^[a-f0-9]{64}$/);
    assert.equal(scheduled.r2UploadExpiresAt, ticket.expiresAt);
    assert.equal((await call("save_post", input)).id, scheduled.id);
    await assert.rejects(call("save_post", { ...input, requestId: randomUUID() }), /upload.*(?:use|bound|attach)|already/i);
    const jpeg = Buffer.alloc(16);
    jpeg.set([0xff, 0xd8, 0xff]);
    const cover = await call("prepare_media_upload", { accountId: ig.id, contentType: "image/jpeg", sizeBytes: jpeg.length });
    const coverPut = new URL(cover.uploadUrl);
    assert.equal((await fetch(coverPut, { method: "PUT", headers: cover.uploadHeaders, body: jpeg })).status, 200);
    await assert.rejects(call("save_post", { ...input, coverUploadToken: ticket.uploadToken }), /JPEG/);
    await assert.rejects(call("save_post", { ...input, coverUploadToken: cover.uploadToken }), /different post/);
    const onlyCover = { ...input, mediaUploadToken: undefined, coverUploadToken: cover.uploadToken, requestId: randomUUID() };
    await assert.rejects(call("save_post", onlyCover), /media URL/);
    await assert.rejects(call("save_post", { ...onlyCover, accountId: other.id }), /selected account/);
    const updated = await call("save_post", {
      id: scheduled.id, revision: scheduled.revision, accountId: ig.id, coverUploadToken: cover.uploadToken,
    });
    assert.deepEqual(updated.r2Media[0], scheduled.r2Media[0]);
    assert.equal(updated.r2Media[1].role, "cover");
    assert.equal(updated.r2UploadExpiresAt, cover.expiresAt);
    await assert.rejects(call("save_post", { ...onlyCover, mediaUrl: "https://example.test/another.mp4" }), /already attached/);
    const revised = await call("save_post", { id: updated.id, revision: updated.revision, body: "Revised Reel" });
    assert.deepEqual(revised.r2Media, updated.r2Media);
    assert.ok(storage.objects.has(put.pathname));
    assert.ok(!storage.requests.some(({ method }) => method === "DELETE"));

    await stop();
    await sql`update posts set scheduled_at = now() - interval '1 second' where id = ${scheduled.id}`;
    await start(storage.env);
    const published = await status(scheduled.id, "published");
    assert.equal(published.remoteId, "701");
    assert.ok(Date.parse(published.r2CleanupAt) >= Date.parse(cover.expiresAt));
    const reel = deliveries().filter(({ media_type }) => media_type === "REELS");
    assert.equal(reel.length, 1);
    assert.equal(reel[0].video_url, put.origin + put.pathname);
    assert.equal(reel[0].cover_url, coverPut.origin + coverPut.pathname);
    assert.deepEqual(storage.requests.filter(({ method, range }) => method === "GET" && !range), [
      { method: "GET", path: put.pathname, range: undefined, signed: true },
      { method: "GET", path: coverPut.pathname, range: undefined, signed: true },
    ]);
    assert.ok(storage.objects.has(put.pathname));
    assert.ok(storage.objects.has(coverPut.pathname));

    await stop();
    await sql`update posts set r2_upload_expires_at = now() - interval '2 minutes', r2_cleanup_at = now() - interval '1 second' where id = ${scheduled.id}`;
    const otherStorage = await privateR2();
    try {
      await start(otherStorage.env);
      const retrying = await eventually(async () => {
        const post = await status(scheduled.id, "published");
        return post.r2CleanupError && post;
      });
      assert.match(retrying.r2CleanupError, /original R2 storage location/);
      assert.ok(retrying.r2CleanupAt);
      assert.equal(retrying.r2CleanupCompletedAt, null);
      assert.ok(!otherStorage.requests.some(({ method }) => method === "DELETE"));
      assert.ok(storage.objects.has(put.pathname));
    } finally {
      await stop();
      await otherStorage.close();
    }
    await sql`update posts set r2_cleanup_at = now() - interval '1 second' where id = ${scheduled.id}`;
    await start(storage.env);
    const cleaned = await eventually(async () => {
      const post = await status(scheduled.id, "published");
      return post.r2CleanupCompletedAt && post;
    });
    assert.equal(cleaned.r2CleanupAt, null);
    assert.equal(cleaned.r2CleanupError, null);
    assert.equal(cleaned.remoteId, "701");
    assert.equal(deliveries().filter(({ media_type }) => media_type === "REELS").length, 1);
    assert.equal(storage.objects.size, 0);
    assert.equal(storage.requests.filter(({ method }) => method === "DELETE").length, 2);
    const page = await open(t);
    await login(page);
    await tab(page, "Published");
    const post = row(page, revised.body);
    await post.getByText("Private media deleted from R2").waitFor();
    assert.equal(await button(post, "Copy without private media").count(), 1);
  } finally {
    await stop();
    await storage.close();
    await sql.end();
    await start();
  }
});

for (const outcome of ["confirmed", "rate-limit", "lost-receipt"]) {
  test("Instagram disconnect preserves an in-flight publication with outcome " + outcome, async () => {
    const storage = await privateR2();
    const release = environment.RECEIPTS + ".instagram-release";
    const countPublishes = () => deliveries().filter(({ path }) => path?.endsWith("/media_publish")).length;
    await stop();
    try {
      await start({ ...storage.env, INSTAGRAM_PUBLISH_GATE: outcome });
      const account = await connect("instagram");
      const automation = { trigger: { type: "any_comment" }, dm: "The link", enabled: true };
      const body = Buffer.from("000000186674797069736f6d0000000069736f6d6d703431", "hex");
      const upload = await call("prepare_media_upload", { accountId: account.id, contentType: "video/mp4", sizeBytes: body.length });
      assert.equal((await fetch(upload.uploadUrl, { method: "PUT", headers: upload.uploadHeaders, body })).status, 200);
      const pending = await call("save_post", {
        channel: "instagram", kind: "image", body: "Future photo", mediaUrl: "https://example.test/photo.jpg",
        accountId: account.id, action: "schedule", scheduledAt: "2035-10-04T12:00:00+05:30", requestId: randomUUID(),
      });
      const input = {
        channel: "instagram", kind: "video", body: "In-flight private Reel", accountId: account.id,
        action: "publish", requestId: randomUUID(), mediaUploadToken: upload.uploadToken, automation,
      };
      const post = await call("save_post", input);
      await eventually(() => countPublishes() === 1);
      const sending = await status(post.id, "sending");
      assert.ok(sending.instagramPublishStartedAt);
      await call("disconnect_account", { id: account.id });
      assert.equal((await status(pending.id, "cancelled")).status, "cancelled");
      const disconnected = await status(post.id, "sending");
      assert.equal(disconnected.instagramDispatchDisconnected, true);
      assert.equal((await connect("instagram")).id, account.id);
      writeFileSync(release, "continue");

      if (outcome === "confirmed") {
        const published = await status(post.id, "published");
        assert.equal(published.remoteId, "701");
        assert.ok(Date.parse(published.r2CleanupAt) >= Date.parse(upload.expiresAt) + 60_000);
        const rules = await call("list_rules");
        assert.equal(rules.length, 1);
        assert.equal(rules[0].mediaId, "701");
        assert.equal(rules[0].enabled, false);
        assert.equal((await call("save_post", input)).id, post.id);
        assert.equal((await call("list_rules")).length, 1);
      } else if (outcome === "rate-limit") {
        const cancelled = await status(post.id, "cancelled");
        assert.equal(cancelled.instagramContainerStatus, "REJECTED");
        assert.equal(cancelled.retryAt, null);
        assert.deepEqual(await call("list_rules"), []);
      } else {
        const failed = await status(post.id, "failed");
        assert.equal(failed.remoteId, null);
        assert.ok(failed.instagramReconcileAt);
        const checked = await call("reconcile_instagram_publish", {
          id: post.id, accountId: account.id, revision: failed.revision,
        });
        assert.equal(checked.instagramContainerStatus, "FINISHED");
        assert.deepEqual(await call("list_rules"), []);
      }
      assert.equal(countPublishes(), 1);
    } finally {
      await stop();
      rmSync(release, { force: true });
      await storage.close();
      await start();
    }
  });
}

test("MCP recovers definitively unpublished private assets and safely discards unattached uploads", async () => {
  let deleteAllowed = false;
  let beforeVerification;
  const storage = await privateR2({
    canDelete: () => deleteAllowed,
    beforeVerification: async () => beforeVerification?.(),
  });
  const sql = postgres(target.href);
  await stop();
  try {
    await start(storage.env);
    const ig = await connect("instagram");
    const other = await connect("instagram", { token: secret() + "-202", externalId: "202" });
    const { seal, open } = await tsImport("../../lib/security.ts", import.meta.url);
    const upload = async () => {
      const body = Buffer.from("ffd8ffe0000000000000000000000000", "hex");
      const ticket = await call("prepare_media_upload", { accountId: ig.id, contentType: "image/jpeg", sizeBytes: body.length });
      const path = new URL(ticket.uploadUrl).pathname;
      assert.equal((await fetch(ticket.uploadUrl, { method: "PUT", headers: ticket.uploadHeaders, body })).status, 200);
      // Backdate the fixture capability so the expiry and grace period can run in one test.
      const identity = "postdock-r2-upload";
      const previousKey = process.env.ACCOUNT_KEY;
      process.env.ACCOUNT_KEY = environment.ACCOUNT_KEY;
      try {
        const value = JSON.parse(open(ticket.uploadToken, identity));
        const expired = seal(JSON.stringify({ ...value, expiresAt: new Date(Date.now() - 120_000).toISOString() }), identity);
        return { path, expired, fresh: ticket.uploadToken };
      } finally {
        if (previousKey === undefined) delete process.env.ACCOUNT_KEY;
        else process.env.ACCOUNT_KEY = previousKey;
      }
    };
    const [first, last, orphan] = await Promise.all([upload(), upload(), upload()]);
    const input = {
      channel: "instagram", accountId: ig.id, action: "schedule",
      scheduledAt: "2035-10-04T12:00:00+05:30", requestId: randomUUID(),
      kind: "carousel", body: "Recover this carousel", isAiGenerated: true,
      mediaUploadTokens: [last.expired, first.expired],
    };
    const original = await call("save_post", input);
    const recover = { id: original.id, revision: original.revision, accountId: ig.id, requestId: randomUUID() };
    const discard = { accountId: ig.id, mediaUploadToken: orphan.expired };
    await assert.rejects(call("recover_post_media", recover), /definitively unpublished/);
    await assert.rejects(call("discard_media_upload", { ...discard, mediaUploadToken: first.expired }), /still attached/);
    await assert.rejects(call("discard_media_upload", { ...discard, mediaUploadToken: orphan.fresh }), /expires/);
    await assert.rejects(call("discard_media_upload", { ...discard, accountId: other.id }), /selected account/);
    const cancelled = await call("cancel_post", { id: original.id, revision: original.revision });
    assert.equal(cancelled.r2MediaRecoverable, true);
    await sql`update posts set status = 'failed', r2_media_recoverable = false, instagram_container_status = 'FINISHED',
      instagram_publish_started_at = now() where id = ${original.id}`;
    await assert.rejects(call("recover_post_media", recover), /definitively unpublished/);
    await assert.rejects(call("discard_media_upload", { ...discard, mediaUploadToken: first.expired }), /still attached/);
    await sql`update posts set instagram_container_status = 'EXPIRED', remote_id = '701' where id = ${original.id}`;
    await assert.rejects(call("recover_post_media", recover), /definitively unpublished/);
    await sql`update posts set remote_id = null where id = ${original.id}`;
    await assert.rejects(call("recover_post_media", { ...recover, accountId: other.id }), /definitively unpublished/);
    const [draft, retried] = await Promise.all([
      call("recover_post_media", recover), call("recover_post_media", recover),
    ]);
    assert.equal(retried.id, draft.id);
    assert.notEqual(draft.id, original.id);
    assert.equal(draft.status, "draft");
    assert.equal(draft.body, original.body);
    assert.equal(draft.isAiGenerated, true);
    assert.deepEqual(draft.r2Media, original.r2Media);
    assert.equal((await status(original.id, "failed")).r2Media, null);
    await assert.rejects(call("recover_post_media", { ...recover, requestId: randomUUID() }), /definitively unpublished/);
    const rescheduled = await call("save_post", { id: draft.id, revision: draft.revision, accountId: ig.id,
      action: "schedule", scheduledAt: input.scheduledAt });
    assert.deepEqual(rescheduled.r2Media, draft.r2Media);
    assert.equal(deliveries().length, 0);

    const cover = await upload();
    const reel = {
      channel: "instagram", accountId: ig.id, action: "schedule", scheduledAt: input.scheduledAt,
      requestId: randomUUID(), kind: "video", body: "Recover this Reel",
      mediaUrl: "https://example.test/reel.mp4", coverUploadToken: cover.expired,
    };
    const [created, retry] = await Promise.all([call("save_post", reel), call("save_post", reel)]);
    assert.equal(created.id, retry.id);
    assert.equal(created.r2Media[0].role, "cover");
    const cancelledReel = await call("cancel_post", { id: created.id, revision: created.revision });
    const recovered = await call("recover_post_media", {
      id: created.id, revision: cancelledReel.revision, accountId: ig.id, requestId: randomUUID(),
    });
    assert.equal(recovered.mediaUrl, reel.mediaUrl);
    assert.deepEqual(recovered.r2Media, created.r2Media);
    const cleared = await call("save_post", { id: recovered.id, revision: recovered.revision, coverUrl: null });
    assert.equal(cleared.mediaUrl, reel.mediaUrl);
    assert.equal(cleared.r2Media, null);
    assert.equal(cleared.r2UploadExpiresAt, null);

    const verifying = Promise.withResolvers();
    const resumeVerification = Promise.withResolvers();
    beforeVerification = () => {
      verifying.resolve(true);
      return resumeVerification.promise;
    };
    const attaching = assert.rejects(call("save_post", { ...input, kind: "image", requestId: randomUUID(),
      mediaUploadTokens: undefined, mediaUploadToken: orphan.expired }), /upload was discarded/);
    try {
      await Promise.race([verifying.promise, attaching]);
      await assert.rejects(call("discard_media_upload", discard), /retry with the same upload token/);
      assert.ok(storage.objects.has(orphan.path));
    } finally {
      resumeVerification.resolve();
    }
    await attaching;
    deleteAllowed = true;
    assert.deepEqual(await call("discard_media_upload", discard), { status: "deleted" });
    assert.deepEqual(await call("discard_media_upload", discard), { status: "deleted" });
    assert.equal(storage.requests.filter(({ method }) => method === "DELETE").length, 2);
    assert.ok(!storage.objects.has(orphan.path));
    assert.ok(storage.objects.has(first.path) && storage.objects.has(last.path));
  } finally {
    await stop();
    await storage.close();
    await sql.end();
    await start();
  }
});

test("MCP publishes private R2 JPEG photos and mixed carousels in the selected order", async (t) => {
  const storage = await privateR2();
  const sql = postgres(target.href);
  await stop();
  try {
    await start(storage.env);
    const ig = await connect("instagram");
    const upload = async (contentType, body) => {
      const ticket = await call("prepare_media_upload", { accountId: ig.id, contentType, sizeBytes: body.length });
      const target = new URL(ticket.uploadUrl);
      assert.equal(target.origin, storage.env.AWS_ENDPOINT_URL_S3);
      assert.match(target.pathname, r2MediaPath);
      assert.equal((await fetch(target, { method: "PUT", headers: ticket.uploadHeaders, body })).status, 200);
      return { ...ticket, id: target.pathname.split("/").at(-1), path: target.pathname, url: target.origin + target.pathname };
    };
    const jpeg = (marker) => {
      const body = Buffer.alloc(16);
      body.set([0xff, 0xd8, 0xff, 0xe0]);
      body[15] = marker;
      return upload("image/jpeg", body);
    };
    const [photo, first, second] = await Promise.all([jpeg(3), jpeg(1), jpeg(2)]);
    const video = await upload("video/mp4", Buffer.from("000000186674797069736f6d0000000069736f6d6d703431", "hex"));
    const input = {
      channel: "instagram", accountId: ig.id, action: "schedule", scheduledAt: "2035-10-04T12:00:00+05:30",
    };
    const photoInput = {
      ...input, kind: "image", body: "Private photo", requestId: randomUUID(), mediaUploadToken: photo.uploadToken,
    };
    const carouselInput = {
      ...input, kind: "carousel", body: "Private carousel", requestId: randomUUID(),
      mediaUploadTokens: [second.uploadToken, video.uploadToken, first.uploadToken],
    };
    await assert.rejects(call("save_post", { ...carouselInput, mediaUploadTokens: [first.uploadToken] }), /at least|2|two/i);
    await assert.rejects(call("save_post", { ...carouselInput, mediaUploadTokens: [first.uploadToken, first.uploadToken] }),
      /separate copy/i);
    const missing = await call("prepare_media_upload", { accountId: ig.id, contentType: "image/jpeg", sizeBytes: 16 });
    await assert.rejects(call("save_post", { ...carouselInput, mediaUploadTokens: [first.uploadToken, missing.uploadToken] }),
      /Slide 2.*Upload not found/i);
    await assert.rejects(call("save_post", { ...carouselInput, mediaUrls: [photo.url, first.url] }), /media|upload/i);
    const savedPhoto = await call("save_post", photoInput);
    const [savedCarousel, retry] = await Promise.all([call("save_post", carouselInput), call("save_post", carouselInput)]);
    assert.equal(retry.id, savedCarousel.id);
    assert.deepEqual(savedPhoto.r2Media.map(({ id, kind }) => ({ id, kind })), [{ id: photo.id, kind: "image" }]);
    assert.deepEqual(savedCarousel.r2Media.map(({ id, kind }) => ({ id, kind })), [
      { id: second.id, kind: "image" }, { id: video.id, kind: "video" }, { id: first.id, kind: "image" },
    ]);
    assert.ok(savedCarousel.r2Media.every(({ locationId }) => locationId === savedPhoto.r2Media[0].locationId));
    await assert.rejects(call("save_post", { ...photoInput, requestId: randomUUID(), mediaUploadToken: first.uploadToken }),
      /already attached/i);
    assert.ok(!storage.requests.some(({ method }) => method === "DELETE"));

    const page = await open(t);
    await login(page);
    await row(page, carouselInput.body).getByText("3 slides").waitFor();
    await click(row(page, carouselInput.body), "Post actions");
    await page.getByRole("menuitem", { name: "Edit post" }).click();
    const dialog = page.getByRole("dialog");
    await field(dialog, "body").fill("Private carousel revised");
    await click(dialog, "Save draft");
    const draftCarousel = await status(savedCarousel.id, "draft");
    assert.deepEqual(draftCarousel.r2Media, savedCarousel.r2Media);
    await call("save_post", {
      id: draftCarousel.id, revision: draftCarousel.revision, action: "schedule",
      body: carouselInput.body, scheduledAt: carouselInput.scheduledAt,
    });

    await stop();
    await sql`update posts set scheduled_at = now() - interval '1 second' where id in (${savedPhoto.id}, ${savedCarousel.id})`;
    await start(storage.env);
    const publishedPhoto = await status(savedPhoto.id, "published");
    const publishedCarousel = await status(savedCarousel.id, "published");
    assert.ok(publishedPhoto.remoteId && publishedCarousel.remoteId);
    assert.ok(Date.parse(publishedPhoto.r2CleanupAt) >= Date.parse(photo.expiresAt));
    assert.ok(Date.parse(publishedCarousel.r2CleanupAt) >= Math.max(...[first, second, video].map(({ expiresAt }) => Date.parse(expiresAt))));
    const sent = deliveries();
    assert.equal(sent.find(({ caption }) => caption === photoInput.body)?.image_url, photo.url);
    const parent = sent.findIndex(({ caption }) => caption === carouselInput.body);
    const ready = sent.findIndex(({ fixtureVideoReady }) => fixtureVideoReady);
    assert.equal(sent[parent]?.children, "802,800,801");
    assert.ok(ready >= 0 && ready < parent);
    const slides = sent.filter(({ is_carousel_item }) => is_carousel_item === "true");
    assert.deepEqual(slides.map(({ image_url, video_url }) => image_url ?? video_url), [second.url, video.url, first.url]);
    assert.equal(slides[1].media_type, "VIDEO");
    const downloads = storage.requests.filter(({ method, range }) => method === "GET" && !range);
    assert.ok(downloads.every(({ signed }) => signed));
    assert.deepEqual(downloads.map(({ path }) => path).sort(), [photo.path, first.path, second.path, video.path].sort());
    assert.ok(!storage.requests.some(({ method }) => method === "DELETE"));

    await stop();
    await sql`update posts set r2_upload_expires_at = now() - interval '1 second', r2_cleanup_at = now() - interval '1 second'
      where id in (${savedPhoto.id}, ${savedCarousel.id})`;
    await start(storage.env);
    await eventually(async () => (await status(savedPhoto.id, "published")).r2CleanupAt === null &&
      (await status(savedCarousel.id, "published")).r2CleanupAt === null);
    assert.deepEqual(storage.requests.filter(({ method }) => method === "DELETE").map(({ path }) => path).sort(),
      [photo.path, first.path, second.path, video.path].sort());
    assert.deepEqual([...storage.objects.keys()], []);
  } finally {
    await stop();
    await storage.close();
    await sql.end();
    await start();
  }
});

test("readiness times out safely when the queue is unavailable, liveness stays cheap", async () => {
  const sql = postgres(target.href);
  const ready = () => fetch(base + "/api/ready", { signal: AbortSignal.timeout(5000) });
  let leaked = false;
  const inspect = (chunk) => {
    if ([target.href, environment.MCP_TOKEN, environment.ACCOUNT_KEY].some((v) => chunk.includes(v)))
      leaked = true;
  };
  server.stdout.on("data", inspect);
  server.stderr.on("data", inspect);
  try {
    assert.equal((await ready()).status, 204);
    await sql.begin(async (tx) => {
      await tx`lock table posts in access exclusive mode`;
      const response = await ready();
      assert.equal(response.status, 503);
      assert.equal(await response.text(), "");
      assert.equal((await fetch(base + "/api/live")).status, 204);
    });
    assert.equal((await ready()).status, 204);
    assert.equal(leaked, false);
  } finally {
    server.stdout.off("data", inspect);
    server.stderr.off("data", inspect);
    await sql.end();
  }
});

test("SIGINT finishes an in-flight webhook before exit", async () => {
  const { request } = await import("node:http");
  const body = '{"object":"instagram","entry":[]}';
  const signature = createHmac("sha256", environment.INSTAGRAM_APP_SECRET).update(body).digest("hex");
  const req = request(hookURL, {
    method: "POST",
    headers: {
      Expect: "100-continue",
      Connection: "close",
      "x-hub-signature-256": "sha256=" + signature,
    },
  });
  try {
    req.flushHeaders();
    await once(req, "continue");
    const exit = once(server, "exit");
    server.kill("SIGINT");
    const [[response]] = await Promise.all([
      once(req, "response"),
      eventually(() => fetch(base + "/api/live").then(() => false, () => true))
        .then(() => req.end(body)),
    ]);
    response.resume();
    assert.equal(response.statusCode, 200);
    assert.equal((await exit)[0], 0);
  } finally {
    req.destroy();
    await stop();
    await start();
  }
});

test("SIGTERM stops claims and drains the active provider call before exit", async () => {
  const account = await telegram("-608");
  const input = { channel: "telegram", kind: "text", accountId: account.id };
  const post = await call("save_post", {
    ...input,
    body: "Drain",
    action: "publish",
    requestId: randomUUID(),
  });
  await eventually(() => deliveries().some((d) => d.text === "Drain"));
  const due = Date.now() + 1500;
  const queued = await call("save_post", {
    ...input,
    body: "After drain",
    action: "schedule",
    requestId: randomUUID(),
    scheduledAt: new Date(due).toISOString(),
  });
  const release = environment.RECEIPTS + ".release";
  try {
    const exit = once(server, "exit");
    server.kill("SIGTERM");
    await eventually(async () => (await fetch(base + "/api/ready")).status === 503);
    await wait(due - Date.now() + 250);
    assert.equal(deliveries().length, 1);
    writeFileSync(release, "");
    assert.equal((await exit)[0], 0);
  } finally {
    await stop();
    rmSync(release, { force: true });
    await start();
  }
  assert.equal((await status(post.id, "published")).remoteId, "55");
  await status(queued.id, "published");
  assert.deepEqual(deliveries().map((d) => d.text), ["Drain", "After drain"]);
});

test("SIGKILL during a send leaves a claim for recovery without another send", async () => {
  const account = await telegram("-609");
  const post = await call("save_post", {
    channel: "telegram",
    kind: "text",
    accountId: account.id,
    body: "Interrupted send",
    action: "publish",
    requestId: randomUUID(),
  });
  await eventually(() => deliveries().some((d) => d.text === "Interrupted send"));
  await stop();
  const sql = postgres(target.href);
  try {
    const claim = await sql`update posts set updated_at = now() - interval '16 minutes'
      where id = ${post.id} and status = 'sending' returning id`;
    assert.equal(claim.length, 1);
  } finally {
    await sql.end();
    await start();
  }
  assert.match((await status(post.id, "failed")).error, /interrupted/i);
  assert.equal(deliveries().length, 1);
});

test("the composer rejects a skipped local hour before scheduling", async (t) => {
  await telegram("-324");
  const page = await open(t, "America/New_York");
  await login(page);
  await click(page, "New post");
  await field(page, "body").fill("Spring forward");
  await field(page, "time").fill("2035-03-11T02:30");
  await click(page, "Schedule post");
  await page.getByRole("alert").filter({ hasText: "This local time does not exist" }).waitFor();
  assert.deepEqual(await call("list_posts"), []);
  await field(page, "time").fill("2035-03-11T03:45");
  await click(page, "Schedule post");
  await row(page, "Spring forward").waitFor();
  assert.equal((await call("list_posts"))[0].scheduledAt, "2035-03-11T07:45:00.000Z");
});

test("caption edits preserve the exact instant in the second occurrence of a local hour", async (t) => {
  const account = await telegram("-322");
  const scheduledAt = "2035-11-04T06:30:59.987Z";
  const post = await call("save_post", {
    channel: "telegram",
    kind: "text",
    accountId: account.id,
    body: "Second 1:30",
    action: "schedule",
    requestId: randomUUID(),
    scheduledAt,
  });
  const page = await open(t, "America/New_York");
  await login(page);
  await chooseAction(page, "Edit post");
  assert.equal(await field(page, "time").inputValue(), "2035-11-04T01:30");
  await field(page, "body").fill("Caption only");
  await click(page, "Schedule post");
  await row(page, "Caption only").waitFor();
  assert.equal((await status(post.id, "scheduled")).scheduledAt, scheduledAt);
});
test("new deliveries require UUIDs and identical retries return one delivery", async () => {
  const account = await telegram("-322");
  const other = await telegram("-323");
  const input = {
    channel: "telegram",
    accountId: account.id,
    kind: "text",
    body: "Once",
    action: "publish",
  };
  const schedule = {
    ...input,
    action: "schedule",
    scheduledAt: "2035-10-04T12:00:00+05:30",
  };
  for (const args of [input, schedule])
    await assert.rejects(call("save_post", args), /requestId/);
  assert.deepEqual(await call("list_posts"), []);

  const requestId = randomUUID();
  const [a, b] = await Promise.all(
    [requestId.toUpperCase(), requestId].map((id) => call("save_post", { ...input, requestId: id })),
  );
  assert.equal(a.id, b.id);
  assert.equal(a.requestId, requestId);
  await status(a.id, "published");
  assert.equal((await call("save_post", { ...input, requestId })).id, a.id);
  await assert.rejects(call("save_post", { ...input, requestId, accountId: other.id }), /request ID/);
  await assert.rejects(call("save_post", { ...schedule, requestId }), /request ID/);
  const future = await call("save_post", { ...schedule, requestId: randomUUID() });
  await assert.rejects(call("save_post", { ...input, requestId: future.requestId }), /request ID/);
  await assert.rejects(
    call("save_post", { ...schedule, requestId: future.requestId, scheduledAt: "2035-10-05T06:30:00Z" }),
    /request ID/,
  );
  assert.equal((await call("list_posts")).length, 2);
  const draft = await call("save_post", { ...input, action: "draft" });
  const edit = { ...input, id: draft.id, revision: draft.revision };
  await assert.rejects(call("save_post", { ...edit, requestId }), /requestId/);
  assert.deepEqual(await call("list_posts", { status: "draft" }), [draft]);
  assert.equal(deliveries().length, 1);
});

test("server restart publishes an overdue post once; cancelled jobs and retries stay quiet", async () => {
  const account = await telegram("-321");
  const deadline = new Date(Date.now() + 2000);
  const input = {
    channel: "telegram",
    accountId: account.id,
    kind: "text",
    body: "After restart",
    action: "schedule",
    scheduledAt: deadline.toISOString(),
    requestId: randomUUID(),
  };
  const [a, b] = await Promise.all([call("save_post", input), call("save_post", input)]);
  assert.equal(a.id, b.id);
  const cancelled = await call("save_post", {
    ...input,
    body: "Cancelled",
    requestId: randomUUID(),
  });
  await call("cancel_post", { id: cancelled.id, revision: cancelled.revision });
  await stop();
  assert.ok(Date.now() < +deadline);
  await wait(+deadline - Date.now() + 100);
  await assert.rejects(start({ ACCOUNT_KEY: "" }), /Test server exited/);
  const sql = postgres(target.href);
  try {
    const [due] = await sql`select status from posts where id = ${a.id}`;
    assert.equal(due.status, "scheduled");
    assert.deepEqual(deliveries(), []);
  } finally {
    await sql.end();
    await start();
  }
  assert.equal((await status(a.id, "published")).remoteId, "55");
  assert.equal((await call("save_post", input)).id, a.id);
  await stop();
  await start();
  assert.equal((await status(cancelled.id, "cancelled")).remoteId, null);
  assert.deepEqual(
    deliveries().filter((m) => m.chat_id === "-321"),
    [{ method: "sendMessage", chat_id: "-321", text: "After restart" }],
  );
});

test("all publishing formats reach the selected provider with matching media and receipts", async () => {
  const accounts = [
    await connect("instagram"),
    await connect("linkedin"),
    await connect("threads"),
    await telegram("-99"),
  ];
  const image = "https://example.test/photo.jpg",
    video = "https://example.test/clip.mp4";
  const cases = [
    [
      "instagram",
      "image",
      image,
      "701",
      { path: "/v25.0/101/media", caption: "instagram image", image_url: image },
    ],
    [
      "instagram",
      "video",
      video,
      "701",
      {
        path: "/v25.0/101/media",
        caption: "instagram video",
        media_type: "REELS",
        video_url: video,
      },
    ],
    [
      "linkedin",
      "text",
      undefined,
      "urn:li:share:123",
      { author: "urn:li:person:member", text: "linkedin text" },
    ],
    [
      "threads",
      "text",
      undefined,
      "701",
      { path: "/v1.0/91/threads", text: "threads text", media_type: "TEXT" },
    ],
    [
      "threads",
      "image",
      image,
      "701",
      { path: "/v1.0/91/threads", text: "threads image", media_type: "IMAGE", image_url: image },
    ],
    [
      "threads",
      "video",
      video,
      "701",
      { path: "/v1.0/91/threads", text: "threads video", media_type: "VIDEO", video_url: video },
    ],
    [
      "telegram",
      "text",
      undefined,
      "55",
      { method: "sendMessage", chat_id: "-99", text: "telegram text" },
    ],
    [
      "telegram",
      "image",
      image,
      "55",
      { method: "sendPhoto", chat_id: "-99", caption: "telegram image", photo: image },
    ],
    [
      "telegram",
      "video",
      video,
      "55",
      { method: "sendVideo", chat_id: "-99", caption: "telegram video", video },
    ],
  ];
  await Promise.all(
    cases.map(async ([channel, kind, mediaUrl, receipt, payload]) => {
      const accountId = accounts.find((a) => a.channel === channel).id;
      const post = await call("save_post", {
        accountId,
        channel,
        kind,
        mediaUrl,
        requestId: randomUUID(),
        action: "publish",
        body: channel + " " + kind,
      });
      const delivered = await status(post.id, "published");
      assert.equal(delivered.remoteId, receipt);
      assert.equal(delivered.accountId, accountId);
      assert.deepEqual(
        deliveries().filter((m) => (m.text ?? m.caption) === post.body),
        [payload],
      );
    }),
  );
  assert.equal((await call("list_posts", { status: "published", offset: 8 })).length, 1);
});

test("publish now distinguishes a receipt from a rejected or uncertain send", async (t) => {
  const page = await open(t);
  const account = await telegram("-42");
  await login(page);
  for (const [body, state, expected] of [
    ["Sent", "published", "ID 55"],
    ["Provider failure", "failed", "HTTP 403"],
    ["No receipt", "failed", "Missing receipt"],
    ["Uncertain", "failed", "Delivery uncertain"],
  ]) {
    await click(page, "New post");
    await field(page, "body").fill(body);
    await click(page, "Publish now");
    await click(page.getByRole("dialog").locator("footer"), "Publish now");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    const saved = await eventually(async () =>
      (await call("list_posts", { status: state, accountId: account.id })).find(
        (p) => p.body === body,
      ),
    );
    assert.equal(saved.remoteId, state === "published" ? "55" : null);
    await page.reload();
    await tab(page, state === "published" ? "Published" : "Failed");
    if (state === "published") {
      // List rows keep the receipt in the quick view a click opens, not inline.
      await row(page, body).locator("button").first().click();
      await page.getByText(expected, { exact: true }).waitFor();
    } else await row(page, body).filter({ hasText: expected }).waitFor();
    await assert.rejects(call("cancel_post", { id: saved.id, revision: saved.revision }), /Post changed/);
    assert.equal(deliveries().filter((d) => d.chat_id === "-42" && d.text === body).length, 1);
  }
  await row(page, "No receipt").getByText("Unconfirmed", { exact: true }).waitFor();
  page.once("dialog", (dialog) => dialog.dismiss());
  await click(row(page, "No receipt"), "Copy to draft");
  assert.deepEqual(await call("list_posts", { status: "draft" }), []);
  await click(row(page, "Provider failure"), "Copy to draft");
  await row(page, "Provider failure").getByText("draft", { exact: true }).waitFor();
  assert.equal((await call("list_posts", { status: "draft" }))[0].accountId, account.id);
  assert.equal(deliveries().filter((d) => d.chat_id === "-42").length, 4);
});

const instagramPair = async () => [
  await connect("instagram"),
  await connect("instagram", { token: secret() + "-202", externalId: "202" }),
];
async function checkPending(page, url, action, status) {
  const gate = Promise.withResolvers();
  await page.route(url, async (route) => {
    await gate.promise;
    await route.fallback();
  }, { times: 1 });
  try {
    await action.click();
    await page.getByRole("status", { name: status }).waitFor();
    assert.ok(await action.isDisabled());
  } finally {
    gate.resolve();
  }
}

test("empty Automations and Analytics offer Instagram sign-in and reconnection", async (t) => {
  const page = await open(t);
  await login(page);
  for (const label of ["Connect Instagram", "Reconnect Instagram"]) {
    for (const path of ["/automations", "/analytics"]) {
      await page.goto(base + path);
      const signIn = button(page.locator("main"), label);
      await signIn.waitFor();
      if (path === "/analytics" && label === "Reconnect Instagram")
        await page.getByText(/Matched comments will appear/).waitFor();
      assert.equal((await authorize(page, "Instagram", signIn)).hostname, "www.instagram.com");
    }
    if (label === "Connect Instagram") {
      const account = await connect("instagram");
      await page.goto(base + "/automations");
      await button(page, "Create rule").waitFor();
      await call("disconnect_account", { id: account.id });
    }
  }
});

test("Analytics shows each pending action and distinguishes unavailable data from zero", async (t) => {
  await connect("instagram");
  const page = await open(t);
  await login(page);
  await page.setViewportSize({ width: 375, height: 800 });
  const url = base + "/analytics";
  await page.goto(url);
  await page.getByText(/Matched comments will appear/).waitFor();
  await checkPending(page, url, button(page, "Refresh"), "Loading reply activity");
  await button(page, "Refresh").and(page.locator(":enabled")).waitFor();
  await page.getByText(/Matched comments will appear/).waitFor();
  await checkPending(page, url, button(page, "Browse recent posts"), "Loading recent posts");
  await pick(page, "Recent media", /10177$/);
  const mediaId = page.getByLabel("Post or Reel media ID");
  await checkPending(page, url, button(page, "Load insights"), "Loading insights");
  await page.getByText(/Check the media ID/).waitFor();
  assert.equal(await mediaId.inputValue(), "10177");
  assert.deepEqual(await page.locator("dd").allTextContents(), ["—", "—", "—", "—", "—", "56"]);
  await mediaId.fill("701");
  await click(page, "Load insights");
  await page.getByText(/Follower change since/).waitFor();
  assert.deepEqual(await page.locator("dd").allTextContents(), ["12", "8", "0", "1", "2", "56"]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("Automations combines account, status and trigger filters with search on mobile", async (t) => {
  const [a, b] = await instagramPair();
  for (const [accountId, mediaId, keyword, enabled] of [
    [a.id, "1011", "link", true],
    [a.id, "1012", "*", true],
    [a.id, "1013", "*", false],
    [b.id, "2021", "*", true],
  ]) {
    await call("save_rule", { requestId: randomUUID(), accountId, mediaId, keyword, enabled, dm: "Details" });
  }
  const page = await open(t);
  await login(page);
  await navigate(page, "Automations");
  await page.setViewportSize({ width: 375, height: 800 });
  await pick(page, "Filter by account", a.name + " · " + a.externalId);
  await page.getByText("3 of 4", { exact: true }).waitFor();
  await pick(page, "Filter by status", "Active");
  await page.getByText("2 of 4", { exact: true }).waitFor();
  await page.getByRole("combobox", { name: "Filter by trigger" }).press("Enter");
  await page.getByRole("option", { name: "Any comment" }).press("Enter");
  await page.getByText("1 of 4", { exact: true }).waitFor();
  await row(page, "1012").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const search = page.getByLabel("Search rules");
  await search.fill("2021");
  await page.getByText("No matching rules.").waitFor();
  await click(page, "Clear filters");
  await page.getByText("4 of 4", { exact: true }).waitFor();
  assert.equal(await search.inputValue(), "");
  assert.equal(await page.locator("main tbody tr").count(), 4);
});

test("Instagram rule lifecycle keeps a manual media ID distinct from all posts when browsing", async (t) => {
  const [one, two] = await instagramPair();
  const page = await open(t);
  await login(page);
  await navigate(page, "Automations");
  await click(page, "New rule");
  const enabled = field(page, "enabled");
  assert.equal(await enabled.isChecked(), false);
  await pick(page, "Account", one.name + " · " + one.externalId);
  await field(page, "keyword").fill("link");
  await click(page, "Save rule");
  await page.getByText("Write a public reply or a private message.").waitFor();
  await field(page, "reply").fill("Sent");
  await field(page, "dm").fill("Private details");
  const cover = "https://cdn.example.test/reel-cover.jpg";
  await page.route(cover, route => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="200"><rect width="120" height="200" fill="red"/></svg>',
  }));
  await Promise.all([
    page.waitForEvent("requestfailed", req => req.url() === "https://cdn.example.test/post-cover.jpg"),
    checkPending(page, base + "/automations", button(page, "Browse recent posts and Reels"), "Loading recent posts"),
  ]);
  const recent = page.getByRole("radiogroup", { name: "Recent Instagram media" });
  const reel = page.getByRole("radio", { name: /10177$/ });
  const photo = page.getByRole("radio", { name: /10179$/ });
  const image = recent.locator("label").filter({ has: reel }).locator("img");
  assert.equal(await image.getAttribute("src"), cover);
  await eventually(() => image.evaluate(img => img.naturalWidth > 0));
  await recent.locator("label").filter({ has: photo }).locator("svg").waitFor();
  await image.click();
  assert.equal(await field(page, "mediaId").inputValue(), "10177");
  await reel.press("ArrowRight");
  await eventually(() => photo.isChecked());
  assert.equal(await field(page, "mediaId").inputValue(), "10179");
  await photo.press("Tab");
  assert.equal(await recent.evaluate(group => group.contains(document.activeElement)), false);
  await pick(page, "Account", two.name + " · " + two.externalId);
  assert.equal(await field(page, "mediaId").inputValue(), "");
  await click(page, "Browse recent posts and Reels");
  await recent.getByRole("radio", { name: /20277$/ }).click();
  await click(page, "Save rule");
  await row(page, "20277").waitFor();
  const search = page.getByLabel("Search rules");
  await search.fill("no-match");
  assert.equal(await row(page, "20277").count(), 0);
  await click(page, "Clear search");
  await row(page, "20277").waitFor();
  assert.equal(await search.inputValue(), "");
  const [rule] = await call("list_rules");
  assert.equal(rule.accountId, two.id);
  assert.equal(rule.enabled, false);
  assert.equal(rule.mediaId, "20277");
  await chooseAction(page, "Edit rule");
  const edit = {
    id: rule.id,
    revision: rule.revision,
    accountId: two.id,
    keyword: "link",
    reply: "Changed",
    enabled: true,
  };
  await assert.rejects(call("save_rule", { ...edit, media_id: "8899" }), /media_id/);
  await assert.rejects(call("save_rule", { ...edit, mediaId: " " }), /mediaId/);
  await field(page, "mediaId").fill("   ");
  await enabled.click();
  await click(page, "Save rule");
  await page.getByText(/Enter a numeric media ID/).waitFor();
  assert.deepEqual(await call("list_rules"), [rule]);
  await field(page, "mediaId").fill(" 8899 ");
  await page.getByText("Only media 8899", { exact: true }).waitFor();
  await enabled.click();
  await click(page, "Save rule");
  await row(page, "8899").waitFor();
  assert.equal((await call("list_rules"))[0].enabled, true);
  await chooseAction(page, "Edit rule");
  await click(page, "Browse recent posts and Reels");
  const manual = recent.getByRole("radio", { name: "Manual media ID · 8899", exact: true });
  assert.ok(await manual.isChecked());
  await manual.click();
  assert.ok(await enabled.isChecked());
  await recent.getByRole("radio", { name: "All posts and Reels", exact: true }).click();
  assert.equal(await field(page, "mediaId").inputValue(), "");
  assert.equal(await enabled.isChecked(), false);
  await click(page, "Save rule");
  await row(page, "All posts and Reels").waitFor();
  const [all] = await call("list_rules");
  assert.equal(all.mediaId, null);
  assert.equal(all.enabled, false);
  await chooseAction(page, "Edit rule");
  await page.getByText(/Enabling this rule covers all posts and Reels/).waitFor();
  await enabled.click();
  await click(page, "Save rule");
  await row(page, "All posts and Reels").getByText("Active", { exact: true }).waitFor();
  assert.equal((await call("list_rules"))[0].enabled, true);
  await chooseAction(page, "Delete rule");
  await click(page.getByRole("alertdialog"), "Delete rule");
  await page.getByText("No reply rules yet").waitFor();
  assert.deepEqual(await call("list_rules"), []);
});

const hookURL = base + "/api/instagram";
function webhook(body, signed = body) {
  const signature = createHmac("sha256", environment.INSTAGRAM_APP_SECRET)
    .update(signed)
    .digest("hex");
  return fetch(hookURL, {
    method: "POST",
    body,
    headers: { "x-hub-signature-256": "sha256=" + signature },
  });
}
test("Instagram verifies the raw signature before parsing webhook events", async () => {
  const challenge = hookURL + "?hub.mode=subscribe&hub.challenge=42&hub.verify_token=";
  assert.equal((await fetch(challenge + "wrong")).status, 403);
  assert.equal(await (await fetch(challenge + environment.INSTAGRAM_VERIFY_TOKEN)).text(), "42");
  assert.equal((await webhook("{", "{}")).status, 403);
  assert.equal((await webhook("{")).status, 400);
  assert.equal((await webhook("{}")).status, 400);
  assert.equal(
    (await webhook('{"object":"instagram","entry":[]} ', '{"object":"instagram","entry":[]}'))
      .status,
    403,
  );
});

function event(profile, ...comments) {
  return JSON.stringify({
    object: "instagram",
    entry: [
      {
        id: profile.externalId,
        changes: comments.map((c) => ({
          field: "comments",
          value: { text: "Send the LINK", from: { id: "44" }, media: { id: "10177" }, ...c },
        })),
      },
    ],
  });
}
test("MCP requires an explicit profile-wide target on enabled creates and replacements", async () => {
  const { id: accountId } = await connect("instagram");
  const input = { accountId, keyword: "*", reply: "Sent", enabled: true };
  await assert.rejects(call("save_rule", input), /profileWide/);
  const reel = await call("save_rule", { ...input, requestId: randomUUID(), mediaId: "10177" });
  const edit = { ...input, id: reel.id, revision: reel.revision };
  await assert.rejects(call("save_rule", edit), /profileWide/);
  await assert.rejects(
    call("save_rule", { ...edit, mediaId: reel.mediaId, profileWide: true }),
    /profileWide/,
  );
  assert.deepEqual(await call("list_rules"), [reel]);
  const all = await call("save_rule", { ...edit, profileWide: true });
  assert.equal(all.mediaId, null);
  assert.equal(all.enabled, true);
  assert.equal(all.revision, reel.revision + 1);
});

test("the composer keeps pending replies on edits and cancelling prevents activation", async (t) => {
  const profile = await connect("instagram");
  const page = await open(t);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page);
  await click(page, "New post");
  await click(page, "Carousel");
  await field(page, "body").fill("My carousel");
  await field(page, "mediaUrls").fill("https://example.test/slide-1.jpg\nhttps://example.test/slide-2.jpg");
  await page.getByRole("switch", { name: "Enable replies when this post publishes" }).click();
  await field(page, "keyword").fill("Link\nJobs");
  await page.getByRole("textbox", { name: "Public reply 1" }).fill("Check your DMs", { timeout: 2000 });
  await click(page, "Add reply");
  await page.getByRole("textbox", { name: "Public reply 2" }).fill("Sent the links");
  await field(page, "dm").fill("Private link");
  await click(page, "Schedule post");
  await row(page, "My carousel").waitFor();
  const [post] = await call("list_posts");
  assert.equal(post.accountId, profile.id);
  assert.deepEqual(post.automation, {
    trigger: { type: "keywords", keywords: ["Link", "Jobs"] },
    dm: "Private link",
    publicReplies: ["Check your DMs", "Sent the links"],
    enabled: true,
  });
  await chooseAction(page, "Edit post");
  assert.equal(await field(page, "dm").inputValue(), "Private link");
  assert.equal(await field(page, "keyword").inputValue(), "Link\nJobs");
  assert.equal(await page.getByRole("textbox", { name: "Public reply 2" }).inputValue(), "Sent the links");
  await page.getByRole("switch", { name: "Any comment" }).click();
  await click(page, "Remove reply 1");
  await field(page, "body").fill("Updated carousel");
  await click(page, "Schedule post");
  await row(page, "Updated carousel").waitFor();
  const [edited] = await call("list_posts");
  assert.deepEqual(edited.automation, {
    trigger: { type: "any_comment" },
    dm: "Private link",
    publicReplies: ["Sent the links"],
    enabled: true,
  });
  await call("cancel_post", { id: edited.id, revision: edited.revision });
  assert.deepEqual(await call("list_rules"), []);
  assert.deepEqual(deliveries(), []);
});

test("an overdue carousel publishes once after restart and activates its link rule", async (t) => {
  const [a, b] = await instagramPair();
  const dm = "Here are the jobs\nhttps://example.test/jobs/one\nhttps://example.test/jobs/two";
  const trigger = { type: "keywords", keywords: ["Link", "Jobs"] };
  const publicReplies = ["Check your DMs", "Sent the links"];
  const automation = { trigger, dm, publicReplies, enabled: true };
  const slideIds = [716, 711, 714, 712, 713, 715];
  const mediaUrls = slideIds.map((id) => `https://example.test/slide-${id}.jpg`);
  const input = {
    channel: "instagram", accountId: a.id, kind: "carousel", body: "New jobs", automation,
    action: "schedule", scheduledAt: "2035-05-04T10:00:00+05:30",
    mediaUrls, isAiGenerated: true, requestId: randomUUID(),
  };
  await assert.rejects(call("save_post", { ...input, automation: { ...automation, profileWide: true } }));
  await assert.rejects(call("save_post", { ...input, automation: { keyword: "link", enabled: true } }));
  await assert.rejects(call("save_post", { ...input, action: "draft", scheduledAt: undefined }));
  await assert.rejects(call("save_post", { ...input, mediaUrls: mediaUrls.slice(0, 1) }), /at least two/);
  await assert.rejects(call("save_post", { ...input, channel: "threads", automation: undefined }), /Instagram, Bluesky or X carousels/);
  const [post, retry] = await Promise.all([call("save_post", input), call("save_post", input)]);
  assert.equal(post.id, retry.id);
  assert.deepEqual(post.mediaUrls, mediaUrls);
  assert.equal(post.isAiGenerated, true);
  assert.deepEqual(post.automation, automation);
  assert.deepEqual(await call("list_rules"), []);
  await assert.rejects(call("save_post", { ...input, automation: { ...automation, dm: "Other" } }), /request ID/);
  await assert.rejects(call("save_post", { ...input, mediaUrls: [...mediaUrls].reverse() }), /request ID/);
  await assert.rejects(call("save_post", { ...input, isAiGenerated: false }), /request ID/);
  await assert.rejects(call("save_post", { ...input, automation: { ...automation, trigger: { type: "any_comment" } } }), /request ID/);
  await assert.rejects(call("save_post", { ...input, automation: { ...automation, publicReplies: ["Different reply"] } }), /request ID/);
  const payload = event(a, { id: "888", text: "JOBS please", media: { id: "701", media_product_type: "FEED" } });
  const sql = postgres(target.href);
  try {
    await sql`update posts set status = 'sending' where id = ${post.id}`;
    assert.equal((await webhook(payload)).status, 503);
    await stop();
    await sql`update posts set status = 'scheduled', scheduled_at = now() - interval '1 second' where id = ${post.id}`;
  } finally {
    await sql.end();
  }
  await start();
  const rule = await eventually(async () => (await call("list_rules"))[0]);
  assert.equal(rule.accountId, a.id);
  assert.equal(rule.mediaId, "701");
  assert.deepEqual(rule.trigger, trigger);
  assert.deepEqual(rule.publicReplies, publicReplies);
  assert.equal(rule.enabled, true);
  assert.equal((await call("save_post", input)).status, "published");
  assert.equal((await call("list_rules")).length, 1);
  assert.deepEqual(deliveries().filter((d) => d.path?.includes("/media")), [
    ...mediaUrls.map((image_url) => ({ path: "/v25.0/101/media", image_url, is_carousel_item: "true" })),
    { path: "/v25.0/101/media", caption: input.body, media_type: "CAROUSEL", children: slideIds.join(","), is_ai_generated: "true" },
    { path: "/v25.0/101/media_publish", creation_id: "720" },
  ]);
  await call("save_rule", { ...automation, requestId: randomUUID(), accountId: b.id, mediaId: "701" });
  await Promise.all([webhook(payload), webhook(payload), webhook(event(a, { id: "889" }))]);
  await eventually(async () => (await call("list_posts", { status: "published" })).length === 3);
  const replies = (await call("list_posts")).filter((r) => r.commentId);
  assert.deepEqual(replies.map((r) => r.kind).sort(), ["private", "reply"]);
  assert.ok(replies.every((r) => r.accountId === a.id && r.ruleId === rule.id && r.sourceMediaId === "701"));
  const responses = deliveries().filter((d) => d.account);
  assert.deepEqual(responses.map((response) => response.path.split("/").at(-1)), ["messages", "replies"]);
  assert.deepEqual(responses[0].message, { text: dm });
  assert.ok(publicReplies.includes(responses[1].message));
  const page = await open(t);
  await login(page);
  await navigate(page, "Analytics");
  const table = page.getByRole("table", { name: "Instagram automation activity" });
  await table.getByText("701", { exact: true }).waitFor();
  assert.deepEqual(await table.locator("tbody td").allTextContents().then((cells) => cells.slice(2)),
    ["1", "1", "1", "0", "0"]);
  await page.route(base + "/analytics", (route) => route.abort(), { times: 1 });
  await click(page, "Refresh");
  const refreshError = page.getByText(/Could not load replies/);
  await refreshError.waitFor();
  assert.ok(await table.getByText("701", { exact: true }).isVisible());
  await click(page, "Refresh");
  await refreshError.waitFor({ state: "hidden" });
  await button(page, "Refresh").and(page.locator(":enabled")).waitFor();
  await table.getByText("701", { exact: true }).waitFor();
  await page.getByLabel("Post or Reel media ID").fill("701");
  await click(page, "Load insights");
  await page.locator("dd").first().waitFor();
  await page.getByText(/Follower change since .* · 0/).waitFor();
  const stats = postgres(target.href);
  try {
    await stats`update accounts set initial_followers = 50 where id = ${a.id}`;
  } finally {
    await stats.end();
  }
  await click(page, "Load insights");
  await page.getByText(/Follower change since .* · \+6/).waitFor();
  assert.deepEqual(await page.locator("dd").allTextContents(), ["12", "8", "0", "1", "2", "56"]);

});

test("published post comment DMs require verified ownership and a reviewed rule", async () => {
  const [a, b] = await instagramPair();
  const dm = "Here are the jobs https://example.test/jobs";
  const input = {
    accountId: a.id, postId: "10177", keyword: "Link", dm, enabled: true,
    requestId: randomUUID(),
  };
  const parked = await call("save_post", {
    accountId: a.id, channel: "instagram", kind: "image", body: "Unpublished", action: "draft",
  });
  await assert.rejects(call("set_instagram_comment_dm", { ...input, postId: parked.id }), /published Instagram post/i);
  await assert.rejects(call("set_instagram_comment_dm", { ...input, accountId: b.id }), /verify Instagram media ownership/i);
  await assert.rejects(call("set_instagram_comment_dm", { ...input, postId: "10178" }), /published post or carousel/i);

  const [first, replay] = await Promise.all([
    call("set_instagram_comment_dm", input),
    call("set_instagram_comment_dm", input),
  ]);
  assert.deepEqual(replay, first);
  assert.equal(first.mediaId, input.postId);
  assert.equal(first.dm, dm);
  await assert.rejects(call("set_instagram_comment_dm", {
    ...input, requestId: randomUUID(), dm: "Unreviewed",
  }), /list_rules/);
  await call("set_instagram_comment_dm", {
    ...input, accountId: b.id, postId: "20277", dm: "Other account", requestId: randomUUID(),
  });
  const payload = event(a, { id: "929" });
  assert.equal((await webhook(payload, "{}")).status, 403);
  const replies = await Promise.all([webhook(payload), webhook(payload)]);
  assert.ok(replies.every(({ ok }) => ok));
  const sent = () => deliveries().filter(({ recipient }) => recipient?.comment_id === "929");
  await eventually(() => sent().length);
  assert.deepEqual(sent(), [{
    path: "/v25.0/101/messages",
    account: "101",
    message: { text: dm },
    recipient: { comment_id: "929" },
  }]);

  const update = { ...input, id: first.id, revision: first.revision, requestId: undefined };
  await assert.rejects(call("set_instagram_comment_dm", {
    ...update, accountId: b.id, postId: "20277",
  }), /Rule changed/);
  const paused = await call("set_instagram_comment_dm", { ...update, enabled: false });
  assert.equal(paused.enabled, false);
  assert.equal((await call("set_instagram_comment_dm", input)).enabled, false);
  await assert.rejects(call("set_instagram_comment_dm", update), /Rule changed/);
  await call("save_rule", {
    id: first.id, revision: paused.revision, accountId: b.id, mediaId: "20277", keyword: "Moved",
    dm: "Private content in another target", enabled: false,
  });
  await assert.rejects(call("set_instagram_comment_dm", input), /Rule changed/);

  const post = await call("save_post", {
    accountId: a.id, channel: "instagram", kind: "image", body: "Published",
    action: "publish", requestId: randomUUID(), mediaUrl: "https://example.test/post.jpg",
  });
  await status(post.id, "published");
  const attached = await call("set_instagram_comment_dm", {
    ...input, postId: post.id, requestId: randomUUID(),
  });
  assert.equal(attached.mediaId, "701");
});

test("Instagram rules match multiple keywords once and let owners explicitly choose any comment", async (t) => {
  const [a, b] = await instagramPair();
  const trigger = { type: "keywords", keywords: ["Link", "Details"] };
  const dm = "https://example.test/jobs";
  const input = {
    accountId: a.id, postId: "10177", trigger, dm, enabled: true, requestId: randomUUID(),
  };
  await assert.rejects(call("set_instagram_comment_dm", { ...input, keyword: "other" }), /trigger/i);
  await assert.rejects(call("set_instagram_comment_dm", {
    ...input, trigger: { type: "keywords", keywords: [] },
  }), /keyword/i);
  const rule = await call("set_instagram_comment_dm", input);
  assert.deepEqual(rule.trigger, trigger);
  assert.equal((await call("set_instagram_comment_dm", input)).id, rule.id);
  await assert.rejects(call("set_instagram_comment_dm", {
    ...input, trigger: { type: "any_comment" },
  }), /request ID/i);
  const legacy = await call("save_rule", {
    accountId: b.id, requestId: randomUUID(), mediaId: "10177", keyword: "details", dm: "Other account", enabled: true,
  });
  assert.equal(legacy.keyword, "details");

  const payload = event(a, { id: "937", text: "LINK and DETAILS" }, { id: "938", text: "DETAILS please" });
  assert.equal((await webhook(payload, "{}")).status, 403);
  await Promise.all([webhook(payload), webhook(payload)]);
  const sent = () => deliveries().filter(({ recipient }) => recipient?.comment_id);
  await eventually(() => sent().length === 2);
  assert.deepEqual(sent().map(({ account, message, recipient }) => [account, message.text, recipient.comment_id]).sort(), [
    ["101", dm, "937"], ["101", dm, "938"],
  ]);

  const page = await open(t);
  await login(page);
  await navigate(page, "Automations");
  const accountRule = row(page, a.name);
  await accountRule.getByText("Link, Details", { exact: true }).waitFor();
  await click(accountRule, "Rule actions");
  await page.getByRole("menuitem", { name: "Edit rule" }).click();
  assert.equal(await field(page, "keyword").inputValue(), "Link\nDetails");
  await page.getByRole("switch", { name: "Any comment" }).click();
  await click(page, "Save rule");
  await accountRule.getByText("Any comment", { exact: true }).waitFor();
  const [updated] = (await call("list_rules")).filter(({ id }) => id === rule.id);
  assert.deepEqual(updated.trigger, { type: "any_comment" });
  assert.equal((await webhook(event(a, { id: "939", text: "Thank you!" }))).status, 200);
  await eventually(() => sent().some(({ recipient }) => recipient.comment_id === "939"));
  assert.deepEqual(sent().find(({ recipient }) => recipient.comment_id === "939").message, { text: dm });
});

test("A06 published Reel graph sends one public variation and follows the inserted step on replay", async (t) => {
  const [a, b] = await instagramPair();
  await call("save_rule", {
    accountId: b.id, requestId: randomUUID(), mediaId: "10177", keyword: "link",
    dm: "Other account", reply: "Other reply", enabled: true,
  });
  const page = await open(t);
  await login(page);
  await navigate(page, "Automations");
  await pick(page, "Flow profile", /101/);
  await click(page, "New flow");
  await page.getByLabel("Flow name").fill("Reel jobs");
  await click(page, "Edit trigger");
  await click(page, "Browse recent posts and Reels");
  await pick(page, "Recent Instagram media", /New Reel.*10177/);
  await pick(page, "Comment trigger", "Keywords");
  await page.getByRole("textbox", { name: "Keywords", exact: true }).fill("link");
  await click(page, "Settings");
  const defaults = await page.getByRole("textbox", { name: /^Public reply \d+$/ })
    .evaluateAll(fields => fields.map(field => field.value));
  assert.equal(defaults.length, 3);
  await click(page, "Close panel");
  await click(page, "Insert between response (reply) and offer");
  await click(page, "Insert message");
  await page.getByLabel("Message text").fill("Here are the openings.");
  await click(page, "Save draft");
  await click(page, "Publish");
  await page.getByText("Active for new comments").waitFor();
  const { flows: [saved] } = await call("manage_flow", { action: "list", accountId: a.id });
  assert.equal(saved.enabled, true);
  assert.deepEqual(saved.active.scope, { type: "media", mediaId: "10177" });
  assert.deepEqual(saved.active.publicReplies, defaults);

  const payload = event(a, { id: "962" }, { id: "963", text: "No match" }, { id: "964", media: { id: "10179" } });
  assert.equal((await webhook(payload, "{}")).status, 403);
  assert.deepEqual(await call("list_posts"), []);
  for (const result of await Promise.all([webhook(payload), webhook(payload)])) assert.ok(result.ok);
  const published = () => call("list_posts", { status: "published" });
  await eventually(async () => (await published()).length === 2);
  const opener = (await published()).find(post => post.kind === "private");
  const sends = () => deliveries().filter(d => d.account);
  const [dm, reply] = sends();
  assert.deepEqual(dm.recipient, { comment_id: "962" });
  assert.equal(dm.message.text, "Reply to get the link.");
  assert.ok(reply.path.endsWith("/962/replies"));
  assert.ok(defaults.includes(reply.message));

  const response = JSON.stringify({ object: "instagram", entry: [{ id: a.externalId, messaging: [{
    sender: { id: "44" }, recipient: { id: a.externalId }, timestamp: Date.now(),
    postback: { mid: "accept", payload: "flow:" + opener.id },
  }] }] });
  for (const result of await Promise.all([webhook(response), webhook(response)])) assert.ok(result.ok);
  await eventually(async () => (await published()).length === 4);
  assert.equal((await call("list_posts")).length, 4);
  assert.deepEqual(sends().map(d => d.account), ["101", "101", "101", "101"]);
  const followUps = sends().slice(2);
  assert.ok(followUps.every(d => d.recipient.id === "44"));
  assert.equal(followUps[0].message.text, "Here are the openings.");
  assert.match(followUps[1].message.text, /^Here is the link\.\nOpen: /);
});

test("Instagram public reply variations can be edited or removed from the dashboard", async (t) => {
  const a = await connect("instagram");
  const publicReplies = ["Take a look at your DMs", "Just sent it over.\nCheck your inbox!"];
  const input = {
    accountId: a.id, postId: "10177", keyword: "Link", dm: "https://example.test/jobs", enabled: true,
  };
  const rule = await call("set_instagram_comment_dm", { ...input, publicReplies, requestId: randomUUID() });
  assert.deepEqual(rule.publicReplies, publicReplies);
  const preserved = await call("set_instagram_comment_dm", { ...input, id: rule.id, revision: rule.revision });
  assert.deepEqual(preserved.publicReplies, publicReplies);

  const page = await open(t);
  await login(page);
  await navigate(page, "Automations");
  await row(page, a.name).getByText(publicReplies[0]).waitFor();
  await chooseAction(page, "Edit rule");
  const first = page.getByRole("textbox", { name: "Public reply 1" });
  assert.equal(await first.inputValue(), publicReplies[0]);
  await click(page, "Remove reply 1");
  assert.equal(await first.evaluate(el => el.type), "text");
  assert.equal(await first.inputValue(), "Just sent it over. Check your inbox!");
  await click(page, "Add reply");
  await page.getByRole("textbox", { name: "Public reply 2" }).fill("All done, go take a look!");
  await click(page, "Save rule");
  const variants = [publicReplies[1], "All done, go take a look!"];
  await row(page, a.name).getByText(variants[1]).waitFor();
  assert.deepEqual((await call("list_rules"))[0].publicReplies, variants);

  const payload = event(a, { id: "940", text: "Link please" });
  await Promise.all([webhook(payload), webhook(payload)]);
  const related = (id) => deliveries().filter(({ path, recipient }) =>
    recipient?.comment_id === id || path?.endsWith(`/${id}/replies`));
  await eventually(() => related("940").length === 2);
  const [dm, reply] = related("940");
  assert.equal(dm.message.text, input.dm);
  assert.ok(variants.includes(reply.message));

  await chooseAction(page, "Edit rule");
  await click(page, "Remove reply 2");
  await click(page, "Remove reply 1");
  await click(page, "Save rule");
  await eventually(async () => (await call("list_rules"))[0].publicReplies.length === 0);
  await webhook(event(a, { id: "941", text: "Link" }));
  await eventually(async () => (await call("list_posts", { accountId: a.id, status: "published" }))
    .some((post) => post.commentId === "941" && post.kind === "private"));
  assert.deepEqual(related("941").map(({ message }) => message), [{ text: input.dm }]);
});

test("a retried rule creation cannot duplicate, resume or recreate the automation", async () => {
  const [a, b] = await instagramPair();
  const rule = { accountId: a.id, keyword: "link", reply: "Sent", profileWide: true, enabled: true };
  await assert.rejects(call("save_rule", rule), /requestId/);
  const input = { ...rule, requestId: randomUUID() };
  const [first, retry] = await Promise.all([
    call("save_rule", input),
    call("save_rule", { ...input, requestId: input.requestId.toUpperCase() }),
  ]);
  assert.deepEqual(first, retry);
  assert.deepEqual(await call("list_rules"), [first]);
  await assert.rejects(call("save_rule", { ...input, accountId: b.id }), /request ID/);
  await assert.rejects(call("save_rule", { ...input, reply: "Changed" }), /request ID/);
  const target = { id: first.id, revision: first.revision };
  await assert.rejects(call("save_rule", { ...input, ...target }), /requestId/);
  const paused = await call("save_rule", { ...rule, ...target, enabled: false });
  assert.deepEqual(await call("save_rule", input), paused);
  assert.equal((await webhook(event(a, { id: "601" }))).status, 200);
  assert.deepEqual(await call("list_posts"), []);
  await call("delete_rule", { id: paused.id, revision: paused.revision });
  await assert.rejects(call("save_rule", input), /no longer exists/);
  assert.deepEqual(await call("list_rules"), []);
});

test("overlapping Instagram rules target one profile, prefer specific media and deduplicate simultaneous replays", async () => {
  const [a, b] = await instagramPair();
  const [media] = await call("list_instagram_media", { accountId: a.id });
  assert.equal(media.permalink, "https://www.instagram.com/reel/example101/");
  const rule = {
    keyword: "link",
    mediaId: media.id,
    reply: "Public",
    dm: "Private",
    enabled: true,
  };
  await call("save_rule", { ...rule, requestId: randomUUID(), accountId: a.id });
  await call("save_rule", { ...rule, requestId: randomUUID(), accountId: b.id, reply: "Other account" });
  await call("save_rule", {
    requestId: randomUUID(),
    accountId: a.id,
    keyword: "*",
    reply: "Fallback",
    profileWide: true,
    enabled: true,
  });
  const body = event(
    a,
    { id: "88" },
    { id: "89", parent_id: "77" },
    { id: "90", from: { id: a.externalId } },
    { id: "91", media: { id: "999" } },
  );
  assert.equal((await webhook(body, "{}")).status, 403);
  assert.equal((await webhook(body.padEnd(1024 * 1024 + 1))).status, 413);
  assert.deepEqual(await call("list_posts"), []);
  const responses = await Promise.all([webhook(body), webhook(body)]);
  assert.ok(responses.every((r) => r.status === 200));
  await eventually(async () => (await call("list_posts", { status: "published" })).length === 3);
  await webhook(body);
  const rows = await call("list_posts");
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.accountId === a.id));
  assert.deepEqual(rows.map((r) => [r.commentId, r.kind, r.body, r.remoteId]).sort(), [
    ["88", "private", "Private", "302"],
    ["88", "reply", "Public", "301"],
    ["91", "reply", "Fallback", "301"],
  ]);
  const sends = deliveries().filter((d) => d.account);
  assert.equal(sends.length, 3);
  assert.ok(sends.every((d) => d.account === "101"));
  assert.ok(
    sends.some(
      (d) =>
        d.path.endsWith("/101/messages") &&
        d.recipient.comment_id === "88" &&
        d.message.text === "Private",
    ),
  );
  assert.ok(sends.some((d) => d.path.endsWith("/88/replies") && d.message === "Public"));
  const disconnected = await call("disconnect_account", { id: a.id });
  assert.equal(disconnected.connected, false);
  assert.ok((await call("list_rules")).every((r) => r.enabled === (r.accountId === b.id)));
  await webhook(event(a, { id: "92" }));
  assert.equal((await call("list_posts")).length, 3);
});

test("Instagram never applies a changed rule to a replayed comment", async () => {
  const [a, b] = await instagramPair();
  const input = {
    accountId: a.id,
    keyword: "link",
    reply: "Public",
    profileWide: true,
    enabled: false,
  };
  const paused = await call("save_rule", { ...input, requestId: randomUUID() });
  const first = event(a, { id: "80" });
  await Promise.all([webhook(first), webhook(first)]);
  const active = await call("save_rule", {
    ...input,
    id: paused.id,
    revision: paused.revision,
    enabled: true,
  });
  await webhook(first);
  assert.deepEqual(await call("list_posts"), []);
  const second = event(a, { id: "81" });
  await Promise.all([webhook(second), webhook(second)]);
  await call("save_rule", {
    ...input,
    id: active.id,
    revision: active.revision,
    enabled: true,
    dm: "New private reply",
  });
  await call("save_rule", { ...input, requestId: randomUUID(), accountId: b.id, enabled: true });
  await Promise.all([webhook(first), webhook(second), webhook(event(b, { id: "80" }))]);
  const rows = await call("list_posts");
  assert.deepEqual(rows.map((r) => [r.commentId, r.accountId, r.kind]).sort(), [
    ["80", b.id, "reply"],
    ["81", a.id, "reply"],
  ]);
  await eventually(async () => (await call("list_posts", { status: "published" })).length === 2);
  assert.equal(deliveries().filter((d) => d.account).length, 2);
});

test("expired Instagram profiles cannot queue jobs but allow dashboard and MCP pauses", async (t) => {
  const [a, b] = await instagramPair();
  const rule = { keyword: "link", reply: "Sent", profileWide: true, enabled: true };
  const first = await call("save_rule", { ...rule, requestId: randomUUID(), accountId: a.id });
  await call("save_rule", { ...rule, requestId: randomUUID(), accountId: b.id });
  const sql = postgres(target.href);
  try {
    await sql`update accounts set expires_at = now() - interval '1 minute' where id in (${a.id}, ${b.id})`;
  } finally {
    await sql.end();
  }
  const body = event(a, { id: "5252" });
  assert.equal((await webhook(body)).status, 200);
  assert.deepEqual(await call("list_posts"), []);

  const input = { ...rule, id: first.id, accountId: a.id, revision: first.revision };
  const paused = await call("save_rule", { ...input, enabled: false });
  assert.equal(paused.enabled, false);
  await assert.rejects(call("save_rule", { ...input, revision: paused.revision }), /active account/);

  const page = await open(t);
  await login(page);
  await navigate(page, "Automations");
  await row(page, b.name).getByText("Reconnect required").waitFor();
  await click(row(page, b.name), "Rule actions");
  await page.getByRole("menuitem", { name: "Edit rule" }).click();
  assert.equal(await field(page, "accountId").inputValue(), b.id);
  await field(page, "enabled").click();
  await click(page, "Save rule");
  await row(page, b.name).getByText("Paused", { exact: true }).waitFor();
  await instagramPair();
  assert.ok((await call("list_rules")).every((r) => !r.enabled));
  await webhook(body);
  await webhook(event(b, { id: "5253" }));
  assert.deepEqual(await call("list_posts"), []);
});

test("moving an enabled Reel rule to another profile cannot silently enable it on every post", async (t) => {
  const [a, b] = await instagramPair();
  const saved = await call("save_rule", {
    requestId: randomUUID(),
    accountId: a.id,
    keyword: "details",
    mediaId: "123",
    reply: "Hello",
    enabled: true,
  });
  const page = await open(t);
  await login(page);
  await navigate(page, "Automations");
  await chooseAction(page, "Edit rule");
  assert.equal(await field(page, "enabled").isChecked(), true);
  await pick(page, "Account", b.name + " · " + b.externalId);
  assert.equal(await field(page, "mediaId").inputValue(), "");
  assert.equal(await field(page, "enabled").isChecked(), false);
  await click(page, "Save rule");
  await row(page, "@studio202").waitFor();
  const [moved] = await call("list_rules");
  assert.equal(moved.id, saved.id);
  assert.equal(moved.enabled, false);
  await webhook(event(b, { id: "1000", text: "details" }));
  assert.deepEqual(await call("list_posts"), []);
});

test("stale confirmations cannot cancel or delete a newer revision", async (t) => {
  const ig = await connect("instagram");
  const rule = { accountId: ig.id, keyword: "old", reply: "Hello", enabled: false };
  const savedRule = await call("save_rule", { ...rule, requestId: randomUUID() });
  const post = { channel: "linkedin", kind: "text", body: "Old draft", action: "draft" };
  const saved = await call("save_post", post);
  const page = await open(t);
  await login(page);
  await tab(page, "Drafts");
  await chooseAction(page, "Cancel post");
  const dialog = page.getByRole("alertdialog");
  await dialog.getByText(/Old draft/).waitFor();
  const edited = await call("save_post", {
    ...post, id: saved.id, revision: saved.revision, body: "New draft",
  });
  await click(dialog, "Cancel post");
  await page.getByText(/Post changed/).waitFor();
  assert.deepEqual(await call("list_posts"), [edited]);

  await navigate(page, "Automations");
  await chooseAction(page, "Delete rule");
  await dialog.getByText(/old/).waitFor();
  const target = { id: savedRule.id, revision: savedRule.revision };
  const changed = await call("save_rule", { ...rule, ...target, keyword: "new" });
  await click(dialog, "Delete rule");
  await page.getByText(/Rule changed/).waitFor();
  await assert.rejects(call("delete_rule", { id: savedRule.id }), /revision/);
  await assert.rejects(call("delete_rule", target), /Rule changed/);
  assert.deepEqual(await call("list_rules"), [changed]);
});

test("an open editor cannot undo an MCP pause or a change of destination", async (t) => {
  const ig = await connect("instagram");
  const a = await telegram("-444");
  const b = await telegram("-445");
  const rule = { accountId: ig.id, keyword: "hi", reply: "Hello", profileWide: true, enabled: true };
  const savedRule = await call("save_rule", { ...rule, requestId: randomUUID() });
  const post = {
    channel: "telegram",
    kind: "text",
    accountId: a.id,
    action: "schedule",
    scheduledAt: "2035-10-04T12:00:00+05:30",
    body: "Original",
  };
  const create = { ...post, requestId: randomUUID() };
  const savedPost = await call("save_post", create);
  const page = await open(t);
  await login(page);
  await chooseAction(page, "Edit post");
  const move = { ...post, id: savedPost.id, accountId: b.id };
  await assert.rejects(call("save_post", move), /revision/);
  const edit = { ...move, revision: savedPost.revision };
  const moved = await call("save_post", edit);
  await assert.rejects(call("save_post", edit), /Post changed/);
  assert.equal((await call("save_post", create)).accountId, b.id);
  await field(page, "body").fill("Keep this edit");
  await click(page, "Schedule post");
  await page.getByText(/Post changed/).waitFor();
  await page.getByRole("link", { name: "Review latest in a new tab" }).waitFor();
  assert.equal(await field(page, "body").inputValue(), "Keep this edit");
  assert.deepEqual(await call("list_posts"), [moved]);

  await page.keyboard.press("Escape");
  await navigate(page, "Automations");
  await chooseAction(page, "Edit rule");
  const pause = { ...rule, id: savedRule.id, enabled: false };
  await assert.rejects(call("save_rule", pause), /revision/);
  const paused = await call("save_rule", { ...pause, revision: savedRule.revision });
  await assert.rejects(
    call("save_rule", { ...rule, id: savedRule.id, revision: savedRule.revision }),
    /Rule changed/,
  );
  await field(page, "reply").fill("Keep this reply");
  await click(page, "Save rule");
  await page.getByText(/Rule changed/).waitFor();
  assert.equal(await field(page, "reply").inputValue(), "Keep this reply");
  assert.deepEqual(await call("list_rules"), [paused]);
});

test("MCP sends a DM only to the author of a reviewed comment on the selected published post", async t => {
  const sql = postgres(target.href);
  const { seal, credentialIdentity } = await tsImport("../../lib/security.ts", import.meta.url);
  const previousKey = process.env.ACCOUNT_KEY;
  let token;
  try {
    process.env.ACCOUNT_KEY = environment.ACCOUNT_KEY;
    token = seal(secret(), credentialIdentity("x", "1101").access);
  } finally {
    if (previousKey === undefined) delete process.env.ACCOUNT_KEY;
    else process.env.ACCOUNT_KEY = previousKey;
  }
  try {
    const [account] = await sql`insert into accounts(channel,external_id,name,token)
      values('x','1101','Fixture account',${token}) returning id`;
    const [post] = await sql`insert into posts(channel,account_id,kind,body,status,remote_id)
      values('x',${account.id},'text','Published fixture','published','2202') returning id`;
    const input = {accountId:account.id,postId:post.id};
    const result = await call("list_social_engagement",input);
    assert.equal(result.metrics.like_count,0);
    const page = await open(t);
    await login(page);
    await page.getByRole("tab",{name:/^Published/}).click();
    await click(page, "View engagement");
    const engagement = page.getByRole("region", {name:"Post engagement"});
    await engagement.getByText("Likes", {exact:true}).waitFor();
    assert.equal(await engagement.locator("dl div").filter({has:page.getByText("Likes",{exact:true})}).locator("dd").first().innerText(), "0");
    await engagement.getByText("Times people liked this post.").waitFor();
    assert.equal(await engagement.locator("dl div").filter({has:page.getByText("Bookmarks",{exact:true})}).locator("dd").first().innerText(), "Unavailable");
    assert.deepEqual(result.comments.map(({id,recipientId}) => [id,recipientId]), [["3303","4404"]]);
    await assert.rejects(call("send_social_dm",{...input,parentId:"4404",text:"Approved reply"}),/visible author/i);
    assert.ok(await call("send_social_dm",{...input,parentId:"3303",text:"Approved reply"}));
  } finally {
    await sql.end();
  }
});

test("MCP discovery, account and content validation, scheduled edits, draft conversion and cancellation", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "cancel_post",
    "delete_rule",
    "discard_media_upload",
    "disconnect_account",
    "list_accounts",
    "list_flow_attachments",
    "list_instagram_media",
    "list_posts",
    "list_rules",
    "list_social_engagement",
    "list_social_rules",
    "manage_audience",
    "manage_faq",
    "manage_flow",
    "preview_flow",
    "reconcile_instagram_publish",
    "recover_post_media",
    "reply_social",
    "save_post",
    "save_rule",
    "save_social_rule",
    "send_social_dm",
    "set_instagram_comment_dm",
  ]);
  for (const { name, inputSchema } of tools) {
    for (const field of Object.keys(inputSchema.properties))
      if (!(name === "save_post" && ["mediaUploadToken", "mediaUploadTokens", "coverUploadToken"].includes(field))
        && !(name === "discard_media_upload" && field === "mediaUploadToken"))
        assert.doesNotMatch(field, /token|password|secret|credential/i);
  }
  await assert.rejects(call("connect_account"));
  const unknownDestination = { accountId: randomUUID(), postId: randomUUID() };
  for (const name of ["reply_social", "send_social_dm"]) {
    await assert.rejects(call(name, { ...unknownDestination, parentId: "unreviewed-comment", text: "hello" }), /published post/i);
  }
  const ig = await connect("instagram");
  const li = await connect("linkedin");
  const tg = await telegram("-345");
  const mediaUrl = "https://example.test/post.jpg";
  const future = "2035-10-04T12:00:00+05:30";
  const post = {
    channel: "linkedin",
    kind: "text",
    body: "Pending",
    accountId: li.id,
    action: "publish",
  };
  const invalid = [
    { accountId: undefined },
    { accountId: ig.id },
    { body: "  " },
    { body: "x".repeat(3001) },
    { kind: "image", mediaUrl },
    { mediaUrl },
    { scheduledAt: future },
    { action: "schedule" },
    { action: "schedule", scheduledAt: "2000-01-01T00:00:00Z" },
    { action: "schedule", scheduledAt: "2035-10-04T12:00:00" },
    { channel: "instagram", accountId: ig.id },
    { channel: "instagram", accountId: ig.id, kind: "video" },
    { channel: "telegram", accountId: tg.id, kind: "image", mediaUrl, body: "x".repeat(1025) },
  ];
  for (const values of invalid)
    await assert.rejects(call("save_post", { ...post, requestId: randomUUID(), ...values }), /save_post/);
  await assert.rejects(call("list_instagram_media", { accountId: li.id }), /active account/);
  await assert.rejects(
    call("save_rule", {
      requestId: randomUUID(),
      accountId: ig.id,
      keyword: "Link",
      mediaId: "invalid",
      enabled: false,
      reply: "message",
    }),
    /save_rule/,
  );
  assert.deepEqual(await call("list_posts"), []);
  const scheduled = await call("save_post", {
    ...post,
    action: "schedule",
    scheduledAt: future,
    requestId: randomUUID(),
  });
  const draft = await call("save_post", {
    ...post,
    action: "draft",
    id: scheduled.id,
    revision: scheduled.revision,
  });
  assert.equal(draft.scheduledAt, null);
  assert.equal(draft.status, "draft");
  const restored = await call("save_post", {
    ...post,
    id: draft.id,
    revision: draft.revision,
    action: "schedule",
    scheduledAt: future,
  });
  assert.equal(restored.scheduledAt, "2035-10-04T06:30:00.000Z");
  await assert.rejects(call("cancel_post", { id: draft.id }), /revision/);
  await assert.rejects(call("cancel_post", { id: draft.id, revision: draft.revision }), /Post changed/);
  assert.equal((await call("cancel_post", { id: restored.id, revision: restored.revision })).status, "cancelled");
  await assert.rejects(
    call("save_post", { ...post, id: draft.id, revision: restored.revision }),
    /Post changed/,
  );
  await call("disconnect_account", { id: li.id });
  await assert.rejects(call("save_post", { ...post, requestId: randomUUID() }), /active account/);
  assert.equal((await call("list_posts", { status: "cancelled" })).length, 1);
});

test("Telegram draft limits depend on format even before attaching media", async () => {
  for (const kind of ["image", "video", "text"]) {
    const limit = kind === "text" ? 4096 : 1024;
    const urls = kind === "text" ? [undefined] : [undefined, "https://example.test/file"];
    for (const mediaUrl of urls) {
      const draft = { channel: "telegram", action: "draft", kind, mediaUrl };
      for (const size of [limit - 1, limit]) {
        const saved = await call("save_post", { ...draft, body: "x".repeat(size) });
        assert.equal(saved.body.length, size);
      }
      await assert.rejects(call("save_post", { ...draft, body: "x".repeat(limit + 1) }), /save_post/);
    }
  }
});

test("an expired browser session cannot mutate posts or expose private drafts", async (t) => {
  const page = await open(t);
  await login(page);
  await click(page, "New post");
  await field(page, "body").fill("Should stay local");
  await page.context().clearCookies();
  await click(page, "Save draft");
  await page.getByText(/Session expired/).waitFor();
  assert.deepEqual(await call("list_posts"), []);
  await call("save_post", {
    kind: "text",
    channel: "threads",
    action: "draft",
    body: "Owner-only draft",
  });
  await page.reload();
  await button(page, "Start posting free").waitFor();
  assert.ok(!(await page.content()).includes("Owner-only draft"));
});

test("missing OAuth and webhook configuration allows paused rules but blocks activation", async (t) => {
  await stop();
  await start({ INSTAGRAM_APP_SECRET: "", INSTAGRAM_VERIFY_TOKEN: "" });
  try {
    const page = await open(t);
    await login(page);
    const pending = page.waitForFunction(() => document.body.innerText.includes("Connecting to Instagram…"));
    await page.route(base + "/api/connect/instagram", async (route) => {
      await pending;
      await route.continue();
    });
    await Promise.all([pending, click(page, "Connect Instagram")]);
    await page.getByText(/Instagram.*Set the app ID and secret/).waitFor();
    await page.waitForURL(base + "/accounts");
    const a = await connect("instagram");
    const paused = await call("save_rule", {
      requestId: randomUUID(),
      accountId: a.id,
      keyword: "*",
      dm: "Hello",
      enabled: false,
    });
    await assert.rejects(
      call("save_rule", {
        id: paused.id,
        revision: paused.revision,
        accountId: a.id,
        keyword: "*",
        dm: "Hello",
        profileWide: true,
        enabled: true,
      }),
      /Set up Instagram webhooks/,
    );
    assert.equal((await webhook(event(a, { id: "777" }))).status, 403);
    assert.equal((await call("list_rules"))[0].enabled, false);
    assert.equal((await call("delete_rule", { id: paused.id, revision: paused.revision })).id, paused.id);
    await assert.rejects(call("delete_rule", { id: paused.id, revision: paused.revision }), /no longer exists/);
  } finally {
    await stop();
    // Clear the Instagram fixture before startup can refresh it in the next test.
    await reset();
    await start();
  }
});

test("startup flags interrupted delivery instead of retrying an uncertain send", async () => {
  const account = await telegram("-600");
  const id = randomUUID();
  const preparing = randomUUID();
  await stop();
  const sql = postgres(target.href);
  try {
    // Model a crash after the claim, before a provider response was recorded.
    await sql`insert into posts(id,account_id,channel,kind,body,status,scheduled_at,updated_at)
    values(${id},${account.id},'telegram','text','Interrupted','sending',now()-interval '20 minutes',now()-interval '16 minutes'),
    (${preparing},${account.id},'telegram','text','Not sent','preparing',now()-interval '20 minutes',now()-interval '16 minutes')`;
  } finally {
    await sql.end();
    await start();
  }
  const failed = await status(id, "failed");
  assert.match((await status(preparing, "failed")).error, /before publishing/);
  assert.deepEqual(deliveries(), []);
  assert.match(failed.error, /interrupted/i);
  assert.equal(failed.remoteId, null);
});

test("a rate-limited job keeps its original time and retries once after a restart", async () => {
  const account = await telegram("-672");
  const input = {
    channel: "telegram",
    accountId: account.id,
    action: "publish",
    kind: "text",
    body: "Limited",
    requestId: randomUUID(),
  };
  const sent = await call("save_post", input);
  const pending = await eventually(async () =>
    (await call("list_posts")).find((p) => p.id === sent.id && p.retryAt),
  );
  assert.equal(pending.retryCount, 1);
  assert.equal(pending.scheduledAt, sent.scheduledAt);
  assert.ok(Date.parse(pending.retryAt) - Date.parse(sent.scheduledAt) >= 90000);
  assert.equal((await call("save_post", input)).id, sent.id);
  await stop();
  const sql = postgres(target.href);
  try {
    await sql`update posts set retry_at=now()-interval '1 second' where id=${sent.id}`;
  } finally {
    await sql.end();
    await start({ RATE_LIMIT_LIFTED: "1" });
  }
  const done = await status(sent.id, "published");
  assert.equal(done.retryAt, null);
  assert.equal(done.error, null);
  assert.equal(deliveries().length, 2);
  await stop();
  await start();
});

test("only terminal failures notify the private chat, even when Telegram rejects alerts", async () => {
  const notify = { TELEGRAM_ALERT_BOT_TOKEN: bot(), TELEGRAM_ALERT_CHAT_ID: "91001" };
  const account = await telegram("-101");
  const input = { channel: "telegram", kind: "text", action: "publish", accountId: account.id };
  await stop();
  await start(notify);
  const limited = await call("save_post", { ...input, requestId: randomUUID(), body: "Limited" });
  await eventually(async () =>
    (await call("list_posts")).some((p) => p.id === limited.id && p.retryAt),
  );
  assert.equal(deliveries().length, 1);
  await stop();
  const sql = postgres(target.href);
  try {
    await sql`update posts set retry_at=now()-interval '1 second', retry_count=3 where id=${limited.id}`;
  } finally {
    await sql.end();
    await start(notify);
  }
  const failed = await status(limited.id, "failed");
  assert.equal(failed.retryAt, null);
  assert.equal(failed.retryCount, 3);
  const first = await eventually(() => deliveries().find((d) => d.chat_id === "91001"));
  assert.ok(first.text.includes(failed.id) && first.text.includes(account.id));
  assert.match(first.text, /Attempts 4/);
  assert.doesNotMatch(first.text, /Limited/);
  assert.ok(!first.text.includes(notify.TELEGRAM_ALERT_BOT_TOKEN));
  await stop();
  await start({ ...notify, TELEGRAM_ALERT_CHAT_ID: "91002" });
  const rejected = await call("save_post", { ...input, requestId: randomUUID(), body: "Provider failure" });
  const result = await status(rejected.id, "failed");
  assert.match(result.error, /HTTP 403/);
  await eventually(() => deliveries().some((d) => d.chat_id === "91002"));
  const success = await call("save_post", { ...input, requestId: randomUUID(), body: "Success" });
  await status(success.id, "published");
  assert.equal(deliveries().filter((d) => d.chat_id === "91001").length, 1);
  assert.equal(deliveries().filter((d) => d.chat_id === "91002").length, 1);
  assert.equal((await call("list_posts")).length, 3);
  await stop();
  await start();
});

test("HTTPS configuration marks the owner session secure", async (t) => {
  await stop();
  await start({ APP_URL: "https://postdock.example.test", AUTH_TRUSTED_PROXIES: "192.0.2.10" });
  try {
    const page = await open(t);
    await click(page, "Start posting free");
    await field(page, "email").fill(environment.OWNER_EMAIL);
    await field(page, "password").fill(environment.OWNER_PASSWORD);
    const response = page.waitForResponse((r) => r.request().method() === "POST");
    await click(page.getByRole("dialog"), "Sign in");
    const result = await response;
    await result.finished();
    const cookies = await result.headerValues("set-cookie");
    assert.ok(cookies.some((c) => c.startsWith("postdock=") && /; Secure(?:;|$)/i.test(c)));
    await page.close();
  } finally {
    await stop();
    await start();
  }
});

test("Codex rotates refresh tokens and the owner can revoke a grant", async (t) => {
  const page = await open(t);
  const redirect_uri = "http://127.0.0.1:9372/callback";
  const resource = base + "/mcp";
  const client_id = "postdock-codex";
  await page.route(redirect_uri + "**", (route) => route.fulfill({ body: "Return to Codex" }));
  const post = (path, body) => fetch(base + path, { method: "POST", body: new URLSearchParams(body) });
  async function authorize() {
    const code_verifier = secret();
    const request = {
      response_type: "code", client_id, redirect_uri, resource, state: secret(),
      code_challenge: createHash("sha256").update(code_verifier).digest("base64url"),
      code_challenge_method: "S256",
    };
    await page.goto(base + "/oauth/authorize?" + new URLSearchParams(request));
    if (await button(page, "Sign in").count()) {
      await field(page, "email").fill(environment.OWNER_EMAIL);
      await field(page, "password").fill(environment.OWNER_PASSWORD);
      await click(page, "Sign in");
    }
    await click(page, "Approve");
    await page.waitForURL(redirect_uri + "**");
    const code = new URL(page.url()).searchParams.get("code");
    assert.ok(code);
    const response = await post("/oauth/token", {
      grant_type: "authorization_code", code, code_verifier, client_id, redirect_uri, resource,
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const refresh = (refresh_token, requestedResource = resource) => post("/oauth/token", {
    grant_type: "refresh_token", refresh_token, client_id, resource: requestedResource,
  });
  const initialize = (token) => fetch(resource, {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "codex", version: "1" } },
    }),
  });

  const first = await authorize();
  assert.ok(first.refresh_token);
  assert.equal((await refresh(first.refresh_token, base + "/accounts")).status, 400);
  const rotation = await refresh(first.refresh_token);
  assert.equal(rotation.status, 200);
  const second = await rotation.json();
  assert.notEqual(second.access_token, first.access_token);
  assert.notEqual(second.refresh_token, first.refresh_token);
  assert.equal((await initialize(first.access_token)).status, 401);
  assert.equal((await initialize(second.access_token)).status, 200);
  assert.equal((await refresh(first.refresh_token)).status, 400);
  assert.equal((await refresh(second.refresh_token)).status, 400);
  assert.equal((await initialize(second.access_token)).status, 401);

  const third = await authorize();
  await page.goto(base + "/mcp-server");
  const grants = page.getByRole("region", { name: "Codex access" });
  await button(grants, "Revoke Codex access").first().click();
  await eventually(async () => (await initialize(third.access_token)).status === 401);
  assert.equal((await refresh(third.refresh_token)).status, 400);

  const fourth = await authorize();
  const revocation = { client_id, token: fourth.refresh_token, token_type_hint: "refresh_token" };
  assert.equal((await post("/oauth/revoke", revocation)).status, 200);
  assert.equal((await post("/oauth/revoke", revocation)).status, 200);
  assert.equal((await initialize(fourth.access_token)).status, 401);
  assert.equal((await refresh(fourth.refresh_token)).status, 400);

  const fifth = await authorize();
  const concurrent = await Promise.all([refresh(fifth.refresh_token), refresh(fifth.refresh_token)]);
  assert.deepEqual(concurrent.map((response) => response.status).sort(), [200, 400]);
  const replayed = await concurrent.find((response) => response.ok).json();
  assert.equal((await initialize(replayed.access_token)).status, 401);
});

test("a held Instagram schedule survives restart and needs a new time", async (t) => {
  const ig = await connect("instagram");
  const caption = "Review missed Instagram schedule";
  const original = new Date(Date.now() - 600_000).toISOString();
  const input = {
    channel: "instagram", accountId: ig.id, kind: "image", body: caption,
    mediaUrl: "https://example.test/held.jpg", isAiGenerated: true, action: "schedule",
    automation: { trigger: { type: "keywords", keywords: ["link"] }, dm: "https://example.test/jobs", enabled: true },
    scheduledAt: "2035-10-04T12:00:00+05:30", requestId: randomUUID(),
  };
  const saved = await call("save_post", input);
  const sql = postgres(target.href);
  await stop();
  try {
    const deadline = new Date(Date.parse(original) + 300_000).toISOString();
    await sql`update posts set scheduled_at = ${original}, hold_after = ${deadline} where id = ${saved.id}`;
    await start();
    const held = await status(saved.id, "held");
    assert.equal(held.scheduledAt, original);
    assert.equal(held.remoteId, null);
    assert.match(held.error, /missed its scheduled time/);
    assert.equal((await call("save_post", input)).status, "held");
    assert.deepEqual(deliveries().filter(({ path }) => path?.includes("/media")), []);
    await assert.rejects(call("save_post", { id: held.id, revision: held.revision, body: "No new time" }), /new future time/i);
    await assert.rejects(call("save_post", { id: held.id, revision: held.revision, action: "publish" }), /new future time/i);

    const page = await open(t);
    await login(page);
    await page.getByRole("tab", { name: /Failed/ }).click();
    const post = row(page, caption);
    await post.getByText("Held", { exact: true }).waitFor();
    await click(post, "Post actions");
    await page.getByRole("menuitem", { name: "Reschedule" }).click();
    const dialog = page.getByRole("dialog");
    assert.equal(await button(dialog, "Publish now").count(), 0);
    assert.equal(await button(dialog, "Save draft").count(), 0);
    assert.equal(await field(dialog, "time").inputValue(), "");
    await field(dialog, "time").fill("2035-10-05T12:00");
    await click(dialog, "Reschedule post");
    const rescheduled = await status(held.id, "scheduled");
    assert.equal(rescheduled.scheduledAt, "2035-10-05T06:30:00.000Z");
    assert.ok(rescheduled.revision > held.revision);
    assert.equal(rescheduled.mediaUrl, held.mediaUrl);
    assert.equal(rescheduled.isAiGenerated, true);
    assert.equal(rescheduled.automation?.dm, input.automation.dm);
    assert.deepEqual(deliveries().filter(({ path }) => path?.includes("/media")), []);
  } finally {
    await sql.end();
  }
});

test("a held Trial Reel keeps its trial intent when rescheduled from the planner", async (t) => {
  const ig = await connect("instagram");
  const caption = "Review missed Trial Reel";
  const original = new Date(Date.now() - 600_000).toISOString();
  const saved = await call("save_post", {
    channel: "instagram", accountId: ig.id, kind: "video", body: caption,
    mediaUrl: "https://example.test/held-trial.mp4", isTrialReel: true, action: "schedule",
    scheduledAt: "2035-10-04T12:00:00+05:30", requestId: randomUUID(),
  });
  const sql = postgres(target.href);
  await stop();
  try {
    const deadline = new Date(Date.parse(original) + 300_000).toISOString();
    await sql`update posts set scheduled_at = ${original}, hold_after = ${deadline} where id = ${saved.id}`;
    await start();
    const held = await status(saved.id, "held");
    assert.equal(held.isTrialReel, true);

    const page = await open(t);
    await login(page);
    await page.getByRole("tab", { name: /Failed/ }).click();
    const post = row(page, caption);
    await post.getByText("Trial Reel · manual sharing").waitFor();
    await click(post, "Post actions");
    await page.getByRole("menuitem", { name: "Reschedule" }).click();
    const dialog = page.getByRole("dialog");
    assert.equal(await dialog.getByRole("switch", { name: "Trial Reel" }).isChecked(), true);
    await field(dialog, "time").fill("2035-10-05T12:00");
    await click(dialog, "Reschedule post");
    const rescheduled = await status(held.id, "scheduled");
    assert.equal(rescheduled.isTrialReel, true);
    assert.deepEqual(deliveries().filter(({ path }) => path?.includes("/media")), []);
  } finally {
    await sql.end();
  }
});

test("an Instagram schedule that expires during upload verification is rejected", async () => {
  let passes;
  let scheduledAt;
  const storage = await privateR2({ beforeVerification: async () => {
    passes = Date.now() < Date.parse(scheduledAt);
    await wait(Math.max(0, Date.parse(scheduledAt) - Date.now() + 50));
  } });
  await stop();
  try {
    await start(storage.env);
    const ig = await connect("instagram");
    const bytes = Buffer.alloc(16);
    bytes.set([0xff, 0xd8, 0xff, 0xe0]);
    const ticket = await call("prepare_media_upload", { accountId: ig.id, contentType: "image/jpeg", sizeBytes: bytes.length });
    assert.equal((await fetch(ticket.uploadUrl, { method: "PUT", headers: ticket.uploadHeaders, body: bytes })).status, 200);
    scheduledAt = new Date(Date.now() + 1400).toISOString();
    const input = {
      channel: "instagram", kind: "image", accountId: ig.id, body: "Verification missed the time",
      action: "schedule", scheduledAt,
      requestId: randomUUID(), mediaUploadToken: ticket.uploadToken,
    };
    await assert.rejects(call("save_post", input), /new future time/i);
    assert.equal(passes, true, "Upload verification began before the scheduled time");
    assert.equal((await call("list_posts")).some(({ body }) => body === input.body), false);
    assert.deepEqual(deliveries().filter(({ path }) => path?.includes("/media")), []);
  } finally {
    await stop();
    await storage.close();
    await start();
  }
});

test("an Instagram edit that expires waiting for the post lock preserves the draft", async () => {
  const ig = await connect("instagram");
  const draft = await call("save_post", {
    channel: "instagram", kind: "image", accountId: ig.id, body: "Lock protects the draft",
    action: "draft", mediaUrl: "https://example.test/locked.jpg",
  });
  const sql = postgres(target.href);
  const locked = Promise.withResolvers();
  const release = Promise.withResolvers();
  const transaction = sql.begin(async (tx) => {
    await tx`select id from posts where id = ${draft.id} for update`;
    locked.resolve();
    await release.promise;
  });
  try {
    await Promise.race([transaction, locked.promise]);
    const scheduledAt = new Date(Date.now() + 1800).toISOString();
    const attempts = assert.rejects(call("save_post", {
      id: draft.id, revision: draft.revision, action: "schedule", scheduledAt,
    }), /new future time/i);
    // Confirm the scheduling transaction is waiting on the draft rather than rejecting before the lock.
    try {
      await eventually(async () => {
        const [waiter] = await sql`select 1 from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
            and query like 'select % from "posts"%for update'`;
        return !!waiter;
      }, 1500);
      assert.ok(Date.now() < Date.parse(scheduledAt));
      await wait(Math.max(0, Date.parse(scheduledAt) - Date.now() + 50));
    } finally {
      release.resolve();
      await Promise.all([attempts, transaction]);
    }
    const unchanged = await status(draft.id, "draft");
    assert.equal(unchanged.revision, draft.revision);
    assert.equal(unchanged.scheduledAt, null);
    assert.deepEqual(deliveries().filter(({ path }) => path?.includes("/media")), []);
  } finally {
    release.resolve();
    await sql.end();
  }
});

function manageBetaCode(email, ...options) {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/beta-invite.ts", email, ...options], {
    env: environment, encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test("invited beta creators get separate drafts and no owner privileges", async (t) => {
  const ownerDraft = await call("save_post", {
    requestId: randomUUID(), channel: "linkedin", kind: "text", body: "Owner-only draft", action: "draft",
  });
  const b = await open(t);
  const context = await browser.newContext();
  const errors = [];
  context.on("weberror", (event) => errors.push(event.error().name));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
  );
  context.setDefaultTimeout(5000);
  const a = await context.newPage();
  const password = "क".repeat(90);
  async function signIn(email, value = password) {
    await a.getByLabel("Email", { exact: true }).fill(email);
    await a.getByLabel("Password", { exact: true }).fill(value);
    await a.getByRole("button", { name: "Sign in", exact: true }).click();
  }
  async function signup(page, email, workspace, code) {
    await page.getByLabel("Invited email").fill(email);
    await page.getByLabel("Workspace name").fill(workspace);
    await page.getByLabel("Invite code").fill(code);
    await page.getByLabel("New password").fill(password);
    await page.getByRole("button", { name: "Create workspace" }).click();
  }
  await a.goto(base + "/beta");
  await b.goto(base + "/beta");
  await signup(a, "a@example.test", "Hyderabad workspace", manageBetaCode("b@example.test"));
  await a.getByRole("alert").filter({ hasText: "Could not create a workspace" }).waitFor();
  // Let the error page hydrate before refilling the server-action form.
  await a.waitForLoadState("networkidle");
  await signup(a, "a@example.test", "Hyderabad workspace", manageBetaCode("a@example.test"));
  await a.getByRole("heading", { name: "Hyderabad workspace" }).waitFor();
  await signup(b, "b@example.test", "Bangalore workspace", manageBetaCode(" B@Example.Test "));
  await b.getByRole("heading", { name: "Bangalore workspace" }).waitFor();
  for (const creator of [a, b]) {
    await creator.getByText("No drafts yet.").waitFor();
    assert.equal((await creator.request.get(base + "/api/media?kind=image")).status(), 401);
    assert.equal((await creator.request.post(base + "/api/media", { headers: { Origin: base } })).status(), 401);
    assert.equal((await creator.request.get(base + "/api/connect/instagram", { maxRedirects: 0 })).status(), 401);
    assert.equal((await creator.request.post(base + "/mcp")).status(), 401);
  }

  await a.getByLabel("Caption").fill("Hyderabad test draft");
  await a.getByRole("button", { name: "Save draft" }).click();
  await a.getByText("Hyderabad test draft", { exact: true }).waitFor();
  await b.reload();
  await b.getByText("No drafts yet.").waitFor();
  await b.getByLabel("Caption").fill("Bangalore test draft");
  await b.getByRole("button", { name: "Save draft" }).click();
  await b.getByText("Bangalore test draft", { exact: true }).waitFor();
  await a.reload();
  assert.equal(await a.getByText("Bangalore test draft", { exact: true }).count(), 0);

  await a.goto(base);
  await a.getByRole("button", { name: "Start posting free", exact: true }).waitFor();
  await a.goto(base + "/beta");
  const cookie = (await a.context().cookies()).find((entry) => entry.name === "postdock_beta");
  assert.ok(cookie?.httpOnly);
  assert.equal(cookie.path, "/beta");
  const stale = await context.newPage();
  const staleLogout = await context.newPage();
  await stale.goto(base + "/beta");
  await staleLogout.goto(base + "/beta");
  await staleLogout.getByRole("heading", { name: "Hyderabad workspace" }).waitFor();
  await stale.getByLabel("Caption").fill("Only for Hyderabad");

  // Queue sign-out ahead of a save on the same session. Both must reach the database before release.
  const racing = await context.newPage();
  await racing.goto(base + "/beta", { waitUntil: "networkidle" });
  await racing.getByLabel("Caption").fill("Must not survive logout");
  const sql = postgres(target.href);
  t.after(() => sql.end());
  const waiting = (count) => eventually(async () => {
    const rows = await sql`select pid from pg_stat_activity where datname = current_database()
      and wait_event_type = 'Lock' and query like '%"beta_sessions"%'`;
    return rows.length === count;
  });
  await sql.begin(async (tx) => {
    await tx`select user_id from beta_sessions where user_id =
      (select id from beta_users where email = 'a@example.test') for update`;
    await click(a, "Sign out");
    await waiting(1);
    await tx`select id from beta_users where email = 'a@example.test' for share nowait`;
    await click(racing, "Save draft");
    await waiting(2);
  });
  await racing.getByRole("alert").filter({ hasText: "Your session changed" }).waitFor();
  assert.equal((await sql`select id from beta_drafts where caption = 'Must not survive logout'`).length, 0);
  await a.getByRole("heading", { name: "Join with an invite" }).waitFor();
  assert.equal((await a.context().cookies()).some((entry) => entry.name === "postdock_beta"), false);
  await a.context().addCookies([cookie]);
  await a.reload();
  await a.getByRole("heading", { name: "Join with an invite" }).waitFor();
  await signIn("A@Example.test", "incorrect password");
  await a.getByRole("alert").filter({ hasText: "Could not sign in" }).waitFor();
  await signIn("b@example.test");
  await a.getByRole("heading", { name: "Bangalore workspace" }).waitFor();
  await stale.getByRole("heading", { name: "Hyderabad workspace" }).waitFor();
  assert.equal(await stale.getByLabel("Caption").inputValue(), "Only for Hyderabad");
  await stale.getByRole("button", { name: "Save draft" }).click();
  await stale.getByRole("alert").filter({ hasText: "Your session changed" }).waitFor();
  assert.equal(await stale.getByLabel("Caption").inputValue(), "");
  await click(staleLogout, "Sign out");
  await staleLogout.getByRole("alert").filter({ hasText: "before signing out" }).waitFor();
  await a.reload();
  await a.getByRole("heading", { name: "Bangalore workspace" }).waitFor();
  await a.getByRole("button", { name: "Sign out" }).click();
  await a.getByRole("heading", { name: "Join with an invite" }).waitFor();
  await signIn("a@example.test");
  await a.getByText("Hyderabad test draft", { exact: true }).waitFor();
  // The old tab now shows Bangalore, but this browser is back in Hyderabad.
  await click(stale, "Delete draft");
  await stale.getByRole("alert").filter({ hasText: "Could not change that draft" }).waitFor();
  await a.getByRole("button", { name: "Delete draft" }).click();
  await a.getByText("No drafts yet.").waitFor();

  // Two tabs can submit the last available slot at the same time.
  const [{ workspace_id }] = await sql`select workspace_id from beta_users where email = 'a@example.test'`;
  await sql`insert into beta_drafts (workspace_id, caption)
    select ${workspace_id}, 'Saved ' || n from generate_series(1, 49) n`;
  const other = await context.newPage();
  await other.goto(base + "/beta", { waitUntil: "networkidle" });
  await a.getByLabel("Caption").fill("First tab");
  await other.getByLabel("Caption").fill("Second tab");
  await Promise.all([a, other].map(async (page) => {
    await click(page, "Save draft");
    await page.getByText(/Draft limit reached/).waitFor();
  }));
  const rejected = (page) => page.getByRole("alert").filter({ hasText: "Draft not saved" }).count();
  assert.equal(await rejected(a) + await rejected(other), 1);
  assert.equal((await sql`select id from beta_drafts where workspace_id = ${workspace_id}`).length, 50);
  await a.getByRole("button", { name: "Delete draft" }).first().click();
  await a.getByLabel("Caption").waitFor();

  await sql`update beta_sessions set expires_at = now() - interval '1 minute'
    where user_id = (select id from beta_users where email = 'a@example.test')`;
  await click(a, "Sign out");
  await a.getByRole("heading", { name: "Join with an invite" }).waitFor();
  assert.equal(await a.locator("main [role=alert]").count(), 0);
  assert.equal((await context.cookies()).some((entry) => entry.name === "postdock_beta"), false);
  await b.reload();
  await b.getByText("Bangalore test draft", { exact: true }).waitFor();
  assert.equal(await b.getByRole("listitem").count(), 1);

  const multiline = "a".repeat(1099) + "\n" + "b".repeat(1100);
  await b.getByLabel("Caption").fill(multiline);
  await click(b, "Save draft");
  await b.getByRole("listitem").nth(1).waitFor();
  await b.reload();
  assert.equal(await b.locator("li p").first().textContent(), multiline);

  // The owner's MCP listing includes the queue. Creator saves and deletes must leave it untouched.
  assert.deepEqual(await call("list_posts"), [ownerDraft]);
  assert.deepEqual(await call("list_accounts"), []);
  assert.deepEqual(await call("list_rules"), []);
  assert.deepEqual(deliveries(), []);
});

test("beta operator revokes and replaces codes, recovery signs out every device and preserves drafts", async (t) => {
  const a = await open(t);
  const b = await open(t);
  const recovery = await open(t);
  const sql = postgres(target.href);
  t.after(() => sql.end());
  const email = "recover@example.test";
  const password = secret();
  const replacement = secret();
  const workspace = "Writer's room";
  const heading = (page) => page.getByRole("heading", { name: workspace }).waitFor();
  async function enroll(page, code) {
    await page.goto(base + "/beta", { waitUntil: "networkidle" });
    await page.getByLabel("Invited email").fill(email);
    await page.getByLabel("Workspace name").fill(workspace);
    await page.getByLabel("Invite code").fill(code);
    await page.getByLabel("New password").fill(password);
    await click(page, "Create workspace");
  }
  async function signIn(page, value) {
    await page.goto(base + "/beta", { waitUntil: "networkidle" });
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(value);
    await click(page, "Sign in");
  }
  async function reset(code) {
    await recovery.goto(base + "/beta", { waitUntil: "networkidle" });
    await recovery.getByText("Reset your password", { exact: true }).click();
    await recovery.getByLabel("Registered email").fill(email);
    await recovery.getByLabel("Recovery code").fill(code);
    await recovery.getByLabel("Replacement password").fill(replacement);
    await click(recovery, "Reset password");
  }
  const rejected = (page, text) => page.getByRole("alert").filter({ hasText: text }).waitFor();
  const revoked = manageBetaCode(email);
  assert.equal(manageBetaCode(email, "--revoke"), "Revoked 1 pending code.");
  assert.equal(manageBetaCode(email, "--revoke"), "Revoked 0 pending codes.");
  await enroll(a, revoked);
  await rejected(a, "Could not create");
  const expired = manageBetaCode(email);
  await sql`update beta_codes set expires_at = now() - interval '1 minute' where email = ${email}`;
  await enroll(a, expired);
  await rejected(a, "Could not create");
  assert.equal((await sql`select id from beta_workspaces`).length, 0);
  const invite = manageBetaCode(email);
  await enroll(a, invite);
  await heading(a);
  await enroll(b, invite);
  await rejected(b, "Could not create");
  assert.equal((await sql`select id from beta_workspaces`).length, 1);
  assert.equal((await sql`select email from beta_codes`).length, 0);
  await a.getByLabel("Caption").fill("Keep my draft");
  await click(a, "Save draft");
  await a.getByText("Keep my draft", { exact: true }).waitFor();
  await signIn(b, password);
  await heading(b);
  assert.equal((await sql`select user_id from beta_sessions`).length, 2);

  const previous = manageBetaCode(email, "--reset");
  const current = manageBetaCode(email, "--reset");
  await reset(previous);
  await rejected(recovery, "Could not reset");
  await reset(current);
  await recovery.getByRole("status").filter({ hasText: "Password reset" }).waitFor();
  assert.equal((await sql`select email from beta_codes`).length, 0);
  assert.equal((await sql`select user_id from beta_sessions`).length, 0);
  await a.reload();
  await a.getByText(/Your session ended/).waitFor();
  await b.getByLabel("Caption").fill("Stale text");
  await click(b, "Save draft");
  await rejected(b, "Your session changed");
  await signIn(a, password);
  await rejected(a, "Could not sign in");
  assert.equal(await a.getByText(/Your session ended/).count(), 0);
  await signIn(a, replacement);
  await heading(a);
  await a.getByText("Keep my draft", { exact: true }).waitFor();
  assert.equal(await a.getByRole("listitem").count(), 1);

  await sql`update beta_sessions set expires_at = now() - interval '1 minute'`;
  await a.reload();
  await a.getByText(/Your session ended/).waitFor();
  await click(a, "Dismiss");
  await a.getByText(/Your session ended/).waitFor({ state: "hidden" });
  assert.equal((await a.context().cookies()).some((entry) => entry.name === "postdock_beta"), false);
  await a.getByRole("heading", { name: "Sign in" }).waitFor();
});

test("beta route is unavailable when the invite secret is unset", async () => {
  await stop();
  try {
    await start({ POSTDOCK_BETA_INVITE_SECRET: "" });
    assert.equal((await fetch(base + "/beta")).status, 404);
  } finally {
    await stop();
    await start();
  }
});

const flowFixtures = {
  open, login, navigate, connect, click, field, pick, call, webhook, event,
  deliveries, stop, start, eventually, base, environment, secret,
};
registerA04(flowFixtures);
registerA05(flowFixtures);
registerA06(flowFixtures);
registerA09(flowFixtures);
registerA07(flowFixtures);
registerA13(flowFixtures);
registerA12(flowFixtures);
registerA15(flowFixtures);
registerA21(flowFixtures);
registerA11(flowFixtures);
registerA22(flowFixtures);
registerA19(flowFixtures);
registerA18(flowFixtures);
registerA16(flowFixtures);
registerA14(flowFixtures);
registerA20(flowFixtures);
registerA23(flowFixtures);
registerA27(flowFixtures);
registerSocialChannels(flowFixtures);
registerSocialAuth({...flowFixtures, authorize});
registerA17(flowFixtures);
registerA26(flowFixtures);
registerA25(flowFixtures);
registerA24(flowFixtures);

test("composer switches between YouTube visibility and Reddit community fields", async (t) => {
  const page = await open(t);
  await login(page);
  await click(page, "New post");
  const dialog = page.getByRole("dialog");
  await click(dialog, "YouTube");
  await dialog.getByLabel("Video title").fill("Weekly update");
  await dialog.getByRole("combobox", {name: "Visibility"}).waitFor();
  await click(dialog, "Reddit");
  await dialog.getByLabel("Subreddit").fill("postdock");
  assert.equal(await dialog.getByLabel("Video title").count(), 0);
  await click(dialog, "Bluesky");
  await click(dialog, "Carousel");
  const urls = dialog.getByLabel("Carousel slides");
  const first = "https://example.com/first.jpg", second = "https://example.com/second.jpg";
  await urls.fill([first, second].join("\n"));
  await dialog.getByLabel("Image 1 description").fill("First photo");
  await dialog.getByLabel("Image 2 description").fill("Second photo");
  await urls.fill([second, first].join("\n"));
  assert.equal(await dialog.getByLabel("Image 1 description").inputValue(), "Second photo");
  await urls.fill(first);
  assert.equal(await dialog.getByLabel("Image 1 description").inputValue(), "First photo");
});
