// Run manually after building and migrating an isolated postdock_pilot_test.
// Keep both synthetic workspaces and drafts for a subsequent restore check.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright-core";
import postgres from "postgres";

const { PILOT_TEST_DATABASE_URL: value, CHROME_PATH } = process.env;
const message = "Set PILOT_TEST_DATABASE_URL to a loopback postdock_pilot_test URL without parameters.";
assert.ok(CHROME_PATH, "Set CHROME_PATH to the Chromium executable.");
assert.ok(value && URL.canParse(value) && !/[?#]/.test(value), message);
const url = new URL(value);
assert.ok(["postgres:", "postgresql:"].includes(url.protocol) &&
  ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.pathname === "/postdock_pilot_test", message);
const sql = postgres(url.href, { max: 1 });
try {
  const [target] = await sql`select current_database() as name, host(inet_server_addr()) as host`;
  assert.ok(target.name === "postdock_pilot_test" && ["127.0.0.1", "::1"].includes(target.host), message);
} finally {
  await sql.end();
}

const base = "http://127.0.0.1:3491";
const secret = () => randomBytes(32).toString("hex");
const env = {
  PATH: process.env.PATH, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1",
  POSTDOCK_PILOT: "1", APP_URL: base, DATABASE_URL: url.href,
  OWNER_EMAIL: "owner@example.test", POSTDOCK_BETA_INVITE_SECRET: secret(),
};
const status = async (path, method = "GET") =>
  (await fetch(base + path, { method, redirect: "manual", signal: AbortSignal.timeout(4000) })).status;

async function join(browser) {
  const id = randomUUID();
  const email = id + "@example.test";
  const caption = "Private caption " + id;
  const invite = spawnSync(process.execPath, ["--import", "tsx", "scripts/beta-invite.ts", email],
    { env, encoding: "utf8", timeout: 15000 });
  assert.equal(invite.status, 0, "Pilot invite CLI failed.");
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(10000);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await page.goto(base + "/beta", { waitUntil: "networkidle" });
  await page.getByLabel("Invited email").fill(email);
  await page.getByLabel("Workspace name").fill(id);
  await page.getByLabel("Invite code").fill(invite.stdout.trim());
  await page.getByLabel("New password", { exact: true }).fill(secret());
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.getByRole("heading", { name: id }).waitFor();
  await page.getByLabel("Caption").fill(caption);
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.getByRole("listitem").filter({ hasText: caption }).waitFor();
  return { page, caption };
}

// Refuse to send credentials to an existing process on the test port.
const port = createServer().listen(3491, "127.0.0.1");
await once(port, "listening");
await new Promise((resolve) => port.close(resolve));
const server = spawn(process.execPath, [
  "--import", "./tests/e2e/provider.mjs", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3491",
], { env, stdio: "ignore" });
let browser;
try {
  const deadline = Date.now() + 30000;
  while (await status("/api/live").catch(() => 0) !== 204) {
    assert.ok(server.exitCode === null && Date.now() < deadline, "Pilot did not start.");
    await wait(200);
  }
  assert.equal(await status("/api/ready"), 204);
  for (const path of ["/", "/accounts", "/api/media", "/api/media/sample", "/api/scheduler", "/api/instagram", "/oauth/token", "/mcp"])
    assert.equal(await status(path), 404, path);
  for (const path of ["/api/media", "/mcp"]) assert.equal(await status(path, "POST"), 404, path);

  browser = await chromium.launch({ executablePath: CHROME_PATH });
  const a = await join(browser);
  const b = await join(browser);
  for (const [own, other] of [[a, b], [b, a]]) {
    await own.page.reload();
    await own.page.getByRole("listitem").filter({ hasText: own.caption }).waitFor();
    assert.equal(await own.page.getByRole("listitem").count(), 1);
    assert.equal(await own.page.getByText(other.caption).count(), 0);
  }
  assert.equal(await status("/api/ready"), 204);
  console.log("Pilot health, route isolation and two creators passed. Two synthetic drafts retained.");
} finally {
  if (server.exitCode === null && !server.signalCode) {
    const stopped = once(server, "exit");
    server.kill("SIGTERM");
    await stopped;
  }
  await browser?.close();
}
