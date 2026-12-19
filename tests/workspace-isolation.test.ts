import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq } from "drizzle-orm";
import { resetDatabase, testDatabaseUrl } from "./database.mjs";

const target = process.env.TEST_DATABASE_URL;

test("two workspaces cannot read, connect, or mutate each other's foundation data", { skip: !target, timeout: 20000 }, async (t) => {
  process.env.DATABASE_URL = testDatabaseUrl(target).href;
  process.env.APP_URL = "http://localhost:3467";
  process.env.ACCOUNT_KEY = "e".repeat(64);
  process.env.PUBLIC_SIGNUP_ENABLED = "0";
  const { db } = await import("../lib/db");
  const { accounts, posts } = await import("../lib/schema");
  const { createWorkspace, ensureLegacyWorkspace } = await import("../lib/workspace");
  const {
    activeWorkspaceAccount,
    connectWorkspace,
    listWorkspaceAccounts,
  } = await import("../lib/accounts");
  const {
    saveWorkspacePost,
    listWorkspacePosts,
    cancelWorkspacePost,
  } = await import("../lib/service");
  t.after(async () => {
    await resetDatabase(db.$client);
    await db.$client.end();
  });
  await resetDatabase(db.$client);

  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (url.endsWith("userinfo")) {
      const authorization = new Headers(options.headers).get("authorization") ?? "";
      const externalId = authorization.includes("shared") ? "shared-profile" : "other-profile";
      return Response.json({ sub: externalId, name: externalId });
    }
    throw new Error("Unexpected provider call in workspace isolation test");
  });

  const first = await createWorkspace("First");
  const second = await createWorkspace("Second");
  const owner = await ensureLegacyWorkspace();
  const firstAccount = await connectWorkspace(first, {
    channel: "linkedin",
    token: "token-shared-first",
  });
  const [beforeConflict] = await db.select().from(accounts).where(eq(accounts.id, firstAccount.id));
  await assert.rejects(
    connectWorkspace(second, { channel: "linkedin", token: "token-shared-second" }),
    /another workspace/,
  );
  const [afterConflict] = await db.select().from(accounts).where(eq(accounts.id, firstAccount.id));
  assert.equal(afterConflict.token, beforeConflict.token);
  assert.equal(afterConflict.workspaceId, first.id);

  const reconnected = await connectWorkspace(first, {
    channel: "linkedin",
    token: "token-shared-reconnect",
  });
  assert.equal(reconnected.id, firstAccount.id);
  const active = await activeWorkspaceAccount(first, firstAccount.id, "linkedin");
  assert.equal(active.token, "token-shared-reconnect");

  const secondAccount = await connectWorkspace(second, {
    channel: "linkedin",
    token: "token-other-second",
  });
  await db.insert(accounts).values({
    id: randomUUID(),
    workspaceId: null,
    channel: "linkedin",
    externalId: "legacy-profile",
    name: "Legacy",
    token: null,
  });

  const firstLists = await listWorkspaceAccounts(first);
  const secondLists = await listWorkspaceAccounts(second);
  const ownerLists = await listWorkspaceAccounts(owner);
  assert.deepEqual(firstLists.map((row) => row.id), [firstAccount.id]);
  assert.deepEqual(secondLists.map((row) => row.id), [secondAccount.id]);
  assert.ok(ownerLists.some((row) => row.externalId === "legacy-profile"));
  assert.ok(!firstLists.some((row) => row.externalId === "legacy-profile"));

  await assert.rejects(
    saveWorkspacePost(first, {
      accountId: secondAccount.id,
      channel: "linkedin",
      kind: "text",
      body: "Foreign account",
      action: "draft",
    }),
    /Connect an active account/,
  );
  const firstPost = await saveWorkspacePost(first, {
    accountId: firstAccount.id,
    channel: "linkedin",
    kind: "text",
    body: "First workspace draft",
    action: "draft",
  });
  const secondPost = await saveWorkspacePost(second, {
    accountId: secondAccount.id,
    channel: "linkedin",
    kind: "text",
    body: "Second workspace draft",
    action: "draft",
  });
  assert.equal(firstPost.workspaceId, first.id);
  assert.equal(secondPost.workspaceId, second.id);
  assert.deepEqual((await listWorkspacePosts(first)).map((row) => row.id), [firstPost.id]);
  assert.deepEqual((await listWorkspacePosts(second)).map((row) => row.id), [secondPost.id]);

  await assert.rejects(
    cancelWorkspacePost(first, { id: secondPost.id, revision: secondPost.revision }),
    /Post changed or already sent/,
  );
  const [unchanged] = await db.select().from(posts).where(eq(posts.id, secondPost.id));
  assert.equal(unchanged.status, "draft");
  assert.equal(unchanged.workspaceId, second.id);
});
