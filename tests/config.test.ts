import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { register } from "../instrumentation";
import { validateConfig } from "../lib/security";

test("invalid runtime settings stop startup without disclosing values", async () => {
  const secret = () => randomBytes(32).toString("hex");
  const settings = {
    NEXT_RUNTIME: "nodejs",
    APP_URL: "https://postdock.example.test",
    DATABASE_URL: "postgres://127.0.0.1:1/postdock_test",
    OWNER_EMAIL: "owner@example.test",
    OWNER_PASSWORD: secret(),
    SESSION_SECRET: secret(),
    BETTER_AUTH_SECRET: secret(),
    PUBLIC_SIGNUP_ENABLED: "0",
    AUTH_TRUSTED_PROXIES: "192.0.2.10",
    RESEND_API_KEY: "test-key",
    MCP_TOKEN: secret(),
    ACCOUNT_KEY: secret(),
  };
  Object.assign(process.env, settings);
  validateConfig();
  delete process.env.AUTH_TRUSTED_PROXIES;
  await assert.rejects(register(), /AUTH_TRUSTED_PROXIES/);
  Object.assign(process.env, settings);
  for (const [key, values] of Object.entries({
    APP_URL: ["", "https://user@example.test", "http://remote.test", "https://example.test/"],
    DATABASE_URL: [
      "",
      "https://example.test",
      "postgres:garbage",
      "postgresql:/db",
      "postgres://",
      "postgres://localhost:bad/db",
    ],
    OWNER_EMAIL: ["", "bad-address"],
    OWNER_PASSWORD: ["", secret().slice(0, 15)],
    SESSION_SECRET: ["", secret().slice(0, 31)],
    BETTER_AUTH_SECRET: [secret().slice(0, 31)],
    PUBLIC_SIGNUP_ENABLED: ["true", "yes"],
    MCP_TOKEN: ["", secret().slice(0, 31)],
    ACCOUNT_KEY: ["", "z".repeat(64), secret().slice(1)],
  })) {
    for (const value of values) {
      process.env[key] = value;
      await assert.rejects(register(), (e: Error) =>
        e.message.includes(key) && (!value || !e.message.includes(value)),
      );
    }
    Object.assign(process.env, settings);
  }
  process.env.APP_URL = "http://localhost:3467";
  process.env.DATABASE_URL = "postgresql://db.example.test/postdock?sslmode=require";
  validateConfig();
  delete process.env.BETTER_AUTH_SECRET;
  validateConfig();
  process.env.PUBLIC_SIGNUP_ENABLED = "1";
  process.env.RESEND_API_KEY = "";
  await assert.rejects(register(), /RESEND_API_KEY/);
  process.env.RESEND_API_KEY = "test-key";
  delete process.env.AUTH_TRUSTED_PROXIES;
  await assert.rejects(register(), /AUTH_TRUSTED_PROXIES/);
  process.env.AUTH_TRUSTED_PROXIES = "192.0.2.10";
  validateConfig();
});
