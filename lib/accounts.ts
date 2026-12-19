import { randomUUID } from "node:crypto";
import { socialCapabilities } from "./social/capabilities";
import { socialProvider } from "./social/registry";
import { and, eq, gt, inArray, isNotNull, isNull, not, or, sql } from "drizzle-orm";
import type { SelectResultFields } from "drizzle-orm/query-builders/select.types";
import { z } from "zod";
import { accounts, accountFields, rules, socialReplyRules, flows, flowRuns, posts, formExports } from "./schema";
import { db } from "./db";
import { credentialIdentity, InputError, seal, open } from "./security";
import { api, cancelPreparations, facebookGraph, instagram, threads, telegram, json } from "./providers";
import { channels, type Channel } from "./channels";
import { getWorkspace, workspaceCondition, type WorkspaceContext } from "./workspace";
import {
  openWorkspaceCredential,
  sealWorkspaceCredential,
} from "./workspace-crypto";

const capabilityFields = {
  ...accountFields,
  grantedScope: accounts.grantedScope,
  unified: sql<boolean>`${accounts.instagramConfigId} is not null`,
  evidence: accounts.instagramEvidence,
};

export function instagramSimulation() {
  if (process.env.POSTDOCK_SIMULATION !== "1") return false;
  const database = process.env.DATABASE_URL ?? "";
  const app = process.env.APP_URL ?? "";
  if (!URL.canParse(database) || !URL.canParse(app) || /[?#]/.test(database)) return false;
  const dbUrl = new URL(database);
  const loopback = ["127.0.0.1", "localhost", "[::1]"];
  return ["postgres:", "postgresql:"].includes(dbUrl.protocol)
    && dbUrl.pathname === "/postdock_test" && loopback.includes(dbUrl.hostname)
    && loopback.includes(new URL(app).hostname);
}

function capabilities({ unified, evidence, connected, expiresAt, refreshFailedAt }: SelectResultFields<typeof capabilityFields>) {
  const inactive = !connected || !!refreshFailedAt || (expiresAt !== null && expiresAt <= new Date());
  const subscription = (subscribed?: boolean) => inactive ? "Unavailable" : subscribed === undefined ? "Unverified"
    : !subscribed ? "Missing" : evidence?.simulated ? "Simulated" : "Verified";
  // A subscription alone does not establish provider support or policy approval.
  const simulated = !inactive && evidence?.simulated && instagramSimulation();
  const messaging = inactive || !evidence?.messages ? "Unavailable" : simulated ? "Simulated" : "Unverified";
  return {
    recovery: inactive || !evidence?.comments || !evidence?.messages || !evidence?.postbacks
      ? "Check app subscriptions and reconnect in Connected accounts." : null,
    checkedAt: evidence?.checkedAt ?? null,
    login: unified ? "Unified Login" : "Instagram Login",
    comments: subscription(evidence?.comments),
    messages: subscription(evidence?.messages),
    postbacks: subscription(evidence?.postbacks),
    textOpener: inactive ? "Unavailable" : simulated ? "Simulated" : "Unverified",
    buttonOpener: evidence?.postbacks ? messaging : "Unavailable",
    typedReplies: messaging,
    consent: messaging,
    followLookup: messaging,
    strictPolicy: simulated && evidence?.messages && process.env.POSTDOCK_SIMULATE_STRICT_POLICY === "1"
      ? "Simulated" : "Unverified",
    media: messaging,
    rejection: messaging,
  };
}
export type InstagramCapabilities = ReturnType<typeof capabilities>;

export async function requireInstagramCapabilities(
  accountId: string,
  required: readonly Exclude<keyof InstagramCapabilities, "login" | "checkedAt" | "recovery">[],
  tx: Pick<typeof db, "select"> = db,
) {
  const [row] = await tx.select(capabilityFields).from(accounts)
    .where(accountCondition(accountId, "instagram")).for("share");
  if (!row) throw new InputError(inactiveAccount);
  const status = capabilities(row);
  for (const key of required) {
    if (status[key] !== "Verified" && !(status[key] === "Simulated" && instagramSimulation()))
      throw new InputError(`Instagram ${key} is unavailable. Check messaging capabilities in Connected accounts.`);
  }
}

export async function listAccounts() {
  const rows = await db.select(capabilityFields).from(accounts).orderBy(accounts.name);
  return rows.map((account) => publicAccount(account));
}

export async function listWorkspaceAccounts(workspace: WorkspaceContext) {
  const rows = await db.select(capabilityFields).from(accounts)
    .where(workspaceCondition(accounts.workspaceId, workspace))
    .orderBy(accounts.name);
  return rows.map((account) => publicAccount(account));
}

function publicAccount(account: SelectResultFields<typeof capabilityFields>) {
  const { unified, evidence, grantedScope, ...row } = account;
  const report = socialCapabilities(row.channel, row.connected, row.expiresAt, grantedScope);
  if (report) return { ...row, socialCapabilities: report };
  return row.channel === "instagram" ? { ...row, instagramCapabilities: capabilities(account) } : row;
}
export function activeCredential() {
  return and(
    isNotNull(accounts.token),
    or(isNull(accounts.expiresAt), gt(accounts.expiresAt, sql`clock_timestamp()`)),
  );
}
function accountCondition(id: string, channel: Channel, allowInactive = false) {
  return and(
    eq(accounts.id, id),
    eq(accounts.channel, channel),
    allowInactive ? undefined : activeCredential(),
  );
}
const inactiveAccount = "Connect an active account for this channel first.";
export async function requireAccount(
  id: string,
  channel: Channel,
  tx: Pick<typeof db, "select">,
  { allowInactive = false }: { allowInactive?: boolean } = {},
) {
  const [account] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(accountCondition(id, channel, allowInactive))
    .for("share");
  if (!account) throw new InputError(inactiveAccount);
}
export async function activeAccount(id: string, channel: Channel) {
  if (socialProvider(channel)) {
    const { refreshAccounts } = await import("./refresh");
    await refreshAccounts(true, id);
  }
  const [account] = await db
    .select({
      externalId: accounts.externalId,
      token: accounts.token,
      instagramConfigId: accounts.instagramConfigId,
      workspaceId: accounts.workspaceId,
    })
    .from(accounts)
    .where(accountCondition(id, channel));
  if (!account?.token) throw new InputError(inactiveAccount);
  const workspace = account.workspaceId ? await getWorkspace(account.workspaceId) : null;
  if (account.workspaceId && !workspace) throw new InputError(inactiveAccount);
  return {
    externalId: account.externalId,
    graph: account.instagramConfigId ? facebookGraph : instagram,
    token: workspace
      ? openWorkspaceCredential(workspace, id, channel, account.externalId, account.token)
      : open(account.token, credentialIdentity(channel, account.externalId).access),
  };
}
export async function requireWorkspaceAccount(
  workspace: WorkspaceContext,
  id: string,
  channel: Channel,
  tx: Pick<typeof db, "select">,
  { allowInactive = false }: { allowInactive?: boolean } = {},
) {
  const [account] = await tx.select({ id: accounts.id }).from(accounts)
    .where(and(
      accountCondition(id, channel, allowInactive),
      workspaceCondition(accounts.workspaceId, workspace),
    ))
    .for("share");
  if (!account) throw new InputError(inactiveAccount);
}

export async function activeWorkspaceAccount(
  workspace: WorkspaceContext,
  id: string,
  channel: Channel,
) {
  if (socialProvider(channel)) {
    const { refreshAccounts } = await import("./refresh");
    await refreshAccounts(true, id);
  }
  const [account] = await db.select({
    externalId: accounts.externalId,
    token: accounts.token,
    instagramConfigId: accounts.instagramConfigId,
  }).from(accounts).where(and(
    accountCondition(id, channel),
    workspaceCondition(accounts.workspaceId, workspace),
  ));
  if (!account?.token) throw new InputError(inactiveAccount);
  return {
    externalId: account.externalId,
    graph: account.instagramConfigId ? facebookGraph : instagram,
    token: openWorkspaceCredential(
      workspace,
      id,
      channel,
      account.externalId,
      account.token,
    ),
  };
}

export class RenewalRequired extends InputError {}
export class InstagramConnectError extends InputError {
  constructor(readonly reason: "selection" | "subscription", message: string) {
    super(message);
  }
}
export const connection = z.object({
  channel: z.enum(channels),
  token: z.string().trim().min(8).max(8192).regex(/^\S+$/),
  chatId: z.string().trim().max(100).optional(),
});
export async function connect(
  input: z.infer<typeof connection>,
  ttl?: number,
  refreshToken?: string,
  grantedScope?: string,
) {
  const { channel, token, chatId } = connection.parse(input);
  const instagramConfigId = channel === "instagram" ? process.env.INSTAGRAM_CONFIG_ID || null : null;
  let externalId: string, name: string;
  let instagramEvidence: typeof accounts.$inferSelect.instagramEvidence = null;
  const provider = socialProvider(channel);
  if (provider) {
    ({ externalId, name } = await provider.identify(token));
  } else if (channel === "telegram") {
    if (!chatId || !/^\d+:[\w-]+$/.test(token))
      throw new InputError("Enter a bot token and chat ID or @channel.");
    const chat = (await api(telegram(token) + "/getChat", undefined, json({ chat_id: chatId })))
      .result;
    if (!Number.isSafeInteger(chat?.id)) throw new InputError("Invalid Telegram chat.");
    externalId = String(chat.id);
    name = chat.title || chat.username || chat.first_name || externalId;
  } else if (channel === "linkedin") {
    const profile = await api("https://api.linkedin.com/v2/userinfo", token);
    externalId = profile.sub;
    name = profile.name || externalId;
  } else {
    const ig = channel === "instagram";
    const graph = instagramConfigId ? facebookGraph : instagram;
    let profile;
    if (instagramConfigId) {
      // Unified Login's /me identifies the system user.
      const result = await api(graph + "/me/assigned_instagram_accounts?fields=id,username", token);
      if (!Array.isArray(result.data)) throw new InputError("Missing Instagram account list.");
      if (result.data.length !== 1 || result.paging?.next)
        throw new InstagramConnectError("selection", "Select exactly one Instagram account in Meta.");
      profile = result.data[0];
      externalId = profile.id;
    } else {
      profile = await api(
        ig ? instagram + "/me?fields=user_id,username" : threads + "/me?fields=id,username",
        token,
      );
      externalId = ig ? profile.user_id : profile.id;
    }
    if (typeof profile.username !== "string" || !profile.username ||
        typeof externalId !== "string" || !/^\d+$/.test(externalId))
      throw new InputError("Missing platform ID or username.");
    name = "@" + profile.username;
    if (ig && process.env.INSTAGRAM_APP_SECRET) {
      const result = await api(graph + "/" + externalId + "/subscribed_apps", token, {
        method: "POST",
        body: new URLSearchParams({
          subscribed_fields: instagramSimulation() ? "comments,messages,messaging_postbacks" : "comments",
        }),
      }).catch(() => null);
      if (result?.success !== true)
        throw new InstagramConnectError("subscription", "Check the Instagram comments webhook in Meta.");
      const appId = process.env.INSTAGRAM_APP_ID;
      const subscriptions = appId && await api(graph + "/" + externalId + "/subscribed_apps", token)
        .catch(() => null);
      const fields = Array.isArray(subscriptions?.data)
        ? subscriptions.data.find((app: { id?: string }) => app?.id === appId)?.subscribed_fields : null;
      instagramEvidence = {
        checkedAt: new Date().toISOString(),
        simulated: instagramSimulation(),
        comments: Array.isArray(fields) ? fields.includes("comments") : undefined,
        messages: Array.isArray(fields) ? fields.includes("messages") : undefined,
        postbacks: Array.isArray(fields) ? fields.includes("messaging_postbacks") : undefined,
      };
    }
  }
  if (!externalId || !name || !(channel === "bluesky" ? /^did:[a-z]+:[A-Za-z0-9.:_%()-]+$/ : /^[\w-]+$/).test(externalId))
    throw new InputError("Invalid platform identity.");
  const identity = credentialIdentity(channel, externalId);
  const data = {
    name,
    instagramConfigId,
    instagramEvidence,
    grantedScope: grantedScope ?? null,
    token: seal(token, identity.access),
    refreshToken:
      (provider || channel === "linkedin") && refreshToken
        ? seal(refreshToken, identity.refresh)
        : null,
    expiresAt: ttl ? new Date(Date.now() + ttl * 1000) : null,
    refreshFailedAt: null,
  };
  const [row] = await db
    .insert(accounts)
    .values({ ...data, externalId, channel })
    .onConflictDoUpdate({
      target: [accounts.channel, accounts.externalId],
      set: data,
      // A matching LinkedIn profile does not prove two tokens share an OAuth grant.
      setWhere:
        channel === "linkedin" && !data.refreshToken ? isNull(accounts.refreshToken) : undefined,
    })
    .returning(accountFields);
  if (!row)
    throw new RenewalRequired(
      "LinkedIn renewal is active. Reconnect with LinkedIn or disconnect first to remove renewal.",
    );
  return row;
}

const foundationChannels = ["instagram", "threads", "linkedin"] as const;
type FoundationChannel = (typeof foundationChannels)[number];

export async function connectWorkspace(
  workspace: WorkspaceContext,
  input: z.infer<typeof connection>,
  ttl?: number,
  refreshToken?: string,
  grantedScope?: string,
) {
  const { channel, token, chatId: _chatId } = connection.parse(input);
  if (!foundationChannels.includes(channel as FoundationChannel))
    throw new InputError("This channel is not available in the foundation release.");
  const core = channel as FoundationChannel;
  const instagramConfigId = core === "instagram" ? process.env.INSTAGRAM_CONFIG_ID || null : null;
  let externalId: string;
  let name: string;
  let instagramEvidence: typeof accounts.$inferSelect.instagramEvidence = null;

  if (core === "linkedin") {
    const profile = await api("https://api.linkedin.com/v2/userinfo", token);
    externalId = profile.sub;
    name = profile.name || externalId;
  } else {
    const ig = core === "instagram";
    const graph = instagramConfigId ? facebookGraph : instagram;
    let profile;
    if (instagramConfigId) {
      const result = await api(graph + "/me/assigned_instagram_accounts?fields=id,username", token);
      if (!Array.isArray(result.data)) throw new InputError("Missing Instagram account list.");
      if (result.data.length !== 1 || result.paging?.next)
        throw new InstagramConnectError("selection", "Select exactly one Instagram account in Meta.");
      profile = result.data[0];
      externalId = profile.id;
    } else {
      profile = await api(
        ig ? instagram + "/me?fields=user_id,username" : threads + "/me?fields=id,username",
        token,
      );
      externalId = ig ? profile.user_id : profile.id;
    }
    if (typeof profile.username !== "string" || !profile.username ||
        typeof externalId !== "string" || !/^\d+$/.test(externalId))
      throw new InputError("Missing platform ID or username.");
    name = "@" + profile.username;
    if (ig && process.env.INSTAGRAM_APP_SECRET) {
      const result = await api(graph + "/" + externalId + "/subscribed_apps", token, {
        method: "POST",
        body: new URLSearchParams({
          subscribed_fields: instagramSimulation() ? "comments,messages,messaging_postbacks" : "comments",
        }),
      }).catch(() => null);
      if (result?.success !== true)
        throw new InstagramConnectError("subscription", "Check the Instagram comments webhook in Meta.");
      const appId = process.env.INSTAGRAM_APP_ID;
      const subscriptions = appId && await api(graph + "/" + externalId + "/subscribed_apps", token)
        .catch(() => null);
      const fields = Array.isArray(subscriptions?.data)
        ? subscriptions.data.find((app: { id?: string }) => app?.id === appId)?.subscribed_fields : null;
      instagramEvidence = {
        checkedAt: new Date().toISOString(),
        simulated: instagramSimulation(),
        comments: Array.isArray(fields) ? fields.includes("comments") : undefined,
        messages: Array.isArray(fields) ? fields.includes("messages") : undefined,
        postbacks: Array.isArray(fields) ? fields.includes("messaging_postbacks") : undefined,
      };
    }
  }
  if (!externalId || !name || !/^[\w-]+$/.test(externalId))
    throw new InputError("Invalid platform identity.");

  const id = randomUUID();
  const data = {
    workspaceId: workspace.id,
    name,
    instagramConfigId,
    instagramEvidence,
    grantedScope: grantedScope ?? null,
    token: sealWorkspaceCredential(workspace, id, core, externalId, token),
    refreshToken: core === "linkedin" && refreshToken
      ? sealWorkspaceCredential(workspace, id, core, externalId, refreshToken, "refresh")
      : null,
    expiresAt: ttl ? new Date(Date.now() + ttl * 1000) : null,
    refreshFailedAt: null,
  };
  return db.transaction(async (tx) => {
    const [inserted] = await tx.insert(accounts)
      .values({ ...data, id, externalId, channel: core })
      .onConflictDoNothing({ target: [accounts.channel, accounts.externalId] })
      .returning(accountFields);
    if (inserted) return inserted;

    const [existing] = await tx.select({
      id: accounts.id,
      workspaceId: accounts.workspaceId,
      refreshToken: accounts.refreshToken,
    }).from(accounts)
      .where(and(eq(accounts.channel, core), eq(accounts.externalId, externalId)))
      .for("update");
    const own = existing && (existing.workspaceId === workspace.id ||
      (workspace.mode === "legacy" && existing.workspaceId === null));
    if (!existing || !own)
      throw new InputError("This social profile is already connected to another workspace.");
    if (core === "linkedin" && existing.refreshToken && !data.refreshToken)
      throw new RenewalRequired(
        "LinkedIn renewal is active. Reconnect with LinkedIn or disconnect first to remove renewal.",
      );
    const reconnectData = {
      ...data,
      token: sealWorkspaceCredential(workspace, existing.id, core, externalId, token),
      refreshToken: core === "linkedin" && refreshToken
        ? sealWorkspaceCredential(workspace, existing.id, core, externalId, refreshToken, "refresh")
        : null,
    };
    const [updated] = await tx.update(accounts).set(reconnectData)
      .where(and(
        eq(accounts.id, existing.id),
        workspaceCondition(accounts.workspaceId, workspace),
      ))
      .returning(accountFields);
    if (!updated) throw new InputError("This social profile changed. Review Connected accounts.");
    return updated;
  });
}

// One Postdock process. Serialize dispatch with disconnect across Next.js bundles.
const runtime = globalThis as typeof globalThis & {
  postdockAccountLocks?: Map<string, Promise<void>>;
};
const locks = (runtime.postdockAccountLocks ??= new Map<string, Promise<void>>());

export async function withAccountLock<T>(id: string, work: () => Promise<T>) {
  const key = id.toLowerCase();
  const previous = locks.get(key);
  const { promise, resolve } = Promise.withResolvers<void>();
  locks.set(key, promise);
  try {
    await previous;
    return await work();
  } finally {
    resolve();
    if (locks.get(key) === promise) locks.delete(key);
  }
}

export function disconnect(id: string) {
  return withAccountLock(id, async () => {
    const account = await cancelAccount(id);
    cancelPreparations(account.id);
    return account;
  });
}

export async function disconnectWorkspace(workspace: WorkspaceContext, id: string) {
  const [owned] = await db.select({ id: accounts.id }).from(accounts)
    .where(and(eq(accounts.id, id), workspaceCondition(accounts.workspaceId, workspace)));
  if (!owned) throw new InputError("Unknown account.");
  return disconnect(id);
}

async function cancelAccount(id: string) {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .update(accounts)
      .set({ token: null, refreshToken: null, expiresAt: null, refreshFailedAt: null })
      .where(eq(accounts.id, id))
      .returning(accountFields);
    if (!account) throw new InputError("Unknown account.");
    await tx
      .update(rules)
      .set({ enabled: false, revision: sql`${rules.revision} + 1` })
      .where(eq(rules.accountId, id));
    await tx.update(socialReplyRules).set({ enabled: false }).where(eq(socialReplyRules.accountId, id));
    await tx.update(flows)
      .set({ enabled: false, enabledAt: null, revision: sql`${flows.revision} + 1`, updatedAt: new Date() })
      .where(eq(flows.accountId, id));
    await tx.update(flowRuns).set({ status: "canceled", updatedAt: new Date() })
      .where(and(eq(flowRuns.accountId, id), inArray(flowRuns.status, ["queued", "waiting"])));
    await tx.update(formExports).set({ status: "canceled", pending: null, due: null })
      .where(and(eq(formExports.accountId, id), isNotNull(formExports.pending)));
    const dispatchedInstagram = and(
      eq(posts.channel, "instagram"), inArray(posts.kind, ["image", "video", "carousel"]),
      eq(posts.status, "sending"), isNotNull(posts.instagramContainerId), isNotNull(posts.instagramPublishStartedAt),
    )!;
    // Keep the attempt available for its receipt or reconciliation. A reconnect must not requeue it.
    await tx.update(posts).set({ instagramDispatchDisconnected: true })
      .where(and(eq(posts.accountId, id), dispatchedInstagram));
    await tx
      .update(posts)
      .set({
        status: "cancelled", updatedAt: new Date(), retryAt: null, holdAfter: null, error: null,
        r2MediaRecoverable: sql`case when ${posts.channel} = 'instagram' and ${posts.r2Media} is not null
          and ${posts.status} <> 'sending' and ${posts.remoteId} is null and ${posts.instagramPublishStartedAt} is null
          then true else ${posts.r2MediaRecoverable} end`,
      })
      .where(and(eq(posts.accountId, id), inArray(posts.status, ["scheduled", "held", "preparing", "sending"]),
        not(dispatchedInstagram)));
    return account;
  });
}

export async function recentMedia(accountId: string, thumbnails = false) {
  const account = await activeAccount(accountId, "instagram");
  const response = await api(
    account.graph + "/" + account.externalId + "/media?fields=id,caption,permalink,timestamp" +
      (thumbnails ? ",media_type,thumbnail_url,media_url" : "") + "&limit=25",
    account.token,
  );
  return z
    .array(
      z.object({
        id: z.string(),
        caption: z.string().optional(),
        permalink: z.string(),
        timestamp: z.string(),
        media_type: z.string().optional(),
        thumbnail_url: z.string().optional(),
        media_url: z.string().optional(),
      }),
    )
    .parse(response.data)
    .map(({ media_type, thumbnail_url, media_url, ...item }) => ({
      ...item,
      thumbnail: thumbnails ? thumbnail_url ?? (media_type !== "VIDEO" ? media_url : undefined) : undefined,
    }));
}

export async function verifyInstagramMedia(accountId: string, mediaId: string) {
  const { graph, externalId, token } = await activeAccount(accountId, "instagram");
  const media = await api(graph + "/" + mediaId + "?fields=id,owner,permalink", token)
    .catch(() => null);
  if (media?.id !== mediaId || media.owner?.id !== externalId)
    throw new InputError("Could not verify Instagram media ownership. Choose a published post from this account.");
  if (typeof media.permalink !== "string" || !media.permalink.trim())
    throw new InputError("Choose the ID of the published post or carousel from list_instagram_media.");
  return media.permalink.trim();
}

export async function recentWorkspaceMedia(
  workspace: WorkspaceContext,
  accountId: string,
  thumbnails = false,
) {
  const account = await activeWorkspaceAccount(workspace, accountId, "instagram");
  const response = await api(
    account.graph + "/" + account.externalId + "/media?fields=id,caption,permalink,timestamp" +
      (thumbnails ? ",media_type,thumbnail_url,media_url" : "") + "&limit=25",
    account.token,
  );
  return z.array(z.object({
    id: z.string(),
    caption: z.string().optional(),
    permalink: z.string(),
    timestamp: z.string(),
    media_type: z.string().optional(),
    thumbnail_url: z.string().optional(),
    media_url: z.string().optional(),
  })).parse(response.data).map(({ media_type, thumbnail_url, media_url, ...item }) => ({
    ...item,
    thumbnail: thumbnails ? thumbnail_url ?? (media_type !== "VIDEO" ? media_url : undefined) : undefined,
  }));
}

export async function verifyWorkspaceInstagramMedia(
  workspace: WorkspaceContext,
  accountId: string,
  mediaId: string,
) {
  const { graph, externalId, token } = await activeWorkspaceAccount(workspace, accountId, "instagram");
  const media = await api(graph + "/" + mediaId + "?fields=id,owner,permalink", token)
    .catch(() => null);
  if (media?.id !== mediaId || media.owner?.id !== externalId)
    throw new InputError("Could not verify Instagram media ownership. Choose a published post from this account.");
  if (typeof media.permalink !== "string" || !media.permalink.trim())
    throw new InputError("Choose the ID of the published post or carousel from list_instagram_media.");
  return media.permalink.trim();
}
