// Loaded only by the isolated Next process. Never forward provider requests.
import { appendFileSync, existsSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { createHash, randomUUID } from "node:crypto";
const local = globalThis.fetch;
let followChecks = 0;
function record(event) {
  appendFileSync(process.env.RECEIPTS, JSON.stringify(event) + "\n");
}
const json = (data) => Response.json(data);
const deny = () => new Response(null, { status: 403 });
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input.url ?? input);
  if (url.origin === process.env.APP_URL) return local(input, options);
  const { hostname: host, pathname: path } = url;
  const auth = new Headers(options.headers).get("authorization");
  const body = options.body;
  if (host === "api.x.com" && auth?.startsWith("Bearer ")) {
    if (path === "/2/tweets/2202") return json({data:{public_metrics:{like_count:0}}});
    if (path === "/2/tweets/search/recent" && url.searchParams.get("query") === "in_reply_to_tweet_id:2202")
      return json({data:[{id:"3303",text:"Details?",author_id:"4404",created_at:"2026-01-02T00:00:00Z"}]});
    if (path === "/2/dm_conversations/with/4404/messages" && options.method === "POST" && JSON.parse(body).text === "Approved reply")
      return json({data:{dm_event_id:"5505"}});
  }
  const exchange = {
    "https://oauth2.googleapis.com/token": "youtube",
    "https://www.reddit.com/api/v1/access_token": "reddit",
    "https://api.x.com/2/oauth2/token": "x",
  }[url.href];
  if (exchange) {
    if (options.method !== "POST" || body.get("grant_type") !== "authorization_code" ||
      body.get("redirect_uri") !== process.env.APP_URL + "/api/connect/" + exchange) return deny();
    const expected = exchange === "x" ? createHash("sha256").update(body.get("code_verifier")).digest("base64url") : "approved";
    if (body.get("code") !== expected) return deny();
    return json({access_token:"simulated-" + exchange, refresh_token:"fixture-refresh", expires_in:7200});
  }
  const sessionToken = "test." + Buffer.from(JSON.stringify({exp:1999999999})).toString("base64url") + ".fixture";
  if (host === "bsky.social" && path === "/xrpc/com.atproto.server.createSession") {
    const data = JSON.parse(body);
    if (data.identifier !== "studio.bsky.social" || data.password !== "fixture-app-password") return deny();
    return json({did:"did:plc:studio", handle:"studio.bsky.social", accessJwt:sessionToken, refreshJwt:"fixture-refresh"});
  }
  if (host === "bsky.social" && path === "/xrpc/com.atproto.server.getSession" && auth === "Bearer " + sessionToken)
    return json({did:"did:plc:studio", handle:"studio.bsky.social"});
  const social = { "oauth.reddit.com": "reddit", "api.x.com": "x", "bsky.social": "bluesky", "www.googleapis.com": "youtube" }[host];
  if (social) {
    if (social === "youtube" && path === "/fixture-upload" && options.method === "PUT") {
      const bytes = await new Response(body).arrayBuffer();
      if (bytes.byteLength !== 24) return deny();
      record({ channel: social, operation: "publish" });
      return json({id:"testVideo123"});
    }
    if (auth !== "Bearer simulated-" + social) return deny();
    if (path === "/youtube/v3/channels") return json({items:[{id:"studio-channel",snippet:{title:"Test studio"}}]});
    if (path === "/youtube/v3/videos") return json({items:[{id:"testVideo123",status:{uploadStatus:"processed",privacyStatus:"unlisted"}}]});
    if (path === "/upload/youtube/v3/videos") {
      const meta = JSON.parse(body);
      if (meta.snippet.title !== "Studio update" || meta.status.privacyStatus !== "unlisted" || meta.status.selfDeclaredMadeForKids !== false) return deny();
      return new Response(null,{headers:{location:"https://www.googleapis.com/fixture-upload"}});
    }
    if (path === "/api/v1/me") return json({id:"studio-user",name:"teststudio"});
    if (path === "/r/teststudio/about") return json({data:{submission_type:"self"}});
    if (path === "/api/v1/teststudio/post_requirements") return json({is_flair_required:true});
    if (path === "/api/submit" && body.get("sr") === "teststudio" && body.get("flair_id") === "fixture-flair" && body.get("text") === "Studio update") {
      record({ channel:social, operation:"publish" });
      return json({json:{data:{id:"abc123"},errors:[]}});
    }
    if (path === "/2/users/me") return json({data:{id:"531",username:"studio"}});
    if (path === "/2/tweets" && JSON.parse(body).text === "Studio update") {
      record({ channel:social, operation:"publish" });
      return json({data:{id:"654321"}});
    }
    if (path === "/xrpc/com.atproto.server.getSession") return json({did:"did:plc:studio",handle:"studio.bsky.social"});
    if (path === "/xrpc/com.atproto.repo.createRecord") {
      const post = JSON.parse(body);
      if (post.repo !== "did:plc:studio" || post.record.text !== "Studio update") return deny();
      record({ channel:social, operation:"publish" });
      return json({uri:"at://did:plc:studio/app.bsky.feed.post/example", cid:"cid"});
    }
    return deny();
  }
  if (host === "graph.facebook.com") {
    if (path === "/v27.0/oauth/access_token") {
      const code = url.searchParams.get("code");
      if (
        (options.method ?? "GET") !== "GET" ||
        !["approved", "multiple", "unsubscribed"].includes(code) ||
        url.searchParams.get("client_id") !== process.env.INSTAGRAM_APP_ID ||
        url.searchParams.get("client_secret") !== process.env.INSTAGRAM_APP_SECRET ||
        url.searchParams.get("redirect_uri") !== process.env.APP_URL + "/api/connect/instagram"
      )
        return deny();
      return json({ access_token: randomUUID() + "-" + code });
    }
    if (!auth?.startsWith("Bearer ")) return deny();
    if (
      path === "/v27.0/me/assigned_instagram_accounts" &&
      (options.method ?? "GET") === "GET" &&
      url.searchParams.get("fields") === "id,username"
    ) {
      const data = [{ id: "303", username: "studio303" }];
      if (auth.endsWith("-multiple")) data.push({ id: "404", username: "studio404" });
      return json({ data });
    }
    if (
      path === "/v27.0/303/subscribed_apps" &&
      options.method === "POST" &&
      ["comments", "comments,messages,messaging_postbacks"].includes(body.get("subscribed_fields"))
    ) {
      if (auth.endsWith("-unsubscribed")) return deny();
      record({ path });
      return json({ success: true });
    }
    if (path === "/v27.0/303/subscribed_apps" && !body && auth.endsWith("-ads"))
      return json({ data: [{
        id: process.env.INSTAGRAM_APP_ID,
        subscribed_fields: ["comments", "messages", "messaging_postbacks"],
      }] });
    if (path === "/v27.0/303/media")
      return json({
        data: [{
          id: "30377",
          permalink: "https://www.instagram.com/reel/unified/",
          timestamp: "2026-11-30T12:00:00Z",
        }],
      });
    return deny();
  }
  if (path === "/refresh_access_token") {
    const expected = host === "graph.instagram.com" ? "ig_refresh_token" : "th_refresh_token";
    if (!url.searchParams.get("access_token") || url.searchParams.get("grant_type") !== expected)
      return deny();
    record({ refresh: expected });
    return json({ access_token: randomUUID(), expires_in: 5184000 });
  }
  if (path === "/oauth/v2/accessToken" && body.get("grant_type") === "refresh_token") {
    if (
      body.get("client_id") !== "linkedin" ||
      body.get("client_secret") !== process.env.LINKEDIN_APP_SECRET ||
      body.get("refresh_token") !== "fixture-refresh"
    )
      return deny();
    record({ refresh: "linkedin" });
    return json({
      access_token: randomUUID(),
      expires_in: 5184000,
      refresh_token: "fixture-rotated",
    });
  }
  if (["/oauth/access_token", "/oauth/v2/accessToken"].includes(path)) {
    const id = body.get("client_id");
    if (
      body.get("code") !== "approved" ||
      body.get("client_secret") !== process.env[id.toUpperCase() + "_APP_SECRET"] ||
      body.get("redirect_uri") !== process.env.APP_URL + "/api/connect/" + id
    )
      return deny();
    return json({
      access_token: randomUUID(),
      expires_in: 3600,
      refresh_token: id === "linkedin" ? "fixture-refresh" : undefined,
    });
  }
  if (path === "/access_token" && url.searchParams.has("access_token")) {
    return json({ access_token: randomUUID(), expires_in: 86400 });
  }
  if (host === "api.telegram.org") {
    const { chat_id, text, photo, video, caption } = JSON.parse(body);
    const method = path.split("/").pop();
    if (["sendMessage", "sendPhoto", "sendVideo"].includes(method)) {
      record({ method, chat_id, text, photo, video, caption });
      if (text === "Drain" || text === "Interrupted send") {
        while (!existsSync(process.env.RECEIPTS + ".release")) await wait(25);
      }
      if (chat_id === "91002") return deny();
      if (text === "Uncertain") return new Response(null, { status: 503 });
      if (text === "Limited" && !process.env.RATE_LIMIT_LIFTED)
        return Response.json({ parameters: { retry_after: 90 } }, { status: 429 });
      if (text === "Provider failure") return deny();
      if (text === "No receipt") return json({ result: {} });
      return json({ result: { message_id: 55 } });
    }
    if (path.endsWith("/getChat") && /^-\d+$/.test(chat_id)) {
      const title = chat_id === "-100" ? "Long channel name ".repeat(6).trim() : "Chat " + chat_id;
      return json({ result: { id: Number(chat_id), title } });
    }
    return deny();
  }
  if (!auth) return deny();
  if (host === "api.linkedin.com" && path === "/v2/userinfo")
    return json({ sub: "member", name: "Taylor" });
  if (host === "graph.threads.net" && path === "/v1.0/me")
    return json({ id: "91", username: "threadstudio" });
  if (host === "api.linkedin.com" && path === "/v2/ugcPosts") {
    const payload = JSON.parse(body);
    record({
      author: payload.author,
      text: payload.specificContent["com.linkedin.ugc.ShareContent"].shareCommentary.text,
    });
    return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:123" } });
  }
  if (["graph.threads.net", "graph.instagram.com"].includes(host)) {
    if ((path.endsWith("/media") && options.method === "POST") || path.endsWith("/threads")) {
      const { caption, text, image_url, video_url, cover_url, media_type, is_carousel_item, children, is_ai_generated, trial_params, share_to_feed } = Object.fromEntries(body);
      let fixtureChildId;
      const media = { image_url, video_url, cover_url };
      for (const [key, mediaUrl] of Object.entries(media)) {
        if (!mediaUrl || !process.env.AWS_ENDPOINT_URL_S3) continue;
        const asset = new URL(mediaUrl);
        if (asset.origin === process.env.AWS_ENDPOINT_URL_S3 && asset.hostname === "127.0.0.1") {
          const file = await local(asset, { redirect: "error" });
          if (!file.ok) return deny();
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (bytes.length < 16) return deny();
          if (is_carousel_item === "true") fixtureChildId = String(800 + bytes[15]);
          media[key] = asset.origin + asset.pathname;
        }
      }
      record({ path, caption, text, ...media, media_type, is_carousel_item, children, is_ai_generated, trial_params, share_to_feed });
      if (caption === "Trial rejected" && trial_params) return deny();
      if (is_carousel_item === "true") return json({ id: fixtureChildId ?? image_url.match(/slide-(\d+)/)?.[1] ?? "799" });
      if (media_type === "CAROUSEL") return json({ id: "720" });
      return json({ id: "700" });
    }
    if (/\/(700|720|800)$/.test(path)) {
      if (path.endsWith("/800")) record({ fixtureVideoReady: true });
      const fields = url.searchParams.get("fields");
      if (fields === "id,status_code") return json({ id: path.split("/").at(-1), status_code: "FINISHED" });
      return json({ [fields]: "FINISHED" });
    }
    if (path.endsWith("/media_publish") && process.env.INSTAGRAM_PUBLISH_GATE && body.get("creation_id") === "700") {
      record({ path, creation_id: "700" });
      while (!existsSync(process.env.RECEIPTS + ".instagram-release")) await wait(25);
      const outcome = process.env.INSTAGRAM_PUBLISH_GATE;
      if (outcome === "rate-limit") return new Response(null, { status: 429 });
      if (outcome === "lost-receipt") return new Response(null, { status: 503 });
      return json({ id: "701" });
    }
    if (path.endsWith("/media_publish") && body.get("creation_id") === "720") {
      record({ path, creation_id: "720" });
      return json({ id: "701" });
    }
    if (path.endsWith("_publish") && body.get("creation_id") === "700") return json({ id: "701" });
  }
  if (host === "graph.instagram.com") {
    if (url.searchParams.get("fields") === "is_user_follow_business" && !auth.endsWith("-202")) {
      if (path.endsWith("/14101")) return json({ id: "14101", is_user_follow_business: followChecks++ ? true : undefined });
      if (path.endsWith("/14102")) return json({ id: "14102", is_user_follow_business: true });
    }
    if (path.endsWith("/10178") && url.searchParams.get("fields") === "id,owner,permalink")
      return json({ id: "10178", owner: { id: "101" } });
    const media = /\/(101|202)77$/.exec(path);
    if (media && url.searchParams.get("fields") === "id,owner,permalink") {
      const owner = media[1];
      return json({ id: owner + "77", owner: { id: owner }, permalink: "https://www.instagram.com/reel/example" + owner + "/" });
    }
    if (path.endsWith("/701/insights"))
      return json({ data: ["views", "reach", "likes", "shares", "saved"].map((name, i) =>
        ({ name, values: [{ value: [12, 8, 0, 1, 2][i] }] })) });
    if (path.endsWith("/me") && url.searchParams.get("fields") === "followers_count")
      return json({ followers_count: 56 });
    if (path.endsWith("/stories")) {
      const id = auth.endsWith("-202") ? "202" : "101";
      return json({ data: [{ id: id + "01", owner: { id }, timestamp: new Date(Date.now() - 60000).toISOString() }] });
    }
    if (path.endsWith("/media")) {
      const user = path.split("/").at(-2);
      const reel = {
        id: user + "77",
        caption: "New Reel",
        permalink: "https://www.instagram.com/reel/example" + user + "/",
        timestamp: "2026-11-30T12:00:00Z",
      };
      if (!url.searchParams.get("fields")?.split(",").includes("thumbnail_url")) return json({ data: [reel] });
      return json({ data: [
        { ...reel, media_type: "VIDEO", thumbnail_url: "https://cdn.example.test/reel-cover.jpg" },
        {
          id: user + "79",
          caption: "Photo post",
          permalink: "https://www.instagram.com/p/photo" + user + "/",
          timestamp: "2026-11-29T12:00:00Z",
          media_type: "IMAGE",
          media_url: "https://cdn.example.test/post-cover.jpg",
        },
      ] });
    }
    if (path.endsWith("/replies") || path.endsWith("/messages")) {
      const account = auth.endsWith("-202") ? "202" : "101";
      const { message, recipient } = JSON.parse(body);
      if (recipient?.id && process.env.SIMULATE_FLOW_RATE_LIMIT === "1") return new Response(null, { status: 429 });
      if (message?.attachment) {
        const { type, data } = message.attachment;
        message.attachment = { type, bytes: Buffer.from(data, "base64").length };
      }
      record({ path, account, message, recipient });
      if (message?.attachment?.type === "pdf" && process.env.SIMULATE_PDF_REJECTION === "1")
        return deny();
      return json({ id: "301", message_id: "302" });
    }
    if (path.endsWith("/me")) {
      const user_id = auth.endsWith("-404") ? "404" : auth.endsWith("-202") ? "202" : "101";
      return json({ user_id, username: "studio" + user_id });
    }
    if (path.endsWith("/subscribed_apps") && !body)
      return json({ data: [{
        id: process.env.INSTAGRAM_APP_ID,
        subscribed_fields: auth.endsWith("-missing-comments") ? ["messages", "messaging_postbacks"]
          : auth.endsWith("-404") ? ["comments"] : ["comments", "messages", "messaging_postbacks"],
      }] });
    if (path.endsWith("/subscribed_apps") && ["comments", "comments,messages,messaging_postbacks"].includes(body.get("subscribed_fields")))
      return json({ success: true });
  }
  return deny();
};
