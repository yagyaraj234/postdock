import assert from "node:assert/strict";
import test from "node:test";

test("disabled public signup returns 404 no-store before Better Auth or the database", async (t) => {
  const keys = [
    "PUBLIC_SIGNUP_ENABLED",
    "DATABASE_URL",
    "BETTER_AUTH_SECRET",
    "SESSION_SECRET",
    "APP_URL",
    "RESEND_API_KEY",
  ] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of keys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.PUBLIC_SIGNUP_ENABLED = "0";
  process.env.DATABASE_URL = "postgres://127.0.0.1:1/postdock_test";
  process.env.BETTER_AUTH_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.SESSION_SECRET = process.env.BETTER_AUTH_SECRET;
  process.env.APP_URL = "http://localhost:3467";
  process.env.RESEND_API_KEY = "";
  const { POST } = await import("../app/api/auth/[...all]/route");
  const response = await POST(new Request("http://localhost:3467/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Route Test",
      email: "route@example.test",
      password: "dummy-password-123",
      ageConfirmed: true,
      termsVersion: "foundation-1",
      privacyVersion: "foundation-1",
    }),
  }));
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await response.text(), "");
});
