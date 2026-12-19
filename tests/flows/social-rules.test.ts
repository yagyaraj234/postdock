import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { resetDatabase, testDatabaseUrl } from "../database.mjs";

test("overlapping account rules dispatch one public reply for a replayed comment", {skip:!process.env.TEST_DATABASE_URL}, async t => {
  process.env.DATABASE_URL = testDatabaseUrl(process.env.TEST_DATABASE_URL).href;
  process.env.ACCOUNT_KEY = "1".repeat(64);
  const {db} = await import("../../lib/db");
  const {accounts, posts, socialReplyRules} = await import("../../lib/schema");
  const {seal,credentialIdentity} = await import("../../lib/security");
  const {saveSocialRule,pollSocialRules} = await import("../../lib/social-rules");
  const {drain} = await import("../../lib/queue");
  await drain(); // Drive the scheduler manually so the replay happens deterministically.
  t.after(async () => db.$client.end());
  await resetDatabase(db.$client);
  const destinations = [];
  for (const identity of ["owner-a","owner-b"]) {
    const [account] = await db.insert(accounts).values({channel:"youtube",externalId:identity,name:identity,
      token:seal(identity,credentialIdentity("youtube",identity).access)}).returning();
    const [post] = await db.insert(posts).values({channel:"youtube",kind:"video",body:"video",status:"published",
      remoteId:identity+"-video",accountId:account.id}).returning();
    const target = {accountId:account.id,postId:post.id};
    destinations.push(target);
    await saveSocialRule({...target,keyword:"LINK",reply:"Here you go",enabled:true});
  }
  await assert.rejects(saveSocialRule({...destinations[0],postId:destinations[1].postId,keyword:"link",reply:"wrong",enabled:true}));
  const unchanged = {...destinations[0],keyword:"LINK",reply:"Here you go",enabled:true};
  const original = await saveSocialRule(unchanged);
  assert.equal(+(await saveSocialRule(unchanged)).activatedAt,+original.activatedAt);
  const sent: string[] = [];
  const at = new Date(Date.now()+1).toISOString();
  t.mock.method(globalThis,"fetch", async (url: string, options:RequestInit) => {
    const endpoint = new URL(url);
    if (endpoint.pathname.endsWith("/videos")) return Response.json({items:[{statistics:{}}]});
    if (endpoint.pathname.endsWith("/commentThreads")) {
      const ownPost = endpoint.searchParams.get("videoId") === "owner-a-video";
      if (ownPost && !endpoint.searchParams.get("pageToken")) return Response.json({
        nextPageToken:"next",items:[{snippet:{topLevelComment:{id:"irrelevant",snippet:{textDisplay:"no"}}}}],
      });
      return Response.json({items:ownPost ? [{snippet:{topLevelComment:{id:"comment-1",snippet:{
        textDisplay:"Link",textOriginal:"Link",authorChannelId:{value:"viewer"},publishedAt:at,
      }}}}] : []});
    }
    assert.ok(endpoint.pathname.endsWith("/comments"));
    assert.equal(JSON.parse(String(options.body)).snippet.parentId,"comment-1");
    sent.push(new Headers(options.headers).get("authorization")!);
    return Response.json({id:"reply-1"});
  });
  for (let i=0;i<6;i++) {
    await db.update(socialReplyRules).set({nextPoll:new Date(0)}).where(eq(socialReplyRules.postId,destinations[i%2].postId));
    await pollSocialRules();
  }
  assert.deepEqual(sent,["Bearer owner-a"]);
  const delay = await pollSocialRules();
  assert.ok(delay && delay > 290_000 && delay <= 300_000);
});
