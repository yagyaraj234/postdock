import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { resetDatabase,testDatabaseUrl } from "../database.mjs";

test("a due scheduled post publishes while another account's comment page is still loading",{skip:!process.env.TEST_DATABASE_URL,timeout:15000},async t=>{
  process.env.DATABASE_URL=testDatabaseUrl(process.env.TEST_DATABASE_URL).href;
  process.env.ACCOUNT_KEY="1".repeat(64);
  const {db}=await import("../../lib/db");
  const {accounts,posts}=await import("../../lib/schema");
  const {credentialIdentity,seal}=await import("../../lib/security");
  const {saveSocialRule}=await import("../../lib/social-rules");
  const {wake,drain}=await import("../../lib/queue");
  const pending=Promise.withResolvers<void>(), release=Promise.withResolvers<void>();
  let sends=0;
  t.after(async()=>{release.resolve();await drain();await db.$client.end();});
  await resetDatabase(db.$client);
  t.mock.method(globalThis,"fetch",async(url:string)=>{
    if(String(url).includes("commentThreads")) {
      pending.resolve();
      await release.promise;
      return Response.json({items:[]});
    }
    assert.ok(String(url).endsWith("sendMessage"));
    sends++;
    return Response.json({ok:true,result:{message_id:123}});
  });
  const profiles=await db.insert(accounts).values((["youtube","telegram"] as const).map(channel=>({
    channel,name:channel,externalId:"123",token:seal("fixture",credentialIdentity(channel,"123").access),
  }))).returning();
  const [video]=await db.insert(posts).values({accountId:profiles[0].id,channel:"youtube",kind:"video",body:"video",remoteId:"testvideo",status:"published"}).returning();
  await saveSocialRule({accountId:profiles[0].id,postId:video.id,enabled:true,reply:"hi",keyword:"hi"});
  await pending.promise;
  await db.insert(posts).values({accountId:profiles[1].id,channel:"telegram",kind:"text",body:"scheduled post",status:"scheduled",scheduledAt:new Date(Date.now()-1000)});
  wake();
  for(let i=0;i<100 && !sends;i++) await sleep(50);
  assert.equal(sends,1);
});
