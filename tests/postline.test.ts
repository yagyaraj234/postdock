import test from "node:test";
import assert from "node:assert/strict";
import { seal, open } from "../lib/security";

test("sealed tokens are bound to the account", () => {
  process.env.ACCOUNT_KEY = "e".repeat(64);
  const encrypted = seal("secret", "instagram:1");
  assert.equal(open(encrypted, "instagram:1"), "secret");
  assert.throws(() => open(encrypted, "instagram:2"));
});

test("MCP requires a bearer secret and rejects foreign origins", async () => {
  process.env.DATABASE_URL = "postgres://localhost/postline_test";
  process.env.MCP_TOKEN = "b".repeat(64);
  process.env.APP_URL = "http://localhost:3467";
  const { POST } = await import("../app/mcp/route");
  const request = (headers: Record<string, string>) =>
    POST(new Request("http://localhost:3467/mcp", { method: "POST", headers }));
  assert.equal((await request({})).status, 401);
  assert.equal(
    (
      await request({
        origin: "https://wrong.example",
        authorization: "Bearer " + process.env.MCP_TOKEN,
      })
    ).status,
    403,
  );
});
