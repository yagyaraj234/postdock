import { randomBytes } from "node:crypto";
import type { Channel } from "./channels";
import {
  credentialIdentity,
  open,
  openUsingKey,
  seal,
  sealUsingKey,
} from "./security";
import type { WorkspaceContext } from "./workspace";

const keyIdentity = (workspaceId: string, version: number) =>
  `workspace-key:${workspaceId}:v${version}`;

export function createEncryptedWorkspaceKey(workspaceId: string, version = 1) {
  return seal(randomBytes(32).toString("base64"), keyIdentity(workspaceId, version));
}

function workspaceKey(workspace: Pick<WorkspaceContext, "id" | "encryptedKey" | "keyVersion">) {
  const decoded = Buffer.from(
    open(workspace.encryptedKey, keyIdentity(workspace.id, workspace.keyVersion)),
    "base64",
  );
  if (decoded.length !== 32) throw Error("Invalid workspace encryption key.");
  return decoded;
}

export function workspaceCredentialIdentity(
  workspaceId: string,
  accountId: string,
  channel: Channel,
  externalId: string,
) {
  const access = `workspace:${workspaceId}:account:${accountId}:${channel}:${externalId}`;
  return { access, refresh: `refresh:${access}` };
}

export function sealWorkspaceCredential(
  workspace: WorkspaceContext,
  accountId: string,
  channel: Channel,
  externalId: string,
  token: string,
  kind: "access" | "refresh" = "access",
) {
  const identity = workspaceCredentialIdentity(workspace.id, accountId, channel, externalId);
  return sealUsingKey(token, identity[kind], workspaceKey(workspace));
}

export function openWorkspaceCredential(
  workspace: WorkspaceContext,
  accountId: string,
  channel: Channel,
  externalId: string,
  value: string,
  kind: "access" | "refresh" = "access",
) {
  const identity = workspaceCredentialIdentity(workspace.id, accountId, channel, externalId);
  try {
    return openUsingKey(value, identity[kind], workspaceKey(workspace));
  } catch (error) {
    // Only the initial owner's migration context may read credentials sealed
    // by the former instance-wide key. New workspaces never get this fallback.
    if (workspace.mode !== "legacy") throw error;
    return open(value, credentialIdentity(channel, externalId)[kind]);
  }
}
