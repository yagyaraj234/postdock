import { setTimeout as wait } from "node:timers/promises";
import { InputError } from "./security";
import type { Post } from "./schema";

export const instagram =
  "https://graph.instagram.com/" + (process.env.INSTAGRAM_API_VERSION || "v25.0");
export const facebookGraph = "https://graph.facebook.com/v27.0";
export const threads = "https://graph.threads.net/v1.0";
export const linkedinTokenUrl = "https://www.linkedin.com/oauth/v2/accessToken";
export const telegram = (token: string) => "https://api.telegram.org/bot" + token;
export const json = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
export class RetryableError extends InputError {
  constructor(
    message: string,
    readonly retryAfterMs = 0,
  ) {
    super(message);
  }
}

async function retryAfter(res: Response) {
  const value = res.headers.get("retry-after")?.trim();
  const header = value
    ? /^\d+$/.test(value)
      ? Number(value) * 1000
      : Date.parse(value) - Date.now()
    : 0;
  const body = await res.json().catch(() => null);
  const seconds = body?.parameters?.retry_after;
  return Math.max(
    Number.isFinite(header) ? header : 0,
    Number.isSafeInteger(seconds) ? seconds * 1000 : 0,
  );
}

export async function api(
  url: string,
  token?: string,
  options: RequestInit = {},
  phase: "prepare" | "request" = "request",
) {
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", "Bearer " + token);
  const deadline = AbortSignal.timeout(20000);
  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
      redirect: "error",
      cache: "no-store",
      signal: options.signal ? AbortSignal.any([options.signal, deadline]) : deadline,
    });
  } catch (error) {
    const code = (error as { cause?: { code?: string } })?.cause?.code;
    if (
      phase === "prepare" ||
      ["EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"].includes(code ?? "")
    )
      throw new RetryableError("Could not reach the provider.");
    throw error;
  }
  // An error after a final POST can mean the provider published but lost the receipt.
  if (res.status === 429 || (phase === "prepare" && (res.status === 408 || res.status >= 500))) {
    throw new RetryableError(
      "Temporary provider error (HTTP " + res.status + ").",
      await retryAfter(res),
    );
  }
  if (res.status >= 500 || res.status === 408)
    throw new InputError(
      "Delivery uncertain (HTTP " + res.status + "). Check the platform before reposting.",
    );
  if (!res.ok)
    throw new InputError(
      "Provider returned HTTP " + res.status + ". Check account permissions and content.",
    );
  const id = res.headers.get("x-restli-id");
  if (id) return { id };
  try {
    return await res.json();
  } catch (error) {
    if (phase === "prepare") throw new RetryableError("Could not read the preparation response.");
    throw error;
  }
}
function result(id: unknown) {
  if (typeof id === "string" && id.trim()) return id.trim();
  if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) return String(id);
  throw new InputError("Missing receipt. Check the platform before reposting.");
}
export type ProviderAccount = { externalId: string; token: string; graph: string };

async function sendDirect(post: Post, { externalId: user, token, graph }: ProviderAccount) {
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
      (await api(graph + "/" + commentId + "/replies", token, json({ message: body }))).id,
    );
  const data = await api(
    graph + "/" + user + "/messages",
    token,
    json({ recipient: { comment_id: commentId }, message: { text: body } }),
  );
  return result(data.message_id);
}

// Disconnect and delivery can run in separate Next.js bundles in the same process.
const runtime = globalThis as typeof globalThis & {
  postdockPreparations?: Map<AbortController, Post["accountId"]>;
};
const preparations = (runtime.postdockPreparations ??= new Map());

export function cancelPreparations(id: string) {
  for (const [controller, accountId] of preparations)
    if (accountId === id) controller.abort();
}

export async function preparePublication(post: Post, account: ProviderAccount) {
  const { channel, kind } = post;
  if (channel === "telegram" || channel === "linkedin" || kind === "reply" || kind === "private")
    return () => sendDirect(post, account);

  const controller = new AbortController();
  preparations.set(controller, post.accountId);
  try {
    return await prepareMedia(post, account, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    preparations.delete(controller);
  }
}

async function prepareMedia(post: Post, account: ProviderAccount, signal: AbortSignal) {
  const { externalId: user, token, graph } = account;
  const { channel, kind, body, mediaUrl, mediaUrls, isAiGenerated } = post;
  const ig = channel === "instagram";
  const base = ig ? graph : threads;
  const endpoint = base + "/" + user + (ig ? "/media" : "/threads");
  const params: Record<string, string> = ig
    ? { caption: body }
    : { text: body, media_type: kind.toUpperCase() };
  async function createContainer(values: Record<string, string>) {
    const create = { method: "POST", body: new URLSearchParams(values), signal };
    return result((await api(endpoint, token, create, "prepare")).id);
  }
  if (ig && kind === "carousel") {
    if (!mediaUrls || mediaUrls.length < 2) throw new InputError("Carousel images are missing.");
    const children = [];
    for (const image_url of mediaUrls) {
      children.push(await createContainer({ image_url, is_carousel_item: "true" }));
    }
    params.media_type = "CAROUSEL";
    params.children = children.join(",");
  }
  if (ig && kind === "video") params.media_type = "REELS";
  if (ig && isAiGenerated) params.is_ai_generated = "true";
  if (mediaUrl) params[kind + "_url"] = mediaUrl;
  const creation_id = await createContainer(params);
  const field = ig ? "status_code" : "status";
  for (let i = 0; i < 30; i++) {
    await wait(i === 0 ? 1500 : 5000, undefined, { signal });
    const url = base + "/" + creation_id + "?fields=" + field;
    const status = (await api(url, token, { signal }, "prepare"))[field];
    if (status === "FINISHED") {
      return async () => {
        const data = await api(endpoint + "_publish", token, {
          method: "POST",
          body: new URLSearchParams({ creation_id }),
        });
        return result(data.id);
      };
    }
    if (status !== "IN_PROGRESS")
      throw new InputError("Container not ready. Check media format and public access.");
  }
  throw new RetryableError("Media processing timed out.");
}
