import { socialProvider } from "./social/registry";
import { and, eq, isNotNull, isNull, lte, or, inArray, notInArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { sendAlert } from "./health-alert";
import { api, linkedinTokenUrl } from "./providers";
import { accounts } from "./schema";
import { credentialIdentity, open, seal } from "./security";
import { getWorkspace, type WorkspaceContext } from "./workspace";
import { openWorkspaceCredential, sealWorkspaceCredential } from "./workspace-crypto";

const refreshed = z.object({
  access_token: z.string().min(8).max(8192).regex(/^\S+$/),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
});

async function renewLegacy(account: typeof accounts.$inferSelect) {
  const { channel, externalId, token, refreshToken, expiresAt } = account;
  if (!token || channel === "telegram") return;
  const identity = credentialIdentity(channel, externalId);
  let response;
  const provider = socialProvider(channel);
  if (provider) {
    if (!provider.refresh || !refreshToken) {
      if (expiresAt) throw Error("Reconnect required");
      return;
    }
    response = await provider.refresh(open(refreshToken, identity.refresh));
  } else if (channel === "linkedin") {
    const { LINKEDIN_APP_ID: client_id, LINKEDIN_APP_SECRET: client_secret } = process.env;
    if (!refreshToken && !expiresAt) return;
    if (!refreshToken || !client_id || !client_secret) throw Error("LinkedIn renewal unavailable");
    response = await api(linkedinTokenUrl, undefined, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id,
        client_secret,
        refresh_token: open(refreshToken, identity.refresh),
      }),
    });
  } else {
    if (expiresAt && expiresAt <= new Date()) throw Error("Account expired");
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
        (provider || channel === "linkedin") && data.refresh_token
          ? seal(data.refresh_token, identity.refresh)
          : refreshToken,
      expiresAt: new Date(Date.now() + data.expires_in * 1000),
      refreshFailedAt: null,
      grantedScope: data.scope,
    })
    .where(and(eq(accounts.id, account.id), eq(accounts.token, token)));
}

async function renewWorkspace(
  account: typeof accounts.$inferSelect,
  workspace: WorkspaceContext,
) {
  const { id, channel, externalId, token, refreshToken, expiresAt } = account;
  if (!token || channel === "telegram") return;
  const openCredential = (value: string, kind: "access" | "refresh" = "access") =>
    openWorkspaceCredential(workspace, id, channel, externalId, value, kind);
  const sealCredential = (value: string, kind: "access" | "refresh" = "access") =>
    sealWorkspaceCredential(workspace, id, channel, externalId, value, kind);
  let response;
  const provider = socialProvider(channel);
  if (provider) {
    if (!provider.refresh || !refreshToken) {
      if (expiresAt) throw Error("Reconnect required");
      return;
    }
    response = await provider.refresh(openCredential(refreshToken, "refresh"));
  } else if (channel === "linkedin") {
    const { LINKEDIN_APP_ID: client_id, LINKEDIN_APP_SECRET: client_secret } = process.env;
    if (!refreshToken && !expiresAt) return;
    if (!refreshToken || !client_id || !client_secret) throw Error("LinkedIn renewal unavailable");
    response = await api(linkedinTokenUrl, undefined, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id,
        client_secret,
        refresh_token: openCredential(refreshToken, "refresh"),
      }),
    });
  } else {
    if (expiresAt && expiresAt <= new Date()) throw Error("Account expired");
    const ig = channel === "instagram";
    const url = new URL(
      "/refresh_access_token",
      ig ? "https://graph.instagram.com" : "https://graph.threads.net",
    );
    url.search = new URLSearchParams({
      grant_type: ig ? "ig_refresh_token" : "th_refresh_token",
      access_token: openCredential(token),
    }).toString();
    response = await api(url.href);
  }
  const data = refreshed.parse(response);
  await db.update(accounts).set({
    token: sealCredential(data.access_token),
    refreshToken:
      (provider || channel === "linkedin") && data.refresh_token
        ? sealCredential(data.refresh_token, "refresh")
        : refreshToken,
    expiresAt: new Date(Date.now() + data.expires_in * 1000),
    refreshFailedAt: null,
    grantedScope: data.scope,
  }).where(and(eq(accounts.id, id), eq(accounts.token, token)));
}

async function renew(account: typeof accounts.$inferSelect) {
  // Null rows are legacy-owner rows awaiting backfill. Keep their existing
  // crypto path during rolling deploys; assigned rows always use workspace keys.
  if (account.workspaceId == null) return renewLegacy(account);
  const workspace = await getWorkspace(account.workspaceId);
  if (!workspace) throw Error("Workspace unavailable for credential renewal");
  return renewWorkspace(account, workspace);
}

const runtime = globalThis as typeof globalThis & { postdockRenewals?: Map<string, Promise<void>> };
const renewals = runtime.postdockRenewals ??= new Map();
const shortLived = ["youtube", "reddit", "bluesky", "x"] as const;
export const renewalMarginMs = 2 * 60_000;

export async function refreshAccounts(onlyShortLived = false, accountId?: string) {
  const shortDue = and(inArray(accounts.channel, [...shortLived]), isNotNull(accounts.refreshToken),
    lte(accounts.expiresAt, new Date(Date.now() + renewalMarginMs)));
  const legacyDue = and(notInArray(accounts.channel, [...shortLived]),
    or(isNull(accounts.expiresAt), lte(accounts.expiresAt, new Date(Date.now() + 7 * 86400_000))));
  const due = await db.select().from(accounts).where(and(isNotNull(accounts.token),
    isNull(accounts.instagramConfigId), accountId ? eq(accounts.id, accountId) : undefined,
    onlyShortLived ? shortDue : or(shortDue, legacyDue)));
  await Promise.all(
    due.map(async (account) => {
      try {
        let pending = renewals.get(account.id);
        if (!pending) {
          pending = renew(account).finally(() => renewals.delete(account.id));
          renewals.set(account.id, pending);
        }
        await pending;
      } catch {
        if (!account.token || account.refreshFailedAt) return;
        // Only the first failure for the current credential should notify the owner.
        const [failed] = await db
          .update(accounts)
          .set({ refreshFailedAt: new Date() })
          .where(
            and(
              eq(accounts.id, account.id),
              eq(accounts.token, account.token),
              isNull(accounts.refreshFailedAt),
            ),
          )
          .returning({ id: accounts.id })
          .catch(() => {
            console.warn("Could not record credential failure for account %s.", account.id);
            return [];
          });
        if (!failed) return;
        console.warn(
          "Credential refresh failed for account %s. Existing token retained.",
          account.id,
        );
        await sendAlert(
          [
            "Postdock could not renew access · " + account.channel,
            "Account " + account.id,
            account.expiresAt && "Expiry · " + account.expiresAt.toISOString(),
            "Reconnect in Accounts to keep publishing and automations working.",
          ].filter(Boolean).join("\n"),
          "account " + account.id,
        );
      }
    }),
  );
}
