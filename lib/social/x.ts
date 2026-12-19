export async function publishX(token: string, text: string, mediaIds: string[] = [], replyTo?: string) {
  const { data } = await request("tweets", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      ...(mediaIds.length > 0 && { media: { media_ids: mediaIds } }),
      ...(replyTo && { reply: { in_reply_to_tweet_id: replyTo } }),
    }),
  }, "send");
  if (typeof data?.id !== "string" || !/^\d+$/.test(data.id)) throw new Error("X returned no publication receipt");
  return { id: data.id as string, url: `https://x.com/i/web/status/${data.id}` };
}

import { createHash } from "node:crypto";
import type { Grant, SocialProvider } from "./types";

import { ProviderRejectedError, RetryableError } from "../providers";
import { InputError } from "../security";

async function request(path: string, init: RequestInit, phase: "prepare" | "send" = "prepare") {
  let response: Response;
  const uncertain = () => new InputError("X delivery uncertain. Check the conversation or post before retrying.");
  try {
    response = await fetch("https://api.x.com/2/" + path, { ...init, redirect: "error", signal: AbortSignal.timeout(30_000) });
  } catch {
    if (phase === "prepare") throw new RetryableError("Could not reach X during preparation.");
    throw uncertain();
  }
  if (response.status === 429) {
    const now = Date.now();
    const retryAfter = response.headers.get("retry-after") ?? "";
    const wait = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now;
    const reset = Number(response.headers.get("x-rate-limit-reset")) * 1000 - now;
    throw new RetryableError("X rate limit reached.", Math.max(0, Number.isFinite(wait) ? wait : 0, Number.isFinite(reset) ? reset : 0));
  }
  if (response.status === 408 || response.status >= 500) {
    if (phase === "prepare") throw new RetryableError("X preparation temporarily unavailable.");
    throw uncertain();
  }
  if (!response.ok) {
    const reason = response.status === 402 ? "Check X developer project credits." : "Check account permissions and content.";
    throw new ProviderRejectedError(`X returned HTTP ${response.status}. ${reason}`);
  }
  try {
    return response.status === 204 ? {} : await response.json();
  } catch {
    if (phase === "prepare") throw new RetryableError("X preparation response was incomplete.");
    throw uncertain();
  }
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
    if (post.kind === "video" || post.kind === "image" || post.kind === "carousel") {
      const urls = post.kind === "carousel" ? post.mediaUrls ?? [] : [post.mediaUrl];
      if (!urls.length || urls.length > 20) throw new Error("Choose up to 20 library images or one MP4");
      const ids: string[] = [];
      for (const [index, href] of urls.entries()) {
        const url = new URL(href ?? "", "https://invalid.invalid");
        if (url.origin !== process.env.APP_URL || !/^\/api\/media\/\d{13}-[a-f0-9]{48}\.(jpg|png|mp4)$/.test(url.pathname))
          throw new Error("Choose an upload from the Postdock media library");
        const { serveMedia } = await import("../media");
        const source = await serveMedia(new Request(url), url.pathname.slice("/api/media/".length));
        if (!source.ok || (post.kind === "video") !== url.pathname.endsWith(".mp4"))
          throw new Error("Choose an available library upload matching the post format");
        if (post.kind !== "video" && Number(source.headers.get("Content-Length")) > 5_000_000)
          throw new Error("Choose a JPEG or PNG up to 5 MB");
        const blob = await source.blob();
        const alt = post.kind === "carousel" ? post.providerOptions?.altTexts?.[index] : post.providerOptions?.altText;
        ids.push(await uploadX(account.token, blob, alt));
      }
      return publishX(account.token, post.body, ids);
    }
    if (post.kind !== "text") throw new Error("Unsupported X post format");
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
  return request("tweets/search/recent?tweet.fields=author_id,created_at&query=" + encodeURIComponent("in_reply_to_tweet_id:" + numericId(id)), { headers: { Authorization: "Bearer " + token } });
}

export function xReply(token: string, id: string, text: string) {
  return publishX(token, text, [], numericId(id));
}

export async function xDm(token: string, recipientId: string, text: string) {
  const result = await request("dm_conversations/with/" + numericId(recipientId) + "/messages", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ text }) }, "send");
  numericId(result.data?.dm_event_id);
  return result;
}

async function uploadX(token: string, blob: Blob, alt?: string) {
  const headers = { Authorization: "Bearer " + token };
  const jsonPost = (path: string, fields: object) => request(path, {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(fields),
  });
  let id: string;
  if (blob.type.startsWith("video/")) {
    const init = await jsonPost("media/upload/initialize", { media_type: blob.type, media_category: "tweet_video", total_bytes: blob.size });
    id = numericId(init.data?.id);
    const chunkSize = 4 * 1024 * 1024;
    for (let start = 0; start < blob.size; start += chunkSize) {
      const form = new FormData();
      form.set("segment_index", String(start / chunkSize));
      form.set("media", blob.slice(start, start + chunkSize));
      await request("media/upload/" + id + "/append", { method: "POST", headers, body: form });
    }
    const finalized = await jsonPost("media/upload/" + id + "/finalize", {});
    let info = finalized.data?.processing_info;
    const deadline = Date.now() + 120_000;
    while (info && info.state !== "succeeded") {
      const delay = Math.max(1, Number(info.check_after_secs ?? 1)) * 1000;
      if (!["pending", "in_progress"].includes(info.state) || !Number.isFinite(delay) || Date.now() + delay > deadline)
        throw info.state === "failed" ? new ProviderRejectedError("X rejected video processing.") : new RetryableError("X video processing timed out.");
      await new Promise(resolve => setTimeout(resolve, delay));
      const result = await request("media/upload?media_id=" + id, { headers });
      info = result.data?.processing_info;
      if (!info) throw new Error("X returned no processing status");
    }
  } else {
    const form = new FormData();
    form.set("media", blob);
    form.set("media_category", "tweet_image");
    const result = await request("media/upload", { method: "POST", headers, body: form });
    id = numericId(result.data?.id);
  }
  if (alt) await jsonPost("media/metadata", { id, metadata: { alt_text: { text: alt } } });
  return id;
}
