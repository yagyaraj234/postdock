import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { credentialIdentity, seal } from "../lib/security";
import type { WorkspaceContext } from "../lib/workspace";
import {
  createEncryptedWorkspaceKey,
  openWorkspaceCredential,
  sealWorkspaceCredential,
} from "../lib/workspace-crypto";

function workspace(mode: WorkspaceContext["mode"]): WorkspaceContext {
  const id = randomUUID();
  return {
    id,
    name: "Test workspace",
    legacyKey: mode === "legacy" ? "owner" : null,
    encryptedKey: createEncryptedWorkspaceKey(id),
    keyVersion: 1,
    mode,
  };
}

test("workspace credentials are isolated by workspace and account", () => {
  process.env.ACCOUNT_KEY = "e".repeat(64);
  const first = workspace("user");
  const second = workspace("user");
  const accountId = randomUUID();
  const sealed = sealWorkspaceCredential(first, accountId, "instagram", "101", "secret");
  assert.equal(openWorkspaceCredential(first, accountId, "instagram", "101", sealed), "secret");
  assert.throws(() => openWorkspaceCredential(second, accountId, "instagram", "101", sealed));
  assert.throws(() => openWorkspaceCredential(first, randomUUID(), "instagram", "101", sealed));
  assert.throws(() => openWorkspaceCredential(first, accountId, "threads", "101", sealed));
  assert.throws(() => openWorkspaceCredential(first, accountId, "instagram", "102", sealed));
});

test("legacy credential fallback is restricted to the owner migration context", () => {
  process.env.ACCOUNT_KEY = "e".repeat(64);
  const owner = workspace("legacy");
  const accountId = randomUUID();
  const identity = credentialIdentity("linkedin", "202");
  const legacy = seal("legacy-secret", identity.access);
  assert.equal(
    openWorkspaceCredential(owner, accountId, "linkedin", "202", legacy),
    "legacy-secret",
  );
  const publicUser = { ...owner, mode: "user" as const, legacyKey: null };
  assert.throws(() => openWorkspaceCredential(publicUser, accountId, "linkedin", "202", legacy));
});
