import { and, asc, eq, lte } from "drizzle-orm";
import { z } from "zod";
import { activeAccount, withAccountLock } from "./accounts";
import { db } from "./db";
import { posts, socialReplyRules, socialReplyEvents } from "./schema";
import { InputError } from "./security";
import { engagementInput, readEngagement, sendEngagementReply } from "./social-engagement";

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
    const values = {...input, activatedAt:new Date(), nextPoll:new Date()};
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

export async function pollSocialRules() {
  const [rule] = await db.select().from(socialReplyRules).where(eq(socialReplyRules.enabled,true))
    .orderBy(asc(socialReplyRules.nextPoll)).limit(1);
  if (!rule) return;
  if (+rule.nextPoll > Date.now()) return +rule.nextPoll - Date.now();
  const [claimed] = await db.update(socialReplyRules).set({nextPoll:new Date(Date.now()+300_000)})
    .where(and(eq(socialReplyRules.postId,rule.postId),eq(socialReplyRules.enabled,true),lte(socialReplyRules.nextPoll,new Date()))).returning();
  if (!claimed) return 1000;
  try {
    const {comments} = await readEngagement(rule);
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
        await sendEngagementReply({...rule,parentId:comment.id,text:rule.reply});
        await db.update(socialReplyEvents).set({status:"sent"}).where(and(eq(socialReplyEvents.postId,rule.postId),eq(socialReplyEvents.commentId,comment.id)));
      });
    }
  } catch {
    // Claimed events retain uncertain delivery across restarts. Never repeat an ambiguous send.
    console.error("Social reply rule poll failed. Check the provider before repeating a reply.");
  }
  return 1000;
}
