import assert from "node:assert/strict";
import test from "node:test";

export default function registerSocialAuth({ open, login, navigate, click, call, authorize, base }) {
  test("native social account connections validate callbacks, PKCE and the Bluesky session", async t => {
    const page = await open(t);
    await login(page);
    await navigate(page, "Connected accounts");
    for (const [name, host] of [["YouTube", "accounts.google.com"], ["Reddit", "www.reddit.com"], ["X", "x.com"]]) {
      const channel = name.toLowerCase();
      const callback = base + "/api/connect/" + channel;
      await click(page, "Add account");
      const url = await authorize(page, name, page.getByRole("dialog").getByRole("button", {name, exact: true}));
      assert.equal(url.hostname, host);
      assert.equal(url.searchParams.get("redirect_uri"), callback);
      const state = url.searchParams.get("state");
      assert.ok(state);
      const challenge = url.searchParams.get("code_challenge");
      if (channel === "x") {
        assert.equal(url.searchParams.get("code_challenge_method"), "S256");
        assert.match(challenge, /^[\w-]{43}$/);
      }
      const params = new URLSearchParams({code: challenge || "approved", state});
      const response = await page.request.get(callback + "?" + params, {maxRedirects:0});
      assert.equal(new URL(response.headers().location).searchParams.get("connection"), "success", name);
      const replay = await page.request.get(callback + "?" + params, {maxRedirects:0});
      assert.equal(new URL(replay.headers().location).searchParams.get("connection"), "expired", name);
      await page.goto(base + "/accounts");
    }
    await click(page, "Add account");
    const dialog = page.getByRole("dialog");
    await click(dialog, "Bluesky");
    await dialog.getByLabel("Bluesky handle").fill("studio.bsky.social");
    await dialog.getByLabel("Bluesky app password").fill("fixture-app-password");
    await click(dialog, "Connect");
    await dialog.waitFor({state:"hidden"});
    const accounts = await call("list_accounts");
    assert.deepEqual(accounts.filter(a => a.connected).map(a => a.channel).sort(), ["bluesky","reddit","x","youtube"]);
  });
}
