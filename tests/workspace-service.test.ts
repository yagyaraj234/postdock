import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { WorkspaceContext } from "../lib/workspace";

// Pure tests only: no query may reach a database or a social provider.
process.env.DATABASE_URL ??= "postgres://127.0.0.1:1/no_connections";

const userWorkspace: WorkspaceContext = {
  id: "20000000-0000-4000-8000-000000000001",
  name: "Test workspace",
  legacyKey: null,
  encryptedKey: "encrypted",
  keyVersion: 1,
  mode: "user",
};
const legacyWorkspace: WorkspaceContext = {
  ...userWorkspace,
  id: "10000000-0000-4000-8000-000000000001",
  legacyKey: "owner",
  mode: "legacy",
};

test("workspace conditions match exactly, except the legacy owner also sees null rows", async () => {
  const { workspaceCondition } = await import("../lib/workspace");
  const { posts } = await import("../lib/schema");
  const { PgDialect } = await import("drizzle-orm/pg-core");
  const dialect = new PgDialect();
  const user = dialect.sqlToQuery(workspaceCondition(posts.workspaceId, userWorkspace)!);
  assert.deepEqual(user.params, [userWorkspace.id]);
  assert.doesNotMatch(user.sql, /is null/i);
  const legacy = dialect.sqlToQuery(workspaceCondition(posts.workspaceId, legacyWorkspace)!);
  assert.deepEqual(legacy.params, [legacyWorkspace.id]);
  assert.match(legacy.sql, /is null/i);
});

test("workspace post and rule lists filter by workspace, legacy lists stay unscoped", async () => {
  const { listPosts, listWorkspacePosts, listRules, listWorkspaceRules } = await import("../lib/service");
  const posts = listWorkspacePosts(userWorkspace, {}).toSQL();
  assert.match(posts.sql, /"posts"\."workspace_id"/);
  assert.ok(posts.params.includes(userWorkspace.id));
  const legacyPosts = listPosts({}).toSQL();
  assert.doesNotMatch(legacyPosts.sql, /"posts"\."workspace_id"/);
  assert.ok(!legacyPosts.params.includes(userWorkspace.id));
  const rules = listWorkspaceRules(userWorkspace).toSQL();
  assert.match(rules.sql, /"rules"\."workspace_id"/);
  assert.ok(rules.params.includes(userWorkspace.id));
  const legacyRules = listRules().toSQL();
  assert.doesNotMatch(legacyRules.sql, /"rules"\."workspace_id"/);
  assert.ok(!legacyRules.params.includes(userWorkspace.id));
});

test("workspace posts reject non-foundation channels before any database work", async () => {
  const { saveWorkspacePost } = await import("../lib/service");
  const { InputError } = await import("../lib/security");
  for (const channel of ["youtube", "reddit", "bluesky", "x", "telegram"] as const) {
    await assert.rejects(
      saveWorkspacePost(userWorkspace, { channel, kind: "text", body: "hello", action: "draft" }),
      (error: unknown) =>
        error instanceof InputError && /not available in this workspace/.test(error.message),
    );
  }
});

test("workspace posts reject automation and flow attachments", async () => {
  const { saveWorkspacePost } = await import("../lib/service");
  const { InputError } = await import("../lib/security");
  const base = { channel: "instagram", kind: "image", body: "hello", action: "draft" } as const;
  for (const automation of [
    { enabled: true, reply: "Thanks" },
    { enabled: true, flowVersionId: crypto.randomUUID() },
  ] as const) {
    await assert.rejects(
      saveWorkspacePost(userWorkspace, { ...base, automation }),
      (error: unknown) =>
        error instanceof InputError && /Automation and flows/.test(error.message),
    );
  }
});

test("legacy savePost keeps its own automation validation", async () => {
  const { savePost } = await import("../lib/service");
  const { InputError } = await import("../lib/security");
  await assert.rejects(
    savePost({
      channel: "youtube", kind: "video", body: "hello", action: "draft",
      automation: { enabled: true, reply: "Thanks" },
    }),
    (error: unknown) =>
      error instanceof InputError &&
      error.message === "Only scheduled or immediate Instagram posts can enable replies.",
  );
});

test("workspace and legacy rule saves keep message validation before any database work", async () => {
  const { saveRule, saveWorkspaceRule } = await import("../lib/service");
  const { InputError } = await import("../lib/security");
  const accountId = crypto.randomUUID();
  for (const save of [
    (input: { accountId: string; profileWide: boolean; enabled: boolean }) =>
      saveWorkspaceRule(userWorkspace, input),
    (input: { accountId: string; profileWide: boolean; enabled: boolean }) => saveRule(input),
  ]) {
    await assert.rejects(
      save({ accountId, profileWide: true, enabled: true }),
      (error: unknown) =>
        error instanceof InputError && error.message === "Write a public reply or a private message.",
    );
  }
  await assert.rejects(
    saveWorkspaceRule(userWorkspace, { accountId, enabled: true, reply: "hi" }),
    (error: unknown) =>
      error instanceof InputError &&
      error.message === "Provide a mediaId or set profileWide to true for all posts and Reels.",
  );
});

test("planner readers validate input before opening a transaction", async () => {
  const { readPlanner, readWorkspacePlanner } = await import("../lib/planner");
  const invalid = {} as Parameters<typeof readPlanner>[0];
  await assert.rejects(readPlanner(invalid), z.ZodError);
  await assert.rejects(readWorkspacePlanner(userWorkspace, invalid), z.ZodError);
});
