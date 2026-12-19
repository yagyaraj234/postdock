import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { db } from "./db";
import { appOrigin } from "./origin";
import {
  authAccounts,
  authRateLimits,
  authSessions,
  authUsers,
  authVerifications,
} from "./schema";
import { sendPasswordResetEmail, sendVerificationEmail } from "./auth-email";
import {
  publicSignupEnabled,
  PUBLIC_SIGNUP_PRIVACY_VERSION,
  PUBLIC_SIGNUP_TERMS_VERSION,
} from "./public-signup";
export { PUBLIC_SIGNUP_PRIVACY_VERSION, PUBLIC_SIGNUP_TERMS_VERSION } from "./public-signup";
import { authIpAddressOptions } from "./auth-ip";
import { recordAuthEmailDeliveryFailure } from "./auth-email-delivery";

// Standalone Better Auth foundation. The schema tables (lib/schema.ts) use
// singular SQL names ("user", "session", "account", "verification",
// "rate_limit") so the credential "account" table never collides with the
// existing plural social "accounts" table. The adapter mapping below keys
// each table by its Better Auth model name.
//
// Required environment:
// - APP_URL: canonical origin (validated at startup); derives baseURL and
//   secure cookies. If absent/invalid, Better Auth derives the base URL from
//   each request and falls back to production cookie defaults.
// - BETTER_AUTH_SECRET: 32+ chars. During migration only, SESSION_SECRET is
//   accepted as a fallback so existing owner deployments keep working.
// - DATABASE_URL: Postgres connection used by lib/db.ts.
// - RESEND_API_KEY / AUTH_EMAIL_FROM / AUTH_EMAIL_REPLY_TO / OWNER_EMAIL:
//   read lazily by lib/auth-email.ts only when an email is sent.

const origin = appOrigin(process.env.APP_URL ?? "");

const SESSION_EXPIRES_IN = 60 * 60 * 24 * 30; // 30 days, rolling
const SESSION_UPDATE_AGE = 60 * 60 * 24; // refresh at most once per day
const SESSION_FRESH_AGE = 60 * 15; // 15 minutes for sensitive operations
const SESSION_ABSOLUTE_CAP = 60 * 60 * 24 * 90; // 90 days from creation, hard stop
const VERIFICATION_EXPIRES_IN = 60 * 60 * 24; // 24 hours
const RESET_TOKEN_EXPIRES_IN = 1800; // 30 minutes

function absoluteCap(createdAt: Date): number {
  return createdAt.getTime() + SESSION_ABSOLUTE_CAP * 1000;
}

type UserRecord = Record<string, unknown>;

/**
 * True when a user row carries a complete public-signup acceptance as
 * recorded by beforeUserCreate. Migration-created users never have it, and
 * Better Auth's synthetic existing-email signup responses never create a
 * row, so they can never satisfy this predicate.
 */
export function hasRecordedPublicAcceptance(user: UserRecord): boolean {
  return (
    user.ageConfirmed === true &&
    user.termsVersion === PUBLIC_SIGNUP_TERMS_VERSION &&
    user.privacyVersion === PUBLIC_SIGNUP_PRIVACY_VERSION &&
    user.termsAcceptedAt !== null &&
    user.termsAcceptedAt !== undefined
  );
}

/**
 * databaseHooks.user.create.before. While public signup is enabled, every
 * user creation must carry a 13+ self-attestation (ageConfirmed === true)
 * and acceptance of the current terms and privacy versions; missing,
 * wrong-typed, or outdated input is rejected with a 400 APIError before any
 * row is written. While the flag is off, creations (migration, owner
 * tooling) bypass these fields entirely. The acceptance timestamp is always
 * written server-side here; clients can neither submit it (additionalFields
 * input: false) nor read it back (returned: false).
 */
export async function beforeUserCreate(
  user: UserRecord,
  _context: unknown,
): Promise<{ data: Record<string, unknown> } | void> {
  if (!publicSignupEnabled()) return;
  if (
    user.ageConfirmed !== true ||
    user.termsVersion !== PUBLIC_SIGNUP_TERMS_VERSION ||
    user.privacyVersion !== PUBLIC_SIGNUP_PRIVACY_VERSION
  ) {
    throw new APIError("BAD_REQUEST", {
      code: "PUBLIC_SIGNUP_ACCEPTANCE_REQUIRED",
      message:
        "Public signup requires 13+ age confirmation and acceptance of the current terms and privacy policy.",
    });
  }
  return { data: { termsAcceptedAt: new Date() } };
}

/**
 * databaseHooks.user.create.after. Provisions exactly one personal workspace,
 * and only for actual public creation: beforeUserCreate records acceptance
 * exactly then, and this hook requires it. Migration-created users (flag
 * off) bypass acceptance, and synthetic existing-email signup responses
 * never reach this hook because they create no row.
 */
export async function afterUserCreate(
  user: { id: string; name: string; email: string } & UserRecord,
): Promise<void> {
  if (!publicSignupEnabled()) return;
  if (!hasRecordedPublicAcceptance(user))
    throw Error("Public signup acceptance was not recorded; workspace provisioning stopped.");
  const { createWorkspace } = await import("./workspace");
  await createWorkspace(user.name, { userId: user.id, email: user.email });
}

export const auth = betterAuth({
  appName: "Postdock",
  baseURL: origin?.origin,
  // Reuse the existing owner session secret during the phased migration.
  // BETTER_AUTH_SECRET can replace it independently before legacy auth retires.
  secret: process.env.BETTER_AUTH_SECRET || process.env.SESSION_SECRET,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: authUsers,
      session: authSessions,
      account: authAccounts,
      verification: authVerifications,
      rateLimit: authRateLimits,
    },
    transaction: true,
  }),
  user: {
    // Public-signup acceptance columns (nullable in lib/schema.ts). Clients
    // may submit ageConfirmed, termsVersion and privacyVersion (input: true)
    // but never termsAcceptedAt: Better Auth rejects client-supplied values
    // for input: false fields with a 400 before the create hook runs. None of
    // the four fields are returned in any user response (returned: false),
    // which also keeps synthetic existing-email signup responses
    // indistinguishable from real ones. required is false so that
    // migration-created users bypass the fields while the public flag is
    // off; enforcement while the flag is on lives in beforeUserCreate.
    additionalFields: {
      ageConfirmed: { type: "boolean", required: false, input: true, returned: false },
      termsVersion: { type: "string", required: false, input: true, returned: false },
      privacyVersion: { type: "string", required: false, input: true, returned: false },
      termsAcceptedAt: { type: "date", required: false, input: false, returned: false },
    },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 12,
    maxPasswordLength: 256,
    requireEmailVerification: true,
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: RESET_TOKEN_EXPIRES_IN,
    onPasswordReset: async ({ user }) => {
      // Consuming the emailed reset token proves access to this address. This
      // also lets migrated beta users sign in after their only recovery flow.
      await db.update(authUsers).set({ emailVerified: true, updatedAt: new Date() })
        .where(eq(authUsers.id, user.id));
    },
    sendResetPassword: async ({ user, url }) => {
      try {
        await sendPasswordResetEmail({
          to: user.email,
          url,
          expiresInSeconds: RESET_TOKEN_EXPIRES_IN,
        });
      } catch (error) {
        recordAuthEmailDeliveryFailure();
        throw error;
      }
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    expiresIn: VERIFICATION_EXPIRES_IN,
    sendVerificationEmail: async ({ user, url }) => {
      // Workspace migration provisions membership before sending beta recovery.
      // Suppress only the automatic sign-up message during that maintenance run.
      if (process.env.AUTH_MIGRATION_MODE === "1") return;
      try {
        await sendVerificationEmail({
          to: user.email,
          url,
          expiresInSeconds: VERIFICATION_EXPIRES_IN,
        });
      } catch (error) {
        recordAuthEmailDeliveryFailure();
        throw error;
      }
    },
  },
  session: {
    expiresIn: SESSION_EXPIRES_IN,
    updateAge: SESSION_UPDATE_AGE,
    freshAge: SESSION_FRESH_AGE,
    // Database-backed sessions only. No stateless cookie cache: every
    // request validates against the session table so revocation is immediate.
    cookieCache: { enabled: false },
  },
  rateLimit: {
    enabled: true,
    // Persist counters in Postgres (the rate_limit table) so limits survive
    // restarts and hold across serverless instances.
    storage: "database",
    customRules: {
      // Paths are relative to the /api/auth base path.
      //
      // Better Auth builds rate limit keys as "<ip>|<path>" only. Per-email
      // thresholds and the shared HTTP/server-action sign-in IP counter are
      // enforced separately by lib/auth-rate-limit.ts.
      "/sign-up/email": { window: 3600, max: 5 }, // 5 per IP per hour
      "/sign-in/email": { window: 900, max: 20 }, // 20 per IP per 15 minutes
    },
  },
  advanced: {
    // Secure cookies derive from the canonical APP_URL protocol. Left
    // unset when APP_URL is invalid so Better Auth keeps its own
    // baseURL/production fallback instead of forcing insecure cookies.
    ...(origin ? { useSecureCookies: origin.protocol === "https:" } : {}),
    ipAddress: authIpAddressOptions(),
  },
  databaseHooks: {
    user: {
      create: {
        before: beforeUserCreate,
        after: afterUserCreate,
      },
      update: {
        before: async (user) => {
          if (user.name === undefined) return;
          if (typeof user.name !== "string" || !user.name.trim() || user.name.trim().length > 80) {
            throw new APIError("BAD_REQUEST", { message: "Display name must contain 1–80 characters." });
          }
          return { data: { name: user.name.trim() } };
        },
      },
    },
    session: {
      create: {
        // Clamp so a session can never be issued beyond the 90-day absolute
        // cap, regardless of the rolling expiresIn.
        before: async (session) => {
          const createdAt = new Date(session.createdAt);
          const expiresAt = new Date(session.expiresAt);
          const cap = absoluteCap(createdAt);
          if (expiresAt.getTime() > cap) {
            return { data: { expiresAt: new Date(cap) } };
          }
        },
      },
      update: {
        // Rolling refreshes must not extend a session past 90 days from its
        // creation. Better Auth stores the fetched session on the endpoint
        // context before refreshing it in /get-session, which is where
        // createdAt comes from. If a future code path refreshes a session
        // without that context, the update is allowed (the create-time clamp
        // and expiresIn still bound it); that assumption is documented here
        // rather than silently claimed.
        before: async (session, context) => {
          const current = context?.context.session?.session;
          if (!current?.createdAt) return;
          const cap = absoluteCap(new Date(current.createdAt));
          // Returning false aborts the refresh; the get-session route then
          // deletes the session cookie and answers 401.
          if (Date.now() >= cap) return false;
          if (session.expiresAt) {
            const expiresAt = new Date(session.expiresAt);
            if (expiresAt.getTime() > cap) {
              return { data: { expiresAt: new Date(cap) } };
            }
          }
        },
      },
    },
  },
  // nextCookies() must stay the last plugin so it can set cookies on
  // Server Component responses after every other plugin has run.
  plugins: [nextCookies()],
});
