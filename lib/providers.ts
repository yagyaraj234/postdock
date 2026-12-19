import { socialFormats } from "./social/capabilities";
import type { RichPost } from "./flow-rich";
import { setTimeout as wait } from "node:timers/promises";
import { InputError } from "./security";
import { instagramContainerStates, type Post } from "./schema";
import { signR2Media } from "./r2-media";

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
export class ProviderRejectedError extends InputError {}
export class RecipientRejectedError extends ProviderRejectedError {}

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
  if (res.status === 400 && url.endsWith("/messages") && process.env.POSTDOCK_SIMULATION === "1") {
    const result = await res.json().catch(() => null);
    if (result?.error?.code === "SIMULATED_RECIPIENT_REJECTION")
      throw new RecipientRejectedError("The recipient rejected this private reply.");
  }
  if (!res.ok)
    throw new ProviderRejectedError(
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
type PreparedPublication = ((participantId?: string) => Promise<string | {id: string; url: string}>) & { instagramContainerId?: string };

export async function readInstagramContainerStatus(id: string, { graph, token }: ProviderAccount) {
  if (!/^\d{1,50}$/.test(id)) throw new InputError("Invalid Instagram container ID.");
  try {
    const data = await api(graph + "/" + id + "?fields=id,status_code", token);
    const state = instagramContainerStates.find((value) => value === data?.status_code);
    if (data?.id === id && state) return state;
  } catch (error) {
    if (error instanceof InputError) throw error;
  }
  throw new InputError("Could not verify the Instagram container status.");
}

async function sendDirect(post: RichPost, { externalId: user, token, graph }: ProviderAccount, participantId?: string) {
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
  const message = post.richMessage ?? { text: body };
  if (post.richMessage && post.richLinks) post.richMessage.cards = post.richLinks;
  const data = await api(
    graph + "/" + user + "/messages",
    token,
    json({ recipient: participantId ? { id: participantId } : { comment_id: commentId }, message }),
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

export async function preparePublication(post: Post, account: ProviderAccount): Promise<PreparedPublication | undefined> {
  const { channel, kind } = post;
  if (post.isTrialReel && (channel !== "instagram" || kind !== "video"))
    throw new InputError("Trial mode requires an Instagram Reel.");
  const formats = socialFormats(channel);
  if (formats && !formats.some(value => value === kind)) throw new InputError("Unsupported post format for this channel.");
  const provider = formats && (await import("./social/registry")).socialProvider(channel);
  if (provider) return () => provider.publish(post, account);
  if (channel === "telegram" || channel === "linkedin" || kind === "reply" || kind === "private")
    return (participantId) => sendDirect(post, account, participantId);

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
  const { channel, kind, body, mediaUrls, isAiGenerated, r2Media } = post;
  const ig = channel === "instagram";
  const privateMedia = ig ? r2Media : null;
  const base = ig ? graph : threads;
  const endpoint = base + "/" + user + (ig ? "/media" : "/threads");
  const params: Record<string, string> = ig
    ? { caption: body }
    : { text: body, media_type: kind.toUpperCase() };
  async function createContainer(values: Record<string, string>) {
    const create = { method: "POST", body: new URLSearchParams(values), signal };
    return result((await api(endpoint, token, create, "prepare")).id);
  }
  async function waitForContainers(ids: string[]) {
    const field = ig ? "status_code" : "status";
    let pending = ids;
    for (let i = 0; i < 30 && pending.length; i++) {
      await wait(i === 0 ? 1500 : 5000, undefined, { signal });
      const states = await Promise.all(pending.map(async (id) =>
        (await api(base + "/" + id + "?fields=" + field, token, { signal }, "prepare"))[field],
      ));
      pending = pending.filter((_, index) => {
        const status = states[index];
        if (status === "FINISHED") return false;
        if (status !== "IN_PROGRESS")
          throw new InputError("Container not ready. Check media format and public access.");
        return true;
      });
    }
    if (pending.length) throw new RetryableError("Media processing timed out.");
  }
  if (ig && kind === "carousel") {
    const slides = privateMedia ?? mediaUrls?.map((url) => ({ kind: "image" as const, url }));
    if (!slides || slides.length < 2) throw new InputError("Carousel media is missing.");
    const children: string[] = [];
    const videos: string[] = [];
    for (const slide of slides) {
      const url = "id" in slide ? await signR2Media(slide.id, slide.locationId) : slide.url;
      const child = await createContainer(slide.kind === "video"
        ? { video_url: url, media_type: "VIDEO", is_carousel_item: "true" }
        : { image_url: url, is_carousel_item: "true" });
      children.push(child);
      if (slide.kind === "video") videos.push(child);
    }
    await waitForContainers(videos);
    params.media_type = "CAROUSEL";
    params.children = children.join(",");
  } else {
    const asset = privateMedia?.find(({ role }) => role !== "cover");
    const mediaUrl = asset ? await signR2Media(asset.id, asset.locationId) : post.mediaUrl;
    if (mediaUrl) params[kind + "_url"] = mediaUrl;
  }
  if (ig && kind === "video") {
    params.media_type = "REELS";
    if (post.isTrialReel) params.trial_params = JSON.stringify({ graduation_strategy: "MANUAL" });
    const cover = privateMedia?.find(({ role }) => role === "cover");
    const coverUrl = cover ? await signR2Media(cover.id, cover.locationId) : post.coverUrl;
    if (coverUrl) params.cover_url = coverUrl;
  }
  if (ig && isAiGenerated) params.is_ai_generated = "true";
  let creation_id: string;
  try {
    creation_id = await createContainer(params);
  } catch (error) {
    // Keep the provider's status and the rejected classification; Postdock can't tell a trial refusal from other 4xx.
    if (post.isTrialReel && error instanceof ProviderRejectedError)
      throw new ProviderRejectedError(
        error.message + " Instagram refused the Trial Reel request, so no standard Reel was sent. If Trial isn't available for this profile, turn off Trial Reel to send a standard Reel.",
      );
    throw error;
  }
  if (ig && !/^\d{1,50}$/.test(creation_id)) throw new InputError("Instagram did not return a valid container ID.");
  await waitForContainers([creation_id]);
  const publish = async () => {
    const data = await api(endpoint + "_publish", token, {
      method: "POST",
      body: new URLSearchParams({ creation_id }),
    });
    return result(data.id);
  };
  return ig ? Object.assign(publish, { instagramContainerId: creation_id }) : publish;
}
