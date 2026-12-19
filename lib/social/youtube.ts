const api = "https://www.googleapis.com/youtube/v3";
const headers = (token: string) => ({ Authorization: "Bearer " + token });

export function youtubeAuthorize(clientId: string, redirectUri: string, state: string) {
  const params = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, state, response_type: "code",
    access_type: "offline", prompt: "consent", scope: "https://www.googleapis.com/auth/youtube.force-ssl",
  });
  return "https://accounts.google.com/o/oauth2/v2/auth?" + params;
}

async function request(url: string, init: RequestInit) {
  const response = await fetch(url, { ...init, redirect: "error" });
  if (!response.ok) throw new Error("YouTube request failed (HTTP " + response.status + ")");
  return response;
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
  const result = await (await request(session, options)).json();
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
  return (await request(api + "/comments?part=snippet", { method: "POST", headers: { ...headers(token), "Content-Type": "application/json" }, body: JSON.stringify({ snippet: { parentId, textOriginal: text } }) })).json();
}
