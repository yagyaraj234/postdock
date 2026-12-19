import { serveMedia } from "../media";
const api = "https://www.googleapis.com/youtube/v3";
const headers = (token: string) => ({ Authorization: "Bearer " + token });

export function youtubeAuthorize(clientId: string, redirectUri: string, state: string) {
  const params = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, state, response_type: "code",
    access_type: "offline", prompt: "consent", scope: "https://www.googleapis.com/auth/youtube.force-ssl",
  });
  return "https://accounts.google.com/o/oauth2/v2/auth?" + params;
}

async function request(url: string, init: RequestInit, final = false, timeout = 30_000) {
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeout) });
  } catch (error) {
    if (final) throw error;
    const { RetryableError } = await import("../providers");
    throw new RetryableError("Temporary connection error while preparing the YouTube request.");
  }
  if (response.ok) return response;
  const { RetryableError, ProviderRejectedError } = await import("../providers");
  const { InputError } = await import("../security");
  const status = response.status;
  const reason = status === 403 ? (await response.json().catch(() => null))?.error?.errors?.[0]?.reason : undefined;
  if (status === 429 || ["quotaExceeded", "rateLimitExceeded", "userRateLimitExceeded"].includes(reason)) {
    const header = response.headers.get("retry-after") ?? "";
    const wait = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
    throw new RetryableError("YouTube quota or rate limit reached.", Number.isFinite(wait) ? Math.max(0, wait) : 0);
  }
  if (status >= 500 || status === 408) {
    if (!final) throw new RetryableError("Temporary YouTube error (HTTP " + status + ").");
    throw new InputError("Delivery uncertain (HTTP " + status + "). Check YouTube before reposting.");
  }
  throw new ProviderRejectedError("YouTube rejected the request (HTTP " + status + "). Check permissions and content.");
}

export async function youtubeExchange(params: URLSearchParams) {
  return (await request("https://oauth2.googleapis.com/token", { method: "POST", body: params })).json();
}

async function list(token: string, resource: string, query: Record<string,string>) {
  return (await request(api + "/" + resource + "?" + new URLSearchParams(query), { headers: headers(token) })).json();
}

export async function youtubeIdentity(token: string) {
  const result = await list(token, "channels", { part: "snippet", mine: "true" });
  const channel = result.items?.[0];
  if (!channel?.id || !channel.snippet?.title) throw new Error("No YouTube channel available");
  return { externalId: String(channel.id), displayName: String(channel.snippet.title) };
}

type Metadata = { title: string; description: string; privacyStatus: "public"|"unlisted"|"private"; madeForKids: boolean };

export async function youtubeBegin(token: string, metadata: Metadata, mime: string, size: number) {
  const response = await request("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST", headers: { ...headers(token), "Content-Type": "application/json", "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String(size) },
    body: JSON.stringify({ snippet: { title: metadata.title, description: metadata.description }, status: { privacyStatus: metadata.privacyStatus, selfDeclaredMadeForKids: metadata.madeForKids } }),
  });
  const session = response.headers.get("Location");
  if (!session) throw new Error("Missing YouTube upload session");
  return session;
}

export async function youtubeUpload(token: string, session: string, body: BodyInit, size: number, mime: string) {
  if (new URL(session).origin !== "https://www.googleapis.com") throw new Error("Invalid YouTube upload origin");
  const options = { method: "PUT", body, duplex: "half", headers: { ...headers(token), "Content-Type": mime, "Content-Length": String(size) } };
  const result = await (await request(session, options, true, 10 * 60_000)).json();
  if (!result.id) throw new Error("YouTube upload receipt missing");
  return String(result.id);
}

export async function youtubeStatus(token: string, id: string) {
  const result = await list(token, "videos", { part: "status,processingDetails,statistics,snippet", id });
  return result.items?.[0] ?? null;
}

export function youtubeComments(token: string, videoId: string, pageToken = "") {
  return list(token, "commentThreads", { part: "snippet,replies", videoId, pageToken, textFormat: "plainText" });
}

export async function youtubeReply(token: string, parentId: string, text: string) {
  return (await request(api + "/comments?part=snippet", { method: "POST", headers: { ...headers(token), "Content-Type": "application/json" }, body: JSON.stringify({ snippet: { parentId, textOriginal: text } }) }, true)).json();
}

import type { SocialProvider } from "./types";

export const youtube: SocialProvider = {
  authorize: ({clientId, redirectUri, state}) => youtubeAuthorize(clientId, redirectUri, state),
  exchange: ({clientId, clientSecret, redirectUri}, code) => youtubeExchange(new URLSearchParams({
    grant_type: "authorization_code", client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code,
  })),
  refresh: refreshToken => youtubeExchange(new URLSearchParams({
    grant_type: "refresh_token", client_id: process.env.YOUTUBE_APP_ID || "", client_secret: process.env.YOUTUBE_APP_SECRET || "", refresh_token: refreshToken,
  })),
  async identify(token) {
    const {externalId, displayName} = await youtubeIdentity(token);
    return { externalId, name: displayName };
  },
  async publish(post, {token}) {
    const options = (post as typeof post & {providerOptions?: Partial<Metadata>}).providerOptions;
    if (!options?.title || !options.privacyStatus || typeof options.madeForKids !== "boolean") throw new Error("Choose a YouTube title, visibility and audience");
    const source = new URL(post.mediaUrl || "");
    if (source.origin !== new URL(process.env.APP_URL || "").origin || !/^\/api\/media\/\d{13}-[a-f0-9]{48}\.(mp4|mov)$/.test(source.pathname)) throw new Error("Select a Postdock video upload");
    const video = await serveMedia(new Request(source), source.pathname.slice("/api/media/".length));
    if (!video.ok) throw new Error("Choose an available video from the Postdock library.");
    const size = Number(video.headers.get("Content-Length"));
    const mime = video.headers.get("Content-Type") || "";
    if (!video.body || !Number.isSafeInteger(size) || size <= 0 || !mime.startsWith("video/")) throw new Error("Video upload has no valid length or type");
    const session = await youtubeBegin(token, {title: options.title, privacyStatus: options.privacyStatus, madeForKids: options.madeForKids, description: post.body}, mime, size);
    const id = await youtubeUpload(token, session, video.body, size, mime);
    return {id, url: "https://www.youtube.com/watch?v=" + encodeURIComponent(id), processing: true};
  },
};

export async function youtubeProcessing(token: string, id: string, expectedVisibility: string) {
  const video = await youtubeStatus(token, id);
  switch (video?.status?.uploadStatus) {
    case "processed":
      return video.status.privacyStatus === expectedVisibility ? "published" : "failed";
    case "deleted":
    case "failed":
    case "rejected":
      return "failed";
    default:
      return "processing";
  }
}
