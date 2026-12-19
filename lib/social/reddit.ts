import { api, ProviderRejectedError } from "../providers";
import { InputError } from "../security";

const origin = "https://oauth.reddit.com";
const userAgent = () => process.env.REDDIT_USER_AGENT || "web:postdock:1.0";
const scopes = "identity read submit";

export function redditAuthorize(state: string, redirectUri: string) {
  const clientId = process.env.REDDIT_APP_ID;
  if (!clientId) throw new InputError("Configure the Reddit application ID.");
  return "https://www.reddit.com/api/v1/authorize?" + new URLSearchParams({
    client_id: clientId, state, redirect_uri: redirectUri, response_type: "code",
    duration: "permanent", scope: scopes,
  });
}

async function tokenExchange(form: Record<string,string>) {
  const id = process.env.REDDIT_APP_ID;
  const secret = process.env.REDDIT_APP_SECRET;
  if (!id || !secret) throw new InputError("Configure the Reddit application.");
  const result = await api("https://www.reddit.com/api/v1/access_token", undefined, {
    method: "POST", headers: {Authorization: "Basic " + Buffer.from(id + ":" + secret).toString("base64"), "User-Agent":userAgent()},
    body: new URLSearchParams(form),
  });
  if (!result?.access_token) throw new InputError("Reddit did not issue an access token.");
  return result;
}

export const redditExchange = (code: string, redirectUri: string) =>
  tokenExchange({grant_type:"authorization_code", code, redirect_uri:redirectUri});
export const redditRefresh = (refreshToken: string) =>
  tokenExchange({grant_type:"refresh_token", refresh_token:refreshToken});

async function request(token: string, path: string, form?: Record<string,string>) {
  const result = await api(origin + path, token, {
    headers: {"User-Agent":userAgent()}, method: form ? "POST" : "GET",
    body: form ? new URLSearchParams({...form, api_type:"json"}) : undefined,
  });
  const error = result?.json?.errors?.[0];
  if (error) throw new ProviderRejectedError("Reddit rejected the request: " + String(error[0]).replace(/[^A-Z_]/g,"").slice(0,64));
  return result;
}

export async function redditIdentity(token: string) {
  const me = await request(token,"/api/v1/me");
  if (!me.id || !me.name) throw new InputError("Reddit identity unavailable.");
  return {externalId:String(me.id),displayName:String(me.name)};
}

export async function redditPublish(token: string, post: {subreddit:string;title:string;text?:string;url?:string;flairId?:string}) {
  if (!/^[A-Za-z0-9_]{2,21}$/.test(post.subreddit) || !post.title.trim() || post.title.length > 300)
    throw new InputError("Enter a valid subreddit and a title of up to 300 characters.");
  if (post.url && !/^https?:\/\//i.test(post.url)) throw new InputError("Enter an HTTP or HTTPS link.");
  const community = "/r/" + post.subreddit;
  const [about, rules] = await Promise.all([
    request(token, community + "/about"),
    request(token, "/api/v1/" + post.subreddit + "/post_requirements"),
  ]);
  const kind = post.url ? "link" : "self";
  if (["self", "link"].includes(about.data?.submission_type) && about.data.submission_type !== kind)
    throw new ProviderRejectedError("This community does not accept this post format.");
  if (rules.is_flair_required && !post.flairId)
    throw new ProviderRejectedError("This community requires flair.");
  if (post.title.length < (rules.title_text_min_length ?? 0) || post.title.length > (rules.title_text_max_length ?? 300))
    throw new ProviderRejectedError("The title length does not meet this community's requirements.");
  if (kind === "self" && ((rules.body_restriction_policy === "required" && !post.text?.trim()) ||
      (rules.body_restriction_policy === "notAllowed" && post.text)))
    throw new ProviderRejectedError("The post body does not meet this community's requirements.");
  const data = (await request(token,"/api/submit",{
    sr:post.subreddit,title:post.title,...(post.url ? {kind:"link",url:post.url} : {kind:"self",text:post.text || ""}),
    ...(post.flairId ? {flair_id:post.flairId} : {}),
  })).json?.data;
  if (!data?.id || !/^[a-z0-9]+$/i.test(data.id)) throw new Error("Reddit returned no submission receipt. Check Reddit before retrying.");
  return {id:"t3_" + data.id,url:"https://www.reddit.com/r/" + post.subreddit + "/comments/" + data.id + "/"};
}

function submissionId(receipt: string) {
  if (!/^t3_[a-z0-9]+$/i.test(receipt)) throw new InputError("Invalid Reddit submission ID.");
  return receipt.slice(3);
}

export async function redditComments(token:string,receipt:string) {
  const result = await request(token,"/comments/" + submissionId(receipt) + "?raw_json=1");
  return result[1]?.data?.children ?? [];
}

export async function redditMetrics(token:string,receipt:string) {
  submissionId(receipt);
  const item = (await request(token,"/api/info?id=" + receipt)).data?.children?.[0]?.data;
  const moderation = item?.removed_by_category === "automod_filtered" ? "awaiting moderation"
    : item?.removed_by_category ? "removed" : item?.approved_at_utc ? "approved" : "unconfirmed";
  return {score:item?.score ?? null,comments:item?.num_comments ?? null,moderation};
}

export async function redditReply(token:string,parentFullname:string,text:string) {
  if (!/^t[13]_[a-z0-9]+$/i.test(parentFullname) || !text.trim()) throw new InputError("Supply a Reddit comment or submission and reply text.");
  const data = await request(token,"/api/comment",{thing_id:parentFullname,text});
  const id = data.json?.data?.things?.[0]?.data?.name;
  if (!id) throw new Error("Reddit returned no reply receipt. Check Reddit before retrying.");
  return String(id);
}

export const reddit: import("./types").SocialProvider = {
  authorize: input => redditAuthorize(input.state, input.redirectUri),
  exchange: (input, code) => redditExchange(code, input.redirectUri),
  refresh: redditRefresh,
  async identify(token) {
    const {externalId, displayName} = await redditIdentity(token);
    return {externalId, name: displayName};
  },
  publish(post, account) {
    const options = post.providerOptions;
    return redditPublish(account.token, {
      title: String(options?.title ?? ""), subreddit: String(options?.subreddit ?? ""),
      text: post.body, url: options?.linkUrl || undefined, flairId: options?.flairId || undefined,
    });
  },
};

export async function redditRuleComments(token: string, receipt: string, cursor: string | null) {
  submissionId(receipt);
  if (cursor && !/^t1_[a-z0-9]+$/i.test(cursor)) throw new InputError("Invalid Reddit comment cursor.");
  const listing = await request(token, "/api/info?id=" + receipt);
  const post = listing.data?.children?.[0]?.data;
  if (post?.name !== receipt || !/^[a-z0-9_]{1,21}$/i.test(post.subreddit))
    throw new InputError("Reddit did not confirm the submission's community.");
  const query = new URLSearchParams({ limit: "100", raw_json: "1" });
  if (cursor) query.set("after", cursor);
  const page = await request(token, "/r/" + post.subreddit + "/comments?" + query);
  if (!Array.isArray(page.data?.children)) throw new InputError("Reddit returned no comment listing.");
  const comments: {id:string; text:string; createdAt?:string; authorId?:string}[] = [];
  for (const {kind, data} of page.data.children) {
    if (kind !== "t1" || data?.parent_id !== receipt || typeof data.body !== "string" ||
        !/^t1_[a-z0-9]+$/i.test(data.name) || !Number.isFinite(data.created_utc)) continue;
    comments.push({id:data.name, text:data.body, authorId:data.author_fullname?.replace(/^t2_/, ""),
      createdAt:new Date(data.created_utc * 1000).toISOString()});
  }
  return {comments, cursor: typeof page.data.after === "string" ? page.data.after : null};
}
