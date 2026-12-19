import assert from "node:assert/strict";
import test from "node:test";
import { testDatabaseUrl } from "./database.mjs";

test("restart confirms a processing YouTube receipt without uploading again", {skip: !process.env.TEST_DATABASE_URL}, async t => {
  process.env.DATABASE_URL = testDatabaseUrl(process.env.TEST_DATABASE_URL).href;
  process.env.ACCOUNT_KEY = "1".repeat(64);
  const {db} = await import("../lib/db");
  t.after(() => db.$client.end());
  const {posts} = await import("../lib/schema");
  const {connect} = await import("../lib/accounts");
  const {recoverStaleDeliveries, nextYoutubeReconciliation, checkYoutubeReconciliation} = await import("../lib/delivery");
  const {listPosts} = await import("../lib/service");
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    methods.push(init.method || "GET");
    return Response.json({items: [String(url).includes("channels?") ? {id:"channel-a", snippet:{title:"Example"}} :
      {id:"accepted", status:{uploadStatus:"processed", privacyStatus:"private"}}]});
  });
  const account = await connect({channel:"youtube", token:"test-token"});
  const [row] = await db.insert(posts).values({channel:"youtube", kind:"video", body:"Example", accountId:account.id,
    providerOptions:{privacyStatus:"private"}, remoteId:"accepted", permalink:"https://www.youtube.com/watch?v=accepted",
    status:"sending", retryAt:new Date(0), updatedAt:new Date(0)}).returning();
  await recoverStaleDeliveries();
  const job = await nextYoutubeReconciliation();
  assert.equal(job?.id, row.id);
  await checkYoutubeReconciliation(job!);
  const [result] = (await listPosts({accountId:account.id})).filter(post => post.id === row.id);
  assert.equal(result.status, "published");
  assert.equal(result.remoteId, "accepted");
  assert.deepEqual(methods, ["GET","GET"]);
});
