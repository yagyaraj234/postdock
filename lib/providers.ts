import { setTimeout as wait } from "node:timers/promises";
import { InputError } from "./security";
import type { Post } from "./schema";

export const instagram =
  "https://graph.instagram.com/" + (process.env.INSTAGRAM_API_VERSION || "v25.0");
export const threads = "https://graph.threads.net/v1.0";
export const telegram = (token: string) => "https://api.telegram.org/bot" + token;
export const json = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
export async function api(url: string, token?: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", "Bearer " + token);
  const res = await fetch(url, {
    ...options,
    headers,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok)
    throw new InputError(
      "Provider returned HTTP " + res.status + ". Check account permissions and content.",
    );
  const id = res.headers.get("x-restli-id");
  if (id) return { id };
  return await res.json();
}
function result(id: unknown) {
  if (!id || !["number", "string"].includes(typeof id))
    throw new InputError("Missing receipt. Check the platform before reposting.");
  return String(id);
}
export async function publish(post: Post, user: string, token: string) {
  const { channel, kind, body, mediaUrl, commentId } = post;
  if (channel === "telegram") {
    const method = kind === "image" ? "sendPhoto" : kind === "video" ? "sendVideo" : "sendMessage";
    const payload =
      kind === "text"
        ? { text: body }
        : { caption: body, [kind === "image" ? "photo" : "video"]: mediaUrl };
    const data = await api(
      telegram(token) + "/" + method,
      undefined,
      json({ chat_id: user, ...payload }),
    );
    return result(data.result?.message_id);
  }
  if (channel === "linkedin") {
    const data = await api("https://api.linkedin.com/v2/ugcPosts", token, {
      ...json({
        author: "urn:li:person:" + user,
        lifecycleState: "PUBLISHED",
        specificContent: {
          "com.linkedin.ugc.ShareContent": {
            shareCommentary: { text: body },
            shareMediaCategory: "NONE",
          },
        },
        visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
      }),
      headers: { "Content-Type": "application/json", "X-Restli-Protocol-Version": "2.0.0" },
    });
    return result(data.id);
  }
  if (kind === "reply")
    return result(
      (await api(instagram + "/" + commentId + "/replies", token, json({ message: body }))).id,
    );
  if (kind === "private")
    return result(
      (
        await api(
          instagram + "/" + user + "/messages",
          token,
          json({ recipient: { comment_id: commentId }, message: { text: body } }),
        )
      ).message_id,
    );
  const ig = channel === "instagram";
  const base = ig ? instagram : threads;
  const endpoint = base + "/" + user + (ig ? "/media" : "/threads");
  const params: Record<string, string> = ig
    ? { caption: body }
    : { text: body, media_type: kind.toUpperCase() };
  if (ig && kind === "video") params.media_type = "REELS";
  if (mediaUrl) params[kind + "_url"] = mediaUrl;
  const creation_id = result(
    (await api(endpoint, token, { method: "POST", body: new URLSearchParams(params) })).id,
  );
  const field = ig ? "status_code" : "status";
  for (let i = 0; i < 30; i++) {
    await wait(i === 0 ? 1500 : 5000);
    const status = (await api(base + "/" + creation_id + "?fields=" + field, token))[field];
    if (status === "FINISHED") {
      return result(
        (
          await api(endpoint + "_publish", token, {
            method: "POST",
            body: new URLSearchParams({ creation_id }),
          })
        ).id,
      );
    }
    if (status !== "IN_PROGRESS")
      throw new InputError("Container not ready. Check media format and public access.");
  }
  throw new InputError("Media processing timed out.");
}
