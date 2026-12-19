import twitterText from "twitter-text";
import { socialFormats } from "./social/capabilities";
import { postLimit, type Channel } from "./channels";
import type { Account, Post } from "./schema";

export function bodyLength(channel: Channel, body: string) {
  if (channel === "x") return twitterText.parseTweet(body).weightedLength;
  if (channel === "bluesky") return Array.from(new Intl.Segmenter().segment(body)).length;
  if (channel === "youtube") return new TextEncoder().encode(body).length;
  if (channel === "reddit") return Array.from(body).length;
  return body.length;
}

export function libraryMedia(url: string, origin: string | undefined, channel: Channel, kind: string) {
  if (!origin) return false;
  const value = new URL(url);
  if (value.origin !== new URL(origin).origin || value.search || value.hash || value.username || value.password) return false;
  const ext = /^\/api\/media\/\d{13}-[a-f0-9]{48}\.(jpg|png|mp4|mov)$/.exec(value.pathname)?.[1];
  return kind === "video" ? ext === "mp4" || (channel === "youtube" && ext === "mov") : ext === "jpg" || ext === "png";
}

export const batchLimit = 50;
export type BatchRow = {
  requestId: string;
  accountId: string;
  time: string;
  body: string;
  kind: "text" | "video" | "image";
  mediaUrl: string;
  coverUrl: string;
  providerOptions?: Post["providerOptions"];
  flowVersionId?: string;
  filename?: string;
  error?: string;
};

export function newRow(source?: BatchRow): BatchRow {
  return {
    accountId: "",
    body: "",
    mediaUrl: "",
    coverUrl: "",
    kind: "text",
    time: "",
    ...source,
    flowVersionId: undefined,
    requestId: crypto.randomUUID(),
    error: undefined,
  };
}

export function prepareBatch(rows: BatchRow[], accounts: Pick<Account, "id" | "channel">[]) {
  const seen = new Set<string>();
  return rows.map(({ accountId, time, body, kind, mediaUrl, coverUrl, requestId, flowVersionId, providerOptions }, index) => {
    const account = accounts.find((a) => a.id === accountId);
    const scheduled = new Date(time);
    const fail = (message: string): never => {
      throw new Error(`Post ${index + 1} · ${message}`);
    };
    if (!account) return fail("Choose a connected account.");
    if (!(+scheduled > Date.now())) fail("Choose a future time.");
    const local = new Date(+scheduled - scheduled.getTimezoneOffset() * 60000);
    if (local.toISOString().slice(0, 16) !== time) fail("Choose a valid local time.");
    const { channel } = account;
    if (!body.trim() && channel !== "youtube" && channel !== "reddit" && !((channel === "x" || channel === "bluesky") && kind !== "text")) fail("Write post content.");
    const max = postLimit(channel, kind);
    const formats = socialFormats(channel);
    if (formats && !formats.includes(kind)) fail("Choose a supported post format.");
    if (bodyLength(channel, body.trim()) > max) fail(`Shorten the post to ${max} characters.`);
    if (channel === "instagram" && kind === "text") fail("Add an image or Reel.");
    if (channel === "linkedin" && kind !== "text") fail("LinkedIn requires text only.");
    const url = kind === "text" ? undefined : mediaUrl.trim();
    const cover = channel === "instagram" && kind === "video" ? coverUrl.trim() || undefined : undefined;
    for (const [name, value] of [["media", url], ["cover", cover]]) {
      if (value === undefined) continue;
      try {
        const origin = typeof window !== "undefined" ? window.location.origin : process.env.APP_URL;
        if (formats && name === "media") {
          if (libraryMedia(value, origin, channel, kind)) continue;
        } else if (new URL(value).protocol === "https:") continue;
      } catch {
        // Malformed and non-HTTPS URLs use the same error.
      }
      fail(`Provide a public HTTPS ${name} URL.`);
    }
    const key = JSON.stringify([accountId, time, body.trim(), kind, url, providerOptions]);
    if (seen.has(key)) fail("Duplicate delivery. Change the account, time or content.");
    seen.add(key);
    return {
      requestId,
      accountId,
      channel,
      body: body.trim(),
      providerOptions,
      kind,
      mediaUrl: url,
      coverUrl: cover,
      automation: flowVersionId ? { enabled: true as const, flowVersionId } : undefined,
      scheduledAt: scheduled.toISOString(),
    };
  });
}
