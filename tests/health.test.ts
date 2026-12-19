import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Accounts, Automations } from "../app/collections";
import { sendAlert } from "../lib/health-alert";
import { seal } from "../lib/security";
import type { Account, Rule } from "../lib/schema";

test("renewal warnings preserve usable access and expired rules no longer show as active", () => {
  const account: Account = {
    id: "a", channel: "instagram", name: "@studio", externalId: "101",
    connected: true, expiresAt: null, refreshFailedAt: new Date(), grantedScope: null,
  };
  const rule: Rule = {
    id: "r", accountId: account.id, enabled: true, keyword: "*", reply: "Hi",
    dm: null, mediaId: null, trigger: null, publicReplies: null, revision: 1, createdAt: new Date(),
  };
  const props = { accounts: [account], remove: () => {} };
  const settings = renderToStaticMarkup(createElement(Accounts, { ...props, connect: () => {} }));
  assert.match(settings, /Renewal failed/);
  assert.match(settings, /Reconnect/);
  const status = () => renderToStaticMarkup(createElement(Automations, { ...props, rules: [rule] }));
  assert.match(status(), /Active · Renewal failed/);
  account.expiresAt = new Date(0);
  assert.match(status(), /Reconnect required/);
  rule.enabled = false;
  assert.match(status(), /Paused/);
  rule.enabled = true;
  props.accounts.length = 0;
  assert.match(status(), /Account unavailable/);
});

test("a refresh failure alerts once, keeps credentials private and clears on renewal", async (t) => {
  process.env.DATABASE_URL = "postgres://localhost/postdock_test";
  process.env.TELEGRAM_ALERT_BOT_TOKEN = "91001:test";
  process.env.TELEGRAM_ALERT_CHAT_ID = "91001";
  process.env.ACCOUNT_KEY = "e".repeat(64);
  const { db } = await import("../lib/db");
  const { refreshAccounts } = await import("../lib/refresh");
  const token = seal("test-credential", "instagram:101");
  const profile = {
    id: "profile-a", channel: "instagram", externalId: "101", token,
    refreshFailedAt: null as Date | null,
  };
  t.mock.method(db, "select", () => ({ from: () => ({ where: () => [profile] }) }));
  t.mock.method(db, "update", () => ({
    set: (changes: Partial<typeof profile>) => ({
      where: () => {
        Object.assign(profile, changes);
        return { returning: async () => [{ id: profile.id }] };
      },
    }),
  }));
  t.mock.method(console, "warn", () => {});
  const alerts: string[] = [];
  let renew = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.includes("/sendMessage")) {
      alerts.push(JSON.parse(String(init.body)).text);
      return Response.json({ result: { message_id: 1 } });
    }
    return renew
      ? Response.json({ access_token: "fresh-credential", expires_in: 3600 })
      : Response.json({}, { status: 401 });
  });
  await refreshAccounts();
  await refreshAccounts();
  assert.ok(profile.refreshFailedAt instanceof Date);
  assert.equal(profile.token, token);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /profile-a/);
  assert.doesNotMatch(alerts[0], /test-credential|91001/);
  renew = true;
  await refreshAccounts();
  assert.equal(profile.refreshFailedAt, null);
  assert.notEqual(profile.token, token);
  assert.equal(alerts.length, 1);
});

test("alerts never send to groups and a failed alert cannot interrupt delivery", async (t) => {
  process.env.TELEGRAM_ALERT_BOT_TOKEN = "91001:test";
  process.env.TELEGRAM_ALERT_CHAT_ID = "-123";
  const warn = t.mock.method(console, "warn", () => {});
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 403 }));
  await sendAlert("failure", "account a");
  assert.equal(request.mock.callCount(), 0);
  process.env.TELEGRAM_ALERT_CHAT_ID = "91001";
  await sendAlert("failure", "account a");
  assert.equal(request.mock.callCount(), 1);
  assert.equal(warn.mock.callCount(), 2);
});

test("concurrent checks renew a rotating short-lived social grant once", async (t) => {
  process.env.DATABASE_URL = "postgres://localhost/postdock_test";
  process.env.ACCOUNT_KEY = "e".repeat(64);
  const { db } = await import("../lib/db");
  const { refreshAccounts } = await import("../lib/refresh");
  const { credentialIdentity } = await import("../lib/security");
  const identity = credentialIdentity("youtube", "channel-a");
  const profile = { id: "channel-a", channel: "youtube", externalId: "channel-a",
    token: seal("expiring-token", identity.access), refreshToken: seal("refresh-token", identity.refresh),
    expiresAt: new Date(Date.now() + 30000), refreshFailedAt: null };
  t.mock.method(db, "select", () => ({ from: () => ({ where: () => [profile] }) }));
  t.mock.method(db, "update", () => ({set: () => ({where: async () => []})}));
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ access_token: "renewed-token", expires_in: 3600 }));
  await Promise.all([refreshAccounts(), refreshAccounts()]);
  assert.equal(request.mock.callCount(), 1);
});
