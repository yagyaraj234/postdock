export async function publishX(token: string, text: string, mediaIds: string[] = [], replyTo?: string) {
  const response = await fetch("https://api.x.com/2/tweets", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      ...(mediaIds.length > 0 && { media: { media_ids: mediaIds } }),
      ...(replyTo && { reply: { in_reply_to_tweet_id: replyTo } }),
    }),
  });
  if (!response.ok) throw new Error(`X publishing returned HTTP ${response.status}`);
  const { data } = await response.json();
  if (typeof data?.id !== "string" || !/^\d+$/.test(data.id)) throw new Error("X returned no publication receipt");
  return { id: data.id as string, url: `https://x.com/i/web/status/${data.id}` };
}

import { createHash } from "node:crypto";
import type { Grant, SocialProvider } from "./types";

async function request(path: string, init: RequestInit) {
  const response = await fetch("https://api.x.com/2/" + path, { ...init, redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`X API returned HTTP ${response.status}`);
  return response.json();
}

async function grant(id: string, secret: string, fields: Record<string, string>): Promise<Grant> {
  if (!id || !secret) throw new Error("Configure X_APP_ID and X_APP_SECRET");
  const authorization = Buffer.from(id + ":" + secret).toString("base64");
  const result = await request("oauth2/token", { method: "POST", headers: { Authorization: "Basic " + authorization }, body: new URLSearchParams(fields) });
  if (typeof result.access_token !== "string" || !result.access_token) throw new Error("X returned no access token");
  return result;
}

export const x = {
  authorize({ clientId, redirectUri, state, verifier }) {
    const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, state, response_type: "code",
      scope: "tweet.read tweet.write users.read media.write dm.read dm.write offline.access", code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url") });
    return "https://x.com/i/oauth2/authorize?" + params;
  },
  exchange(input, code) {
    return grant(input.clientId, input.clientSecret, { code, grant_type: "authorization_code", redirect_uri: input.redirectUri, code_verifier: input.verifier });
  },
  refresh(token) {
    return grant(process.env.X_APP_ID ?? "", process.env.X_APP_SECRET ?? "", { refresh_token: token, grant_type: "refresh_token" });
  },
  async identify(token) {
    const { data } = await request("users/me", { headers: { Authorization: "Bearer " + token } });
    if (!data?.id || !data.username) throw new Error("X returned no user identity");
    return { externalId: String(data.id), name: "@" + data.username };
  },
  async publish(post, account) {
    if (post.kind === "image") {
      const url = new URL(post.mediaUrl ?? "", "https://invalid.invalid");
      if (url.origin !== process.env.APP_URL || !/^\/api\/media\/\d{13}-[a-f0-9]{48}\.(jpg|png)$/.test(url.pathname))
        throw new Error("Choose an image from the Postdock media library");
      const { serveMedia } = await import("../media");
      const source = await serveMedia(new Request(url), url.pathname.slice("/api/media/".length));
      if (!source.ok || Number(source.headers.get("Content-Length")) > 5_000_000)
        throw new Error("Choose an available JPEG or PNG up to 5 MB");
      const form = new FormData();
      form.set("media", await source.blob(), url.pathname.split("/").pop());
      form.set("media_category", "tweet_image");
      const upload = await request("media/upload", { method: "POST", headers: { Authorization: "Bearer " + account.token }, body: form });
      return publishX(account.token, post.body, [numericId(upload.data?.id)]);
    }
    if (post.kind !== "text") throw new Error("X supports text and library images");
    return publishX(account.token, post.body);
  },
} satisfies SocialProvider;

function numericId(id: string) {
  if (!/^\d{1,20}$/.test(id)) throw new Error("Expected a numeric X ID");
  return id;
}

export async function xMetrics(token: string, id: string) {
  const result = await request("tweets/" + numericId(id) + "?tweet.fields=public_metrics", { headers: { Authorization: "Bearer " + token } });
  return result.data?.public_metrics ?? null;
}

export function xReplies(token: string, id: string) {
  return request("tweets/search/recent?query=" + encodeURIComponent("in_reply_to_tweet_id:" + numericId(id)), { headers: { Authorization: "Bearer " + token } });
}

export function xReply(token: string, id: string, text: string) {
  return publishX(token, text, [], numericId(id));
}

export function xDm(token: string, recipientId: string, text: string) {
  return request("dm_conversations/with/" + numericId(recipientId) + "/messages", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
}
