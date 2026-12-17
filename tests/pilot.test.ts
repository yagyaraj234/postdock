import assert from "node:assert/strict";
import { test } from "node:test";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { register } from "../instrumentation";
import { validatePilot } from "../lib/pilot";
import { config, proxy } from "../proxy";
import { GET, POST } from "../app/api/media/route";

const pilot = {
  NODE_ENV: "test" as const,
  NEXT_RUNTIME: "nodejs",
  POSTDOCK_PILOT: "1",
  APP_URL: "http://127.0.0.1:3488",
  OWNER_EMAIL: "owner@example.test",
  DATABASE_URL: "postgresql://127.0.0.1:1/postdock_pilot_test",
  POSTDOCK_BETA_INVITE_SECRET: "12".repeat(32),
};

test("pilot startup skips the owner queue and rejects ambiguous settings", async (t) => {
  const previous = process.env;
  t.after(() => { process.env = previous; });
  process.env = { NODE_ENV: "test" };
  assert.equal(validatePilot(), false);
  process.env = { ...pilot };
  assert.equal(validatePilot(), true);
  await register();
  assert.equal("postdockQueue" in globalThis, false);
  process.env.DATABASE_URL = "postgresql://db.example.test/postdock_pilot?sslmode=require";
  assert.equal(validatePilot(), true);

  for (const [key, values] of Object.entries({
    POSTDOCK_PILOT: ["", "0", "true"],
    APP_URL: ["", "http://example.test", "https://postdock.yagyaraj.com"],
    OWNER_EMAIL: ["", "invalid"],
    POSTDOCK_BETA_INVITE_SECRET: ["", "invalid"],
    DATABASE_URL: ["", "postgresql://localhost/postdock_test", pilot.DATABASE_URL + "?dbname=other"],
  })) {
    for (const value of values) {
      process.env = { ...pilot, [key]: value };
      await assert.rejects(register(), new RegExp(key));
    }
  }
  for (const key of [
    "OWNER_PASSWORD", "SESSION_SECRET", "ACCOUNT_KEY", "MCP_TOKEN", "DIRECT_URL", "MEDIA_DIR",
    "STORAGE_BUCKET", "AWS_SECRET_ACCESS_KEY", "INSTAGRAM_APP_ID", "LINKEDIN_APP_SECRET",
    "THREADS_APP_SECRET", "TELEGRAM_ALERT_BOT_TOKEN",
  ]) {
    process.env = { ...pilot, [key]: "synthetic value" };
    assert.throws(validatePilot, (e: Error) => /Remove owner/.test(e.message) && !e.message.includes("synthetic value"));
  }
});

test("only the beta, health probes and static assets are available in pilot mode", async (t) => {
  const previous = process.env;
  t.after(() => { process.env = previous; });
  const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });
  const request = (path: string, method = "GET") => new NextRequest(pilot.APP_URL + path, { method });
  process.env = { ...pilot };
  for (const path of ["/beta", "/api/live", "/api/ready", "/icon.svg"]) {
    assert.equal(proxy(request(path)), undefined);
  }
  assert.equal(proxy(request("/beta", "POST")), undefined);
  assert.equal(matches("/_next/static/chunks/example.js"), false);
  assert.equal(matches("/api/media"), false);
  assert.equal((await GET(request("/api/media"))).status, 404);
  assert.equal((await POST(request("/api/media", "POST"))).status, 404);
  for (const path of ["/", "/accounts", "/api/media/sample", "/api/scheduler", "/api/instagram", "/mcp", "/oauth/token", "/beta/other"]) {
    assert.ok(matches(path), path);
    assert.equal(proxy(request(path))?.status, 404);
    assert.equal(proxy(request(path, "POST"))?.status, 404);
  }
  const { GET: ready } = await import("../app/api/ready/route");
  for (const flag of ["", "0", "true"]) {
    process.env.POSTDOCK_PILOT = flag;
    assert.equal(proxy(request("/beta"))?.status, 404);
    assert.equal((await GET(request("/api/media"))).status, 404);
    assert.equal((await POST(request("/api/media", "POST"))).status, 404);
    assert.equal((await ready()).status, 503);
    assert.equal("postdockQueue" in globalThis, false);
  }
  delete process.env.POSTDOCK_PILOT;
  assert.equal(proxy(request("/")), undefined);
  assert.equal(proxy(request("/mcp", "POST")), undefined);
});
