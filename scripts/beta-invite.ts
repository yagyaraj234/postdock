import "dotenv/config";
import { eq, sql } from "drizzle-orm";
import { betaCodeHash, betaEmail, betaInviteEmail, betaSecret, sessionToken } from "../lib/beta-credentials";
import { validatePilot } from "../lib/pilot";
import { betaCodes, betaUsers } from "../lib/schema";

async function run() {
  const [address, option, ...extra] = process.argv.slice(2);
  const email = betaInviteEmail(address ?? "");
  const secret = betaSecret();
  if (!email || !secret || !betaEmail(process.env.OWNER_EMAIL ?? "") || !process.env.DATABASE_URL ||
      extra.length || (option !== undefined && option !== "--reset" && option !== "--revoke")) {
    console.error("Set DATABASE_URL, OWNER_EMAIL and POSTDOCK_BETA_INVITE_SECRET. Supply a non-owner email and optionally --reset or --revoke.");
    process.exitCode = 1;
    return;
  }
  validatePilot();
  const { db } = await import("../lib/db");
  try {
    if (option === "--revoke") {
      const deleted = await db.delete(betaCodes).where(eq(betaCodes.email, email));
      console.log(deleted.count ? "Revoked 1 pending code." : "Revoked 0 pending codes.");
      return;
    }

    const purpose = option === "--reset" ? "reset" : "invite";
    const [user] = await db.select({ id: betaUsers.id }).from(betaUsers).where(eq(betaUsers.email, email));
    if (Boolean(user) !== (purpose === "reset")) {
      console.error(user ? "Already enrolled. Verify the creator before issuing a reset." : "No beta account to recover.");
      process.exitCode = 1;
      return;
    }

    const code = sessionToken();
    const record = {
      email, purpose, userId: user?.id ?? null,
      codeHash: betaCodeHash(secret, purpose, email, code),
      expiresAt: purpose === "reset"
        ? sql`clock_timestamp() + interval '15 minutes'`
        : sql`clock_timestamp() + interval '48 hours'`,
    } as const;
    await db.insert(betaCodes).values(record).onConflictDoUpdate({ target: betaCodes.email, set: record });
    console.log(code);
  } finally {
    await db.$client.end();
  }
}

run().catch(() => {
  console.error("Could not manage the beta code. Check the beta database and migrations.");
  process.exitCode = 1;
});
