import assert from "node:assert/strict";
import test from "node:test";
import { publicSignupEnabled } from "../lib/public-signup";
import {
  authEmailFrom,
  authEmailReplyTo,
  sendPasswordResetEmail,
  sendVerificationEmail,
} from "../lib/auth-email";

// These tests mutate process.env directly and restore it afterwards. They
// never load .env files and never print environment values.

function stashEnv(keys: string[]): () => void {
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

test("public signup is disabled by default", (t) => {
  const restore = stashEnv(["PUBLIC_SIGNUP_ENABLED"]);
  t.after(restore);
  delete process.env.PUBLIC_SIGNUP_ENABLED;
  assert.equal(publicSignupEnabled(), false);
});

test("public signup is enabled only by the exact value 1", (t) => {
  const restore = stashEnv(["PUBLIC_SIGNUP_ENABLED"]);
  t.after(restore);
  process.env.PUBLIC_SIGNUP_ENABLED = "1";
  assert.equal(publicSignupEnabled(), true);
  for (const value of ["0", "true", "yes", "", "2", " 1", "1 "]) {
    process.env.PUBLIC_SIGNUP_ENABLED = value;
    assert.equal(publicSignupEnabled(), false, `value ${JSON.stringify(value)} must stay disabled`);
  }
});

test("auth email sender defaults to the Postdock mail subdomain", (t) => {
  const restore = stashEnv(["AUTH_EMAIL_FROM"]);
  t.after(restore);
  delete process.env.AUTH_EMAIL_FROM;
  assert.equal(authEmailFrom(), "postdock@mail.yagyaraj.com");
  process.env.AUTH_EMAIL_FROM = "sender@example.test";
  assert.equal(authEmailFrom(), "sender@example.test");
  process.env.AUTH_EMAIL_FROM = "   ";
  assert.equal(authEmailFrom(), "postdock@mail.yagyaraj.com");
});

test("auth email reply-to defaults to OWNER_EMAIL", (t) => {
  const restore = stashEnv(["AUTH_EMAIL_REPLY_TO", "OWNER_EMAIL"]);
  t.after(restore);
  delete process.env.AUTH_EMAIL_REPLY_TO;
  delete process.env.OWNER_EMAIL;
  assert.equal(authEmailReplyTo(), undefined);
  process.env.OWNER_EMAIL = "owner@example.test";
  assert.equal(authEmailReplyTo(), "owner@example.test");
  process.env.AUTH_EMAIL_REPLY_TO = "support@example.test";
  assert.equal(authEmailReplyTo(), "support@example.test");
});

test("sending fails only at send time when RESEND_API_KEY is missing", async (t) => {
  const restore = stashEnv(["RESEND_API_KEY"]);
  t.after(restore);
  delete process.env.RESEND_API_KEY;
  await assert.rejects(
    sendVerificationEmail({
      to: "user@example.test",
      url: "https://postdock.example.test/api/auth/verify-email?token=placeholder",
      expiresInSeconds: 86400,
    }),
    (error: Error) => error.message.includes("RESEND_API_KEY"),
  );
  await assert.rejects(
    sendPasswordResetEmail({
      to: "user@example.test",
      url: "https://postdock.example.test/api/auth/reset-password?token=placeholder",
      expiresInSeconds: 1800,
    }),
    (error: Error) => error.message.includes("RESEND_API_KEY"),
  );
});

test("auth email links must be HTTPS (loopback HTTP excepted)", async (t) => {
  const restore = stashEnv(["RESEND_API_KEY"]);
  t.after(restore);
  // A dummy key lets client construction succeed; the URL guard runs before
  // any network call, so no real send is ever attempted.
  process.env.RESEND_API_KEY = "test-key";
  await assert.rejects(
    sendVerificationEmail({
      to: "user@example.test",
      url: "http://remote.example.test/api/auth/verify-email?token=placeholder",
      expiresInSeconds: 86400,
    }),
    (error: Error) => error.message.includes("HTTPS"),
  );
  await assert.rejects(
    sendPasswordResetEmail({
      to: "user@example.test",
      url: "not-a-url",
      expiresInSeconds: 1800,
    }),
    (error: Error) => error.message.includes("absolute URL"),
  );
});

// --- Public-signup acceptance enforcement (lib/auth-server.ts) ---
//
// auth-server is imported lazily with dummy environment values so importing
// it never touches a real database, secret, or .env file. Better Auth connects
// lazily and sends no telemetry unless explicitly enabled, so importing the
// module and awaiting auth.$context performs no network or database I/O.

type AuthServerModule = typeof import("../lib/auth-server");
let authServerPromise: Promise<AuthServerModule> | undefined;

function loadAuthServer(): Promise<AuthServerModule> {
  process.env.DATABASE_URL = "postgres://127.0.0.1:1/build";
  process.env.BETTER_AUTH_SECRET =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.APP_URL = "https://postdock.example.test";
  authServerPromise ??= import("../lib/auth-server");
  return authServerPromise;
}

test("auth config declares acceptance fields with strict input/returned flags", async () => {
  const { auth } = await loadAuthServer();
  const ctx = await auth.$context;
  const fields = ctx.options.user?.additionalFields ?? {};
  assert.deepEqual(Object.keys(fields).sort(), [
    "ageConfirmed",
    "privacyVersion",
    "termsAcceptedAt",
    "termsVersion",
  ]);
  // Clients can submit the three attestation values...
  for (const key of ["ageConfirmed", "termsVersion", "privacyVersion"] as const) {
    assert.equal(fields[key]?.input, true, `${key} must accept client input`);
  }
  // ...but never the server-side timestamp.
  assert.equal(fields.termsAcceptedAt?.input, false);
  // Nothing is read back in user responses, and nothing is statically
  // required so migration creations bypass the fields while the flag is off.
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    assert.equal(fields[key]?.returned, false, `${key} must not be returned`);
    assert.equal(fields[key]?.required, false, `${key} must stay optional for migration`);
  }
});

test("user create before hook bypasses acceptance while public signup is off", async (t) => {
  const restore = stashEnv(["PUBLIC_SIGNUP_ENABLED"]);
  t.after(restore);
  const { beforeUserCreate } = await loadAuthServer();
  delete process.env.PUBLIC_SIGNUP_ENABLED;
  // Migration-style creation with no acceptance fields at all.
  const result = await beforeUserCreate({ email: "migrate@example.test", name: "Migration" }, null);
  assert.equal(result, undefined);
});

test("user create before hook rejects missing or invalid acceptance with a 400", async (t) => {
  const restore = stashEnv(["PUBLIC_SIGNUP_ENABLED"]);
  t.after(restore);
  const { beforeUserCreate, PUBLIC_SIGNUP_TERMS_VERSION, PUBLIC_SIGNUP_PRIVACY_VERSION } =
    await loadAuthServer();
  process.env.PUBLIC_SIGNUP_ENABLED = "1";
  const cases: Record<string, unknown>[] = [
    {},
    { ageConfirmed: true },
    { ageConfirmed: false, termsVersion: PUBLIC_SIGNUP_TERMS_VERSION, privacyVersion: PUBLIC_SIGNUP_PRIVACY_VERSION },
    { ageConfirmed: "true", termsVersion: PUBLIC_SIGNUP_TERMS_VERSION, privacyVersion: PUBLIC_SIGNUP_PRIVACY_VERSION },
    { ageConfirmed: true, termsVersion: "outdated-1", privacyVersion: PUBLIC_SIGNUP_PRIVACY_VERSION },
    { ageConfirmed: true, termsVersion: PUBLIC_SIGNUP_TERMS_VERSION, privacyVersion: "outdated-1" },
    { ageConfirmed: true, termsVersion: PUBLIC_SIGNUP_TERMS_VERSION },
  ];
  for (const input of cases) {
    await assert.rejects(beforeUserCreate(input, null), (error: unknown) => {
      const apiError = error as { name?: string; statusCode?: number; body?: { code?: string } };
      assert.equal(apiError.name, "APIError");
      assert.equal(apiError.statusCode, 400);
      assert.equal(apiError.body?.code, "PUBLIC_SIGNUP_ACCEPTANCE_REQUIRED");
      return true;
    }, `input ${JSON.stringify(input)} must be rejected`);
  }
});

test("user create before hook stamps termsAcceptedAt server-side on valid acceptance", async (t) => {
  const restore = stashEnv(["PUBLIC_SIGNUP_ENABLED"]);
  t.after(restore);
  const { beforeUserCreate, PUBLIC_SIGNUP_TERMS_VERSION, PUBLIC_SIGNUP_PRIVACY_VERSION } =
    await loadAuthServer();
  process.env.PUBLIC_SIGNUP_ENABLED = "1";
  const before = Date.now();
  const result = await beforeUserCreate(
    {
      ageConfirmed: true,
      termsVersion: PUBLIC_SIGNUP_TERMS_VERSION,
      privacyVersion: PUBLIC_SIGNUP_PRIVACY_VERSION,
      // A client-supplied timestamp must be overridden, never trusted.
      termsAcceptedAt: new Date(0),
    },
    null,
  );
  assert.ok(result && "data" in result, "valid acceptance must return a data override");
  const acceptedAt = result.data.termsAcceptedAt;
  assert.ok(acceptedAt instanceof Date, "termsAcceptedAt must be a server Date");
  assert.ok(acceptedAt.getTime() >= before, "termsAcceptedAt must be stamped now, not client input");
  assert.ok(acceptedAt.getTime() <= Date.now());
});

test("acceptance predicate is true only for complete recorded acceptance", async () => {
  const { hasRecordedPublicAcceptance, PUBLIC_SIGNUP_TERMS_VERSION, PUBLIC_SIGNUP_PRIVACY_VERSION } =
    await loadAuthServer();
  const valid = {
    ageConfirmed: true,
    termsVersion: PUBLIC_SIGNUP_TERMS_VERSION,
    privacyVersion: PUBLIC_SIGNUP_PRIVACY_VERSION,
    termsAcceptedAt: new Date(),
  };
  assert.equal(hasRecordedPublicAcceptance(valid), true);
  assert.equal(hasRecordedPublicAcceptance({ ...valid, termsAcceptedAt: null }), false);
  assert.equal(hasRecordedPublicAcceptance({ ...valid, termsAcceptedAt: undefined }), false);
  assert.equal(hasRecordedPublicAcceptance({ ...valid, ageConfirmed: false }), false);
  assert.equal(hasRecordedPublicAcceptance({ ...valid, termsVersion: "outdated-1" }), false);
  assert.equal(hasRecordedPublicAcceptance({ ...valid, privacyVersion: "outdated-1" }), false);
  assert.equal(hasRecordedPublicAcceptance({}), false);
});

test("user create after hook fails closed without recorded acceptance", async (t) => {
  const restore = stashEnv(["PUBLIC_SIGNUP_ENABLED"]);
  t.after(restore);
  const { afterUserCreate, PUBLIC_SIGNUP_TERMS_VERSION, PUBLIC_SIGNUP_PRIVACY_VERSION } =
    await loadAuthServer();
  const base = { id: "user-1", name: "New User", email: "new@example.test" };
  // Flag on but no acceptance recorded: fail before importing ./workspace
  // or touching the database; signup must not silently lack a workspace.
  process.env.PUBLIC_SIGNUP_ENABLED = "1";
  await assert.rejects(afterUserCreate(base), /acceptance was not recorded/);
  await assert.rejects(afterUserCreate({
    ...base,
    ageConfirmed: true,
    termsVersion: PUBLIC_SIGNUP_TERMS_VERSION,
    privacyVersion: PUBLIC_SIGNUP_PRIVACY_VERSION,
  }), /acceptance was not recorded/);
  // Flag off (migration): bypasses even a fully accepted row.
  delete process.env.PUBLIC_SIGNUP_ENABLED;
  await afterUserCreate({
    ...base,
    ageConfirmed: true,
    termsVersion: PUBLIC_SIGNUP_TERMS_VERSION,
    privacyVersion: PUBLIC_SIGNUP_PRIVACY_VERSION,
    termsAcceptedAt: new Date(),
  });
});
