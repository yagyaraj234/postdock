import assert from "node:assert/strict";
import test from "node:test";
import { authRequestIp } from "../lib/auth-ip";

test("forwarded auth IPs require an explicitly trusted proxy chain", async (t) => {
  const env = process.env as Record<string, string | undefined>;
  const previousEnvironment = env.NODE_ENV;
  const previousProxies = env.AUTH_TRUSTED_PROXIES;
  env.NODE_ENV = "production";
  t.after(() => {
    if (previousEnvironment === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = previousEnvironment;
    if (previousProxies === undefined) delete env.AUTH_TRUSTED_PROXIES;
    else env.AUTH_TRUSTED_PROXIES = previousProxies;
  });

  delete env.AUTH_TRUSTED_PROXIES;
  assert.equal(
    authRequestIp(new Headers({ "x-forwarded-for": "203.0.113.5" })),
    "unresolved",
  );

  env.AUTH_TRUSTED_PROXIES = "192.0.2.10";
  assert.equal(
    authRequestIp(new Headers({ "x-forwarded-for": "203.0.113.5, 192.0.2.10" })),
    "203.0.113.5",
  );
  assert.equal(
    authRequestIp(new Headers({ "x-forwarded-for": "198.51.100.8, 203.0.113.5, 192.0.2.10" })),
    "203.0.113.5",
  );
});
