import { and, eq, isNotNull, isNull, lte, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { api } from "./providers";
import { accounts } from "./schema";
import { credentialIdentity, open, seal } from "./security";

const refreshed = z.object({
  access_token: z.string().min(8).max(8192).regex(/^\S+$/),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1).optional(),
});

async function renew(account: typeof accounts.$inferSelect) {
  const { channel, externalId, token, refreshToken, expiresAt } = account;
  if (!token || channel === "telegram") return;
  const identity = credentialIdentity(channel, externalId);
  let response;
  if (channel === "linkedin") {
    const { LINKEDIN_APP_ID: client_id, LINKEDIN_APP_SECRET: client_secret } = process.env;
    if (!refreshToken || !client_id || !client_secret) return;
    response = await api("https://www.linkedin.com/oauth/v2/accessToken", undefined, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id,
        client_secret,
        refresh_token: open(refreshToken, identity.refresh),
      }),
    });
  } else {
    if (expiresAt && expiresAt <= new Date()) return;
    const ig = channel === "instagram";
    const url = new URL(
      "/refresh_access_token",
      ig ? "https://graph.instagram.com" : "https://graph.threads.net",
    );
    url.search = new URLSearchParams({
      grant_type: ig ? "ig_refresh_token" : "th_refresh_token",
      access_token: open(token, identity.access),
    }).toString();
    response = await api(url.href);
  }
  const data = refreshed.parse(response);
  // A reconnect or disconnect during the provider call owns the newer credentials.
  await db
    .update(accounts)
    .set({
      token: seal(data.access_token, identity.access),
      refreshToken:
        channel === "linkedin" && data.refresh_token
          ? seal(data.refresh_token, identity.refresh)
          : refreshToken,
      expiresAt: new Date(Date.now() + data.expires_in * 1000),
    })
    .where(and(eq(accounts.id, account.id), eq(accounts.token, token)));
}

export async function refreshAccounts() {
  const cutoff = new Date(Date.now() + 7 * 86400_000);
  const due = await db
    .select()
    .from(accounts)
    .where(
      and(
        isNotNull(accounts.token),
        or(isNull(accounts.expiresAt), lte(accounts.expiresAt, cutoff)),
      ),
    );
  await Promise.all(
    due.map(async (account) => {
      try {
        await renew(account);
      } catch {
        console.warn(
          "Credential refresh failed for account %s. Existing token retained.",
          account.id,
        );
      }
    }),
  );
}
