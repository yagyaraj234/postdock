import { api, json } from "../providers";
import { serveMedia } from "../media";
import { InputError } from "../security";

const rpc = "https://bsky.social/xrpc/";
const collection = "app.bsky.feed.post";

function session(data: Record<string, string>) {
  if (!data.did || !data.handle || !data.accessJwt || !data.refreshJwt)
    throw new InputError("Bluesky returned an incomplete session.");
  const claims = JSON.parse(Buffer.from(data.accessJwt.split(".")[1], "base64url").toString());
  return { externalId: data.did, displayName: data.handle, accessToken: data.accessJwt,
    refreshToken: data.refreshJwt, expiresAt: new Date(claims.exp * 1000) };
}

export async function connectBluesky(handle: string, appPassword: string) {
  return session(await api(rpc + "com.atproto.server.createSession", undefined,
    json({ identifier: handle, password: appPassword }), "prepare"));
}

export async function refreshBluesky(refreshToken: string) {
  return session(await api(rpc + "com.atproto.server.refreshSession", refreshToken, { method: "POST" }, "prepare"));
}

type Ref = { uri: string; cid: string };
type Options = { images?: { bytes: Uint8Array<ArrayBuffer>; mimeType: string; alt: string }[]; reply?: { parent: Ref; root: Ref } };

export async function publishBluesky(did: string, token: string, text: string, options: Options = {}) {
  if (Array.from(new Intl.Segmenter().segment(text)).length > 300 || Buffer.byteLength(text) > 3000)
    throw new InputError("Bluesky posts allow 300 graphemes and 3000 UTF-8 bytes.");
  const facets = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>]+|(?<![\w@])@[a-z\d-]+(?:\.[a-z\d-]+)+/gi)) {
    const value = match[0].replace(/[.,;!?]+$/, "");
    const byteStart = Buffer.byteLength(text.slice(0, match.index));
    const feature = value.startsWith("@")
      ? { $type: "app.bsky.richtext.facet#mention", did: (await api(rpc + "com.atproto.identity.resolveHandle?handle=" + encodeURIComponent(value.slice(1)), undefined, {}, "prepare")).did }
      : { $type: "app.bsky.richtext.facet#link", uri: value };
    facets.push({ index: { byteStart, byteEnd: byteStart + Buffer.byteLength(value) }, features: [feature] });
  }
  const images = [];
  if ((options.images?.length ?? 0) > 4) throw new InputError("Bluesky accepts four images per post.");
  for (const item of options.images ?? []) {
    if (item.bytes.length > 1000000 || !item.mimeType.startsWith("image/")) throw new InputError("Invalid Bluesky image.");
    const { blob } = await api(rpc + "com.atproto.repo.uploadBlob", token,
      { method: "POST", headers: { "Content-Type": item.mimeType }, body: item.bytes }, "prepare");
    images.push({ alt: item.alt, image: blob });
  }
  const record = { $type: collection, text, createdAt: new Date().toISOString(), facets, reply: options.reply,
    embed: images.length ? { $type: "app.bsky.embed.images", images } : undefined };
  const { uri, cid } = await api(rpc + "com.atproto.repo.createRecord", token, json({ repo: did, collection, record }));
  const prefix = "at://" + did + "/" + collection + "/";
  if (!cid || typeof uri !== "string" || !uri.startsWith(prefix) || !/^[a-zA-Z0-9._:~-]+$/.test(uri.slice(prefix.length)))
    throw new InputError("Bluesky delivery uncertain. Check the profile before reposting.");
  return { id: uri, url: "https://bsky.app/profile/" + did + "/post/" + uri.slice(prefix.length) };
}

export async function readBlueskyPost(token: string, uri: string) {
  const { thread } = await api(rpc + "app.bsky.feed.getPostThread?depth=1&uri=" + encodeURIComponent(uri), token, {}, "prepare");
  if (thread?.post?.uri !== uri) throw new InputError("Bluesky post unavailable.");
  return thread;
}

export async function replyBluesky(did: string, token: string, parentUri: string, text: string) {
  const { post } = await readBlueskyPost(token, parentUri);
  const parent = { uri: post.uri, cid: post.cid };
  return publishBluesky(did, token, text, { reply: { parent, root: post.record.reply?.root ?? parent } });
}

import type { SocialProvider } from "./types";

function grant(value: ReturnType<typeof session>) {
  return { access_token: value.accessToken, refresh_token: value.refreshToken,
    expires_in: Math.max(0, Math.floor((value.expiresAt.getTime() - Date.now()) / 1000)) };
}
export async function login(identifier: string, password: string) {
  return grant(await connectBluesky(identifier, password));
}
export const bluesky: SocialProvider = {
  async refresh(token) { return grant(await refreshBluesky(token)); },
  async identify(token) {
    const { did, handle } = await api(rpc + "com.atproto.server.getSession", token, {}, "prepare");
    if (!did || !handle) throw new InputError("Missing Bluesky identity.");
    return { externalId: did, name: handle };
  },
  async publish(post, account) {
    if (post.kind === "text") return publishBluesky(account.externalId, account.token, post.body);
    const urls = post.kind === "image" ? [post.mediaUrl] : post.kind === "carousel" ? post.mediaUrls : [];
    if (!urls?.length || urls.length > 4) throw new InputError("Choose one to four Postdock image uploads.");
    const images = [];
    for (const [index, value] of urls.entries()) {
      const source = value && URL.canParse(value) ? new URL(value) : null;
      const id = source?.pathname.match(/^\/api\/media\/(\d{13}-[a-f0-9]{48}\.(?:png|jpg))$/)?.[1];
      if (!id || !source || source.origin !== process.env.APP_URL || source.username || source.password)
        throw new InputError("Select a Postdock image upload.");
      const response = await serveMedia(new Request(source), id);
      const size = Number(response.headers.get("content-length"));
      if (!response.ok || !size || size > 1000000) throw new InputError("Select a Postdock image upload up to 1 MB.");
      images.push({ bytes: new Uint8Array(await response.arrayBuffer()), mimeType: response.headers.get("content-type")!,
        alt: post.providerOptions?.altTexts?.[index] ?? post.providerOptions?.altText ?? "" });
    }
    return publishBluesky(account.externalId, account.token, post.body, { images });
  },
};

export async function blueskyDm(token: string, recipientDid: string, text: string) {
  if (!/^did:(?:plc|web):[a-zA-Z0-9.:%-]+$/.test(recipientDid) || !text.trim() ||
      Array.from(new Intl.Segmenter().segment(text)).length > 1000 || Buffer.byteLength(text) > 10000)
    throw new InputError("Choose a recipient DID and a message within Bluesky's limits.");
  const headers = { "atproto-proxy": "did:web:api.bsky.chat#bsky_chat" };
  const { convo } = await api(rpc + "chat.bsky.convo.getConvoForMembers?members=" +
    encodeURIComponent(recipientDid), token, { headers }, "prepare");
  if (!convo?.id || !convo.members?.some((member: {did: string}) => member.did === recipientDid))
    throw new InputError("Bluesky did not confirm the recipient.");
  const request = json({ convoId: convo.id, message: { text } });
  const result = await api(rpc + "chat.bsky.convo.sendMessage", token,
    { ...request, headers: { ...request.headers, ...headers } });
  if (typeof result.id !== "string" || !result.id) throw new InputError("Missing Bluesky message receipt. Check the conversation before resending.");
  return result.id;
}

export async function blueskyRuleComments(token: string, uri: string, cursor: string | null) {
  const query = new URLSearchParams({ reasons: "reply", limit: "100" });
  if (cursor) query.set("cursor", cursor);
  const page = await api(rpc + "app.bsky.notification.listNotifications?" + query, token, {}, "prepare");
  if (!Array.isArray(page.notifications)) throw new InputError("Bluesky notifications are unavailable.");
  const comments: { id: string; text: string; createdAt: string; authorId: string }[] = [];
  for (const item of page.notifications) {
    if (item?.reason !== "reply" || item.record?.reply?.parent?.uri !== uri ||
        typeof item.record.text !== "string" || typeof item.author?.did !== "string" ||
        typeof item.uri !== "string" || !item.uri.startsWith("at://" + item.author.did + "/" + collection + "/") ||
        typeof item.indexedAt !== "string" || !Number.isFinite(Date.parse(item.indexedAt))) continue;
    comments.push({ id: item.uri, text: item.record.text, createdAt: item.indexedAt, authorId: item.author.did });
  }
  return { comments, cursor: typeof page.cursor === "string" ? page.cursor : null };
}
