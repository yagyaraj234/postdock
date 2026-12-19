import test from "node:test";
import assert from "node:assert/strict";
import { redditPublish } from "../lib/social/reddit";

test("submit a flaired text post to the selected community and return its receipt", async t => {
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://oauth.reddit.com/api/submit");
    const form = new URLSearchParams(String(init.body));
    assert.equal(form.get("sr"), "postdock");
    assert.equal(form.get("flair_id"), "flair");
    assert.equal(form.get("kind"), "self");
    return Response.json({json:{errors:[],data:{id:"abc",name:"t3_abc"}}});
  });
  assert.deepEqual(await redditPublish("token",{subreddit:"postdock",title:"Hello",text:"Body",flairId:"flair"}), {id:"t3_abc",url:"https://www.reddit.com/r/postdock/comments/abc/"});
});
