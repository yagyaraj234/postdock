import { and, asc, eq, lte } from "drizzle-orm";
import { z } from "zod";
import { activeAccount, withAccountLock } from "./accounts";
import { db } from "./db";
import { posts, socialReplyRules, socialReplyEvents } from "./schema";
import { InputError } from "./security";
import { engagementInput } from "./social-engagement";
import { youtubeComments, youtubeReply } from "./social/youtube";
import { redditRuleComments, redditReply } from "./social/reddit";
import { blueskyRuleComments, replyBluesky } from "./social/bluesky";

export const socialRuleInput = engagementInput.extend({
  keyword: z.string().trim().min(1).max(80),
  reply: z.string().trim().min(1).max(300),
  enabled: z.boolean(),
});
export async function saveSocialRule(value: z.infer<typeof socialRuleInput>) {
  const input = socialRuleInput.parse(value);
  return withAccountLock(input.accountId, async () => {
    const [post] = await db.select({channel:posts.channel}).from(posts).where(and(
      eq(posts.accountId,input.accountId),eq(posts.id,input.postId),eq(posts.status,"published")));
    if (!post || !["youtube","reddit","bluesky"].includes(post.channel)) throw new InputError("Choose a published YouTube, Reddit or Bluesky post on this account.");
    await activeAccount(input.accountId,post.channel);
    const [existing] = await db.select().from(socialReplyRules).where(eq(socialReplyRules.postId,input.postId));
    if (existing && existing.keyword === input.keyword && existing.reply === input.reply && existing.enabled === input.enabled) return existing;
    const values = {...input, cursor:null, activatedAt:new Date(), nextPoll:new Date()};
    const [rule] = await db.insert(socialReplyRules).values(values).onConflictDoUpdate({
      target:socialReplyRules.postId,set:values,
    }).returning();
    const {wake} = await import("./queue");
    wake();
    return rule;
  });
}
export async function listSocialRules(input: {accountId:string}) {
  return db.select().from(socialReplyRules).where(eq(socialReplyRules.accountId,z.uuid().parse(input.accountId)));
}

export async function nextSocialRulePoll() {
  const [rule] = await db.select({at:socialReplyRules.nextPoll}).from(socialReplyRules)
    .where(eq(socialReplyRules.enabled,true)).orderBy(asc(socialReplyRules.nextPoll)).limit(1);
  return rule?.at;
}

type CommentPage = {comments:{id:string,text:string,authorId?:string,createdAt?:string}[],cursor:string|null};
async function readPage(channel:string,token:string,remoteId:string,cursor:string|null):Promise<CommentPage> {
  if (channel==="reddit") return redditRuleComments(token,remoteId,cursor);
  if (channel==="bluesky") return blueskyRuleComments(token,remoteId,cursor);
  if (channel!=="youtube") throw new InputError("Unsupported rule channel");
  const page = await youtubeComments(token,remoteId,cursor ?? "");
  const comments: CommentPage["comments"] = [];
  for (const thread of page.items ?? []) {
    const item = thread.snippet?.topLevelComment;
    if (item?.id) comments.push({id:item.id,text:item.snippet?.textDisplay ?? "",authorId:item.snippet?.authorChannelId?.value,createdAt:item.snippet?.publishedAt});
  }
  return {comments,cursor:page.nextPageToken ?? null};
}

export async function pollSocialRules() {
  const [rule] = await db.select().from(socialReplyRules).where(eq(socialReplyRules.enabled,true))
    .orderBy(asc(socialReplyRules.nextPoll)).limit(1);
  if (!rule) return;
  if (+rule.nextPoll > Date.now()) return +rule.nextPoll - Date.now();
  const [claimed] = await db.update(socialReplyRules).set({nextPoll:new Date(Date.now()+300_000)})
    .where(and(eq(socialReplyRules.postId,rule.postId),eq(socialReplyRules.enabled,true),lte(socialReplyRules.nextPoll,new Date()))).returning();
  if (!claimed) return 1000;
  try {
    const [post] = await db.select({id:posts.remoteId,channel:posts.channel}).from(posts).where(and(
      eq(posts.id,rule.postId),eq(posts.accountId,rule.accountId),eq(posts.status,"published")));
    if (!post?.id) return 1000;
    const profile = await activeAccount(rule.accountId,post.channel);
    const {comments,cursor} = await readPage(post.channel,profile.token,post.id,claimed.cursor);
    for (const comment of comments) {
      if (comment.text.trim().toLowerCase() !== rule.keyword.toLowerCase()) continue;
      if (!comment.createdAt || !(Date.parse(comment.createdAt) > +rule.activatedAt) || !comment.authorId) continue;
      await withAccountLock(rule.accountId, async () => {
        const [current] = await db.select({enabled:socialReplyRules.enabled, activatedAt:socialReplyRules.activatedAt,channel:posts.channel})
          .from(socialReplyRules).innerJoin(posts,eq(posts.id,socialReplyRules.postId)).where(eq(posts.id,rule.postId));
        if (!current?.enabled || +current.activatedAt !== +rule.activatedAt) return;
        const account = await activeAccount(rule.accountId,current.channel);
        if (account.externalId === comment.authorId) return;
        const [event] = await db.insert(socialReplyEvents).values({postId:rule.postId,commentId:comment.id,status:"unconfirmed"})
          .onConflictDoNothing().returning();
        if (!event) return;
        // The authenticated page already established membership in this post.
        if (post.channel==="youtube") await youtubeReply(account.token,comment.id,rule.reply);
        else if (post.channel==="reddit") await redditReply(account.token,comment.id,rule.reply);
        else await replyBluesky(account.externalId,account.token,comment.id,rule.reply);
        await db.update(socialReplyEvents).set({status:"sent"}).where(and(eq(socialReplyEvents.postId,rule.postId),eq(socialReplyEvents.commentId,comment.id)));
      });
    }
    await db.update(socialReplyRules).set({cursor,nextPoll:new Date(Date.now()+(cursor ? 1000 : 300_000))})
      .where(and(eq(socialReplyRules.postId,rule.postId),eq(socialReplyRules.activatedAt,claimed.activatedAt),eq(socialReplyRules.nextPoll,claimed.nextPoll)));
  } catch {
    // Claimed events retain uncertain delivery across restarts. Never repeat an ambiguous send.
    console.error("Social reply rule poll failed. Check the provider before repeating a reply.");
  }
  return 1000;
}
