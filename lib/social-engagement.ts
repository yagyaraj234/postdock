import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { posts } from "./schema";
import { activeAccount } from "./accounts";
import { InputError } from "./security";
import { youtubeStatus, youtubeComments, youtubeReply } from "./social/youtube";
import { redditMetrics, redditComments, redditReply } from "./social/reddit";
import { xMetrics, xReplies, xReply, xDm } from "./social/x";
import { blueskyDm, readBlueskyPost, replyBluesky } from "./social/bluesky";

export const engagementInput = z.object({ accountId: z.uuid(), postId: z.uuid() });
export const replyInput = engagementInput.extend({ parentId: z.string().min(1).max(1024), text: z.string().trim().min(1).max(10000) });
async function destination(input: z.infer<typeof engagementInput>) {
  const {accountId,postId} = engagementInput.parse(input);
  const [post] = await db.select({channel: posts.channel, id: posts.remoteId}).from(posts)
    .where(and(eq(posts.id, postId), eq(posts.accountId,accountId), eq(posts.status,"published")));
  if (!post?.id) throw new InputError("Select a published post on this account.");
  const account = await activeAccount(accountId,post.channel);
  return { ...account, channel: post.channel, id: post.id };
}

type Comment = {id: string; text: string; recipientId?: string; createdAt?:string; authorId?:string};
// Providers can grant metrics and conversation access independently.
async function readParts<M, C>(metrics: Promise<M>, comments: Promise<C>) {
  const [m, c] = await Promise.allSettled([metrics, comments]);
  const warnings: string[] = [];
  if (m.status === "rejected") warnings.push("Metrics unavailable. Check provider access and quota.");
  if (c.status === "rejected") warnings.push("Comments unavailable. Check provider access and quota.");
  return {
    metrics: m.status === "fulfilled" ? m.value : null,
    items: c.status === "fulfilled" ? c.value : null,
    warnings,
  };
}
async function engagement({token,channel,id}: Awaited<ReturnType<typeof destination>>) {
  switch (channel) {
    case "youtube": {
      const {metrics: post, items: threads, warnings} = await readParts(youtubeStatus(token,id), youtubeComments(token,id));
      const comments: Comment[] = [];
      for (const thread of threads?.items ?? []) {
        const item = thread.snippet?.topLevelComment;
        if (item?.id) comments.push({id:item.id,text:item.snippet?.textDisplay ?? "",createdAt:item.snippet?.publishedAt,authorId:item.snippet?.authorChannelId?.value});
      }
      const privacyStatus = post?.status?.privacyStatus;
      const metrics = privacyStatus ? {...post?.statistics, privacyStatus} : post?.statistics ?? null;
      return {metrics,comments,warnings};
    }
    case "reddit": {
      const {metrics,items,warnings} = await readParts(redditMetrics(token,id), redditComments(token,id));
      const comments: Comment[] = [];
      for (const item of items ?? []) if (item.kind === "t1" && item.data?.name) comments.push({id:item.data.name,text:item.data.body ?? "",createdAt: Number.isFinite(item.data.created_utc) ? new Date(item.data.created_utc * 1000).toISOString() : undefined,authorId:item.data.author_fullname?.replace(/^t2_/, "")});
      return {metrics,comments,warnings};
    }
    case "bluesky": {
      const thread = await readBlueskyPost(token,id);
      const comments: Comment[] = [];
      for (const item of thread.replies ?? []) if(item.post?.uri) comments.push({id:item.post.uri,text:item.post.record?.text ?? "",recipientId:item.post.author?.did,authorId:item.post.author?.did,createdAt:item.post.record?.createdAt});
      const {likeCount,repostCount,replyCount,quoteCount} = thread.post;
      return {metrics:{likeCount,repostCount,replyCount,quoteCount},comments,warnings:[]};
    }
    case "x": {
      const {metrics,items: result,warnings} = await readParts(xMetrics(token,id), xReplies(token,id));
      const comments: Comment[] = [];
      for(const item of result?.data ?? []) if (item.id) comments.push({id:item.id,text:item.text ?? "",recipientId:item.author_id,authorId:item.author_id,createdAt:item.created_at});
      return {metrics,comments,warnings};
    }
    default: throw new InputError("This engagement view supports YouTube, Reddit, Bluesky and X.");
  }
}
export async function readEngagement(input: z.infer<typeof engagementInput>) {
  const data = await engagement(await destination(input));
  return {...data, refreshedAt:new Date().toISOString()};
}
export async function sendEngagementReply(input: z.infer<typeof replyInput>) {
  const {parentId,text} = replyInput.parse(input);
  const target = await destination(input);
  const {token,channel} = target;
  if (parentId !== target.id || channel === "youtube") {
    const {comments} = await engagement(target);
    if (!comments.some(item => item.id === parentId)) throw new InputError("Select a reply destination from this post.");
  }
  switch(channel) {
    case "youtube": return youtubeReply(token,parentId,text);
    case "reddit": return redditReply(token,parentId,text);
    case "bluesky": return replyBluesky(target.externalId,token,parentId,text);
    case "x": return xReply(token,parentId,text);
    default: throw new InputError("Public replies are unavailable for this channel.");
  }
}

export async function sendEngagementDm(input: z.infer<typeof replyInput>) {
  const {parentId,text} = replyInput.parse(input);
  const target = await destination(input);
  if (target.channel !== "x" && target.channel !== "bluesky") {
    throw new InputError("Comment-author messaging is available here for X and Bluesky.");
  }
  const {comments} = await engagement(target);
  const recipient = comments.find(comment => comment.id === parentId)?.recipientId;
  if (!recipient) throw new InputError("Select a comment with a visible author on this post.");
  return target.channel === "x"
    ? xDm(target.token, recipient, text)
    : blueskyDm(target.token, recipient, text);
}
