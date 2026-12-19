import test from "node:test";
import assert from "node:assert/strict";
import { redditMetrics, redditPublish } from "../lib/social/reddit";

test("submit a flaired text post to the selected community and return its receipt", async t => {
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/about")) return Response.json({data:{submission_type:"any"}});
    if (url.endsWith("/post_requirements")) return Response.json({is_flair_required:true});
    assert.equal(url, "https://oauth.reddit.com/api/submit");
    const form = new URLSearchParams(String(init.body));
    assert.equal(form.get("sr"), "postdock");
    assert.equal(form.get("flair_id"), "flair");
    assert.equal(form.get("kind"), "self");
    return Response.json({json:{errors:[],data:{id:"abc",name:"t3_abc"}}});
  });
  assert.deepEqual(await redditPublish("token",{subreddit:"postdock",title:"Hello",text:"Body",flairId:"flair"}), {id:"t3_abc",url:"https://www.reddit.com/r/postdock/comments/abc/"});
});

test("required community flair stops submission before provider creation", async t => {
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    methods.push(String(init.method));
    return Response.json(url.endsWith("/about") ? {data:{submission_type:"any"}} : {is_flair_required:true});
  });
  await assert.rejects(redditPublish("token",{subreddit:"postdock",title:"Hello"}), /requires flair/i);
  assert.ok(methods.every(method => method === "GET"));
});

test("an author-visible filtered submission reports moderation pending", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    data:{children:[{data:{score:0, removed_by_category:"automod_filtered"}}]},
  }));
  assert.deepEqual(await redditMetrics("token","t3_abc"), {
    score:0, comments:null, moderation:"awaiting moderation",
  });
});

test("rule pages use community listing cursors and only return direct comments on the selected post", async t => {
  const {redditRuleComments} = await import("../lib/social/reddit");
  t.mock.method(globalThis,"fetch",async (url:string) => {
    if (url.includes("/api/info")) return Response.json({data:{children:[{data:{name:"t3_ab",subreddit:"test"}}]}});
    assert.equal(new URL(url).searchParams.get("after"),"t1_old");
    const child = (name:string,parent_id:string) => ({kind:"t1",data:{name,parent_id,body:"Hello",author_fullname:"t2_user",created_utc:10}});
    return Response.json({data:{after:"t1_next",children:[child("t1_one","t3_ab"),child("t1_two","t1_one"),child("t1_three","t3_other")]}});
  });
  const page = await redditRuleComments("token","t3_ab","t1_old");
  assert.deepEqual(page.comments.map(item => item.id),["t1_one"]);
  assert.equal(page.cursor,"t1_next");
});
