import { createHmac } from "node:crypto";
import { lt, sql } from "drizzle-orm";
import { db } from "./db";
import { authEmailLimits } from "./schema";

export class AuthRateLimitError extends Error {
  constructor(readonly retryAfter: number) {
    super(`Too many attempts. Try again in ${retryAfter} seconds.`);
    this.name = "AuthRateLimitError";
  }
}

export type AuthLimitAction = "sign-up" | "sign-in" | "reset-request" | "verification-request";

/**
 * Fixed-window auth limiting. Only an HMAC of action + dimension + normalized
 * identifier + window is stored; raw email addresses and IPs never enter this
 * table or logs. The SQL table keeps its original name for migration stability.
 */
async function consumeAuthIdentifierLimit(
  action: AuthLimitAction,
  dimension: "email" | "ip",
  rawIdentifier: string,
  windowSeconds: number,
  max: number,
) {
  const secret = process.env.BETTER_AUTH_SECRET || process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw Error("Auth rate limiting requires a 32+ character secret.");
  const windowMs = windowSeconds * 1000;
  const startedMs = Math.floor(Date.now() / windowMs) * windowMs;
  const windowStart = new Date(startedMs);
  const identifier = rawIdentifier.trim().toLowerCase().slice(0, 320);
  const key = createHmac("sha256", secret)
    .update(JSON.stringify([action, dimension, identifier, startedMs]))
    .digest("hex");
  const [usage] = await db.insert(authEmailLimits).values({
    key,
    count: 1,
    windowStart,
  }).onConflictDoUpdate({
    target: authEmailLimits.key,
    set: { count: sql`${authEmailLimits.count} + 1` },
  }).returning({ count: authEmailLimits.count });

  // A new key is a convenient periodic cleanup point. Twenty-four hours
  // retains every launch window while bounding table growth.
  if (usage.count === 1) {
    await db.delete(authEmailLimits)
      .where(lt(authEmailLimits.windowStart, new Date(Date.now() - 86400_000)));
  }
  if (usage.count > max) {
    const retryAfter = Math.max(1, Math.ceil((startedMs + windowMs - Date.now()) / 1000));
    throw new AuthRateLimitError(retryAfter);
  }
}

export async function consumeAuthEmailLimit(
  action: AuthLimitAction,
  rawEmail: string,
  windowSeconds: number,
  max: number,
) {
  const email = rawEmail.trim().toLowerCase().slice(0, 320);
  return consumeAuthIdentifierLimit(action, "email", email, windowSeconds, max);
}

export async function consumeAuthIpLimit(
  action: AuthLimitAction,
  rawIp: string,
  windowSeconds: number,
  max: number,
) {
  return consumeAuthIdentifierLimit(action, "ip", rawIp, windowSeconds, max);
}
