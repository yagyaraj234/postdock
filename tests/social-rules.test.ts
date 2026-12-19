import test from "node:test";
import assert from "node:assert/strict";
test("saving a social rule requires an explicit activation choice and keyword", async () => {
  process.env.DATABASE_URL ??= "postgres://localhost:1/no_connections";
  const { socialRuleInput } = await import("../lib/social-rules");
  const input = {accountId: crypto.randomUUID(), postId: crypto.randomUUID(), keyword: " link ", reply: "Thanks"};
  assert.equal(socialRuleInput.safeParse(input).success, false);
  assert.equal(socialRuleInput.parse({...input, enabled: false}).keyword, "link");
  assert.equal(socialRuleInput.safeParse({...input, enabled: true, keyword: " "}).success, false);
});
