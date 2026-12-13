import { and, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { accounts, accountFields, rules, posts } from "./schema";
import { db } from "./db";
import { credentialIdentity, InputError, seal, open } from "./security";
import { api, cancelPreparations, instagram, threads, telegram, json } from "./providers";
import { channels, type Channel } from "./channels";

export function listAccounts() {
  return db.select(accountFields).from(accounts).orderBy(accounts.name);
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
  const [account] = await db
    .select({ externalId: accounts.externalId, token: accounts.token })
    .from(accounts)
    .where(accountCondition(id, channel));
  if (!account?.token) throw new InputError(inactiveAccount);
  return {
    externalId: account.externalId,
    token: open(account.token, credentialIdentity(channel, account.externalId).access),
  };
}
export class RenewalRequired extends InputError {}
export const connection = z.object({
  channel: z.enum(channels),
  token: z.string().trim().min(8).max(8192).regex(/^\S+$/),
  chatId: z.string().trim().max(100).optional(),
});
export async function connect(
  input: z.infer<typeof connection>,
  ttl?: number,
  refreshToken?: string,
) {
  const { channel, token, chatId } = connection.parse(input);
  let externalId: string, name: string;
  if (channel === "telegram") {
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
    const profile = await api(
      ig ? instagram + "/me?fields=user_id,username" : threads + "/me?fields=id,username",
      token,
    );
    externalId = ig ? profile.user_id : profile.id;
    if (!profile.username || typeof externalId !== "string" || !/^\d+$/.test(externalId))
      throw new InputError("Missing platform ID or username.");
    name = "@" + profile.username;
    if (ig && process.env.INSTAGRAM_APP_SECRET) {
      const result = await api(instagram + "/" + externalId + "/subscribed_apps", token, {
        method: "POST",
        body: new URLSearchParams({ subscribed_fields: "comments" }),
      });
      if (!result.success) throw new InputError("Instagram comment subscription failed.");
    }
  }
  if (!externalId || !name || !/^[\w-]+$/.test(externalId))
    throw new InputError("Invalid platform identity.");
  const identity = credentialIdentity(channel, externalId);
  const data = {
    name,
    token: seal(token, identity.access),
    refreshToken:
      channel === "linkedin" && refreshToken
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
    await tx
      .update(posts)
      .set({ status: "cancelled", updatedAt: new Date(), retryAt: null, error: null })
      .where(and(eq(posts.accountId, id), inArray(posts.status, ["scheduled", "preparing", "sending"])));
    return account;
  });
}

export async function recentMedia(accountId: string) {
  const account = await activeAccount(accountId, "instagram");
  const response = await api(
    instagram + "/" + account.externalId + "/media?fields=id,caption,permalink,timestamp&limit=25",
    account.token,
  );
  return z
    .array(
      z.object({
        id: z.string(),
        caption: z.string().optional(),
        permalink: z.string(),
        timestamp: z.string(),
      }),
    )
    .parse(response.data);
}
