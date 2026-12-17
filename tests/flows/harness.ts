import { randomBytes, randomUUID } from "node:crypto";
import { after, before, mock } from "node:test";
import { resetDatabase, testDatabaseUrl } from "../database.mjs";

const secret = () => randomBytes(32).toString("hex");
Object.assign(process.env, {
  DATABASE_URL: testDatabaseUrl(process.env.TEST_DATABASE_URL).href,
  APP_URL: "http://127.0.0.1:3467", POSTDOCK_SIMULATION: "1", POSTDOCK_SIMULATE_STRICT_POLICY: "1", INSTAGRAM_APP_ID: "123",
  MCP_TOKEN: secret(), MCP_SCOPE: "full", ACCOUNT_KEY: secret(),
  INSTAGRAM_APP_SECRET: secret(), INSTAGRAM_VERIFY_TOKEN: secret(), INSTAGRAM_CONFIG_ID: "",
});
delete process.env.MCP_ACCOUNT_IDS;
const { db } = await import("../../lib/db");
const { POST } = await import("../../app/mcp/route");
const { drain } = await import("../../lib/queue");
const { connect } = await import("../../lib/accounts");

let simulateProvider: ((url: string, init: RequestInit) => Response | Promise<Response> | undefined) | undefined;
export function setProvider(provider: typeof simulateProvider) { simulateProvider = provider; }

export const follows = new Map<string, unknown>();

before(async () => {
  await resetDatabase(db.$client);
  const subscriptions = new Map<string, string[]>();
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.includes("/me/assigned_instagram_accounts?")) {
      const id = new Headers(init.headers).get("Authorization")!.slice(-3);
      return Response.json({ data: [{ id, username: "user" + id }] });
    }
    if (url.includes("/me?")) {
      const id = new Headers(init.headers).get("Authorization")!.slice(-3);
      return Response.json({ user_id: id, username: "user" + id });
    }
    if (url.includes("/subscribed_apps")) {
      if (init.method === "POST") {
        const fields = new URLSearchParams(String(init.body)).get("subscribed_fields");
        subscriptions.set(url, fields?.split(",") ?? []);
        return Response.json({ success: true });
      }
      return Response.json({ data: [{ id: process.env.INSTAGRAM_APP_ID, subscribed_fields: subscriptions.get(url) }] });
    }
    const lookup = url.match(/\/(\d+)\?fields=is_user_follow_business$/);
    if (lookup) {
      const profile = new Headers(init.headers).get("Authorization")!.slice(-3);
      const result = follows.get(profile + ":" + lookup[1]);
      return Response.json({ id: lookup[1], is_user_follow_business: typeof result === "function" ? await result() : result });
    }
    const stories = url.match(/\/(\d+)\/stories\?/);
    if (stories) return Response.json({ data: ["01", "02", "03", "04"].map(i => ({
      id: stories[1] + i, owner: { id: i === "04" ? "999" : stories[1] },
      timestamp: new Date(Date.now() - (i === "03" ? 86400000 : 60000)).toISOString(),
    })) });
    const media = url.match(/\/(\d+)77\?fields=id,owner,permalink$/);
    if (media) return Response.json({
      id: media[1] + "77", owner: { id: media[1] }, permalink: "https://www.instagram.com/reel/example" + media[1] + "/",
    });
    const simulated = simulateProvider?.(url, init);
    if (simulated) return simulated;
    throw Error("Unexpected provider request");
  });
});
after(async () => {
  await drain();
  await db.$client.end();
  mock.restoreAll();
});

export function profile(externalId = "101") {
  return connect({ channel: "instagram", token: randomUUID() + externalId });
}

export async function call(name: string, args = {}) {
  const response = await POST(new Request("http://localhost:3467/mcp", {
    method: "POST",
    headers: {
      authorization: "Bearer " + process.env.MCP_TOKEN,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  }));
  const { result, error } = await response.json();
  if (error || result.isError) throw Error(error?.message ?? result.content[0].text);
  return JSON.parse(result.content[0].text);
}
