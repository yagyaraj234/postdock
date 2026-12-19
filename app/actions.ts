"use server";
import { z } from "zod";
import { login as blueskyLogin } from "../lib/social/bluesky";
import { readPlanner } from "../lib/planner";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { login, logout } from "../lib/auth";
import {
  connect,
  connectWorkspace,
  disconnect,
  disconnectWorkspace,
  connection,
  recentMedia,
  recentWorkspaceMedia,
} from "../lib/accounts";
import {
  byId,
  reviewed,
  postInput,
  ruleInput,
  savePost,
  cancelPost,
  saveRule,
  deleteRule,
  explain,
  saveWorkspacePost,
  cancelWorkspacePost,
} from "../lib/service";
import { readWorkspacePlanner } from "../lib/planner";
import { currentWorkspace } from "../lib/workspace";
import {
  AuthRateLimitError,
  consumeAuthEmailLimit,
  consumeAuthIpLimit,
} from "../lib/auth-rate-limit";
import { authRequestIp } from "../lib/auth-ip";

export async function signIn(_: string | undefined, data: FormData) {
  const email = String(data.get("email") ?? "").trim().toLowerCase();
  const password = String(data.get("password") ?? "");
  const legacyError = email === process.env.OWNER_EMAIL?.toLowerCase()
    ? await login(email, password)
    : "Check your email and password.";
  if (!legacyError && await currentWorkspace()) {
    revalidatePath("/(dashboard)", "layout");
    revalidatePath("/oauth/authorize");
    return "";
  }

  const { auth } = await import("../lib/auth-server");
  const requestHeaders = await headers();
  try {
    await consumeAuthIpLimit("sign-in", authRequestIp(requestHeaders), 900, 20);
    await consumeAuthEmailLimit("sign-in", email, 900, 10);
  } catch (error) {
    if (error instanceof AuthRateLimitError) return error.message;
    throw error;
  }
  try {
    await auth.api.signInEmail({
      body: { email, password },
      headers: requestHeaders,
    });
  } catch {
    return legacyError?.startsWith("Too many attempts")
      ? legacyError
      : "Check your email and password. New accounts must verify their email first.";
  }
  revalidatePath("/(dashboard)", "layout");
  revalidatePath("/oauth/authorize");
  return "";
}
export async function signOut() {
  await logout();
  const { auth } = await import("../lib/auth-server");
  await auth.api.signOut({ headers: await headers() }).catch(() => null);
  revalidatePath("/(dashboard)", "layout");
}
export async function change(action: string, input: unknown) {
  const workspace = await currentWorkspace();
  if (!workspace) return "Session expired. Reload to sign in.";
  const legacy = workspace.mode === "legacy";
  try {
    switch (action) {
      case "connectBluesky": {
        if (!legacy) return "This channel is not available in the foundation release.";
        const fields = z.object({identifier: z.string().trim().min(1).max(256), password: z.string().min(1).max(256)}).parse(input);
        const grant = await blueskyLogin(fields.identifier, fields.password);
        await connect({channel: "bluesky", token: grant.access_token}, grant.expires_in, grant.refresh_token);
        break;
      }
      case "connect":
        if (!legacy) return "This channel is not available in the foundation release.";
        await connect(connection.parse(input));
        break;
      case "disconnect":
        await (legacy
          ? disconnect(byId.parse(input).id)
          : disconnectWorkspace(workspace, byId.parse(input).id));
        break;
      case "post":
        await (legacy
          ? savePost(postInput.parse(input))
          : saveWorkspacePost(workspace, postInput.parse(input)));
        break;
      case "cancel":
        await (legacy
          ? cancelPost(reviewed.parse(input))
          : cancelWorkspacePost(workspace, reviewed.parse(input)));
        break;
      case "rule":
        if (!legacy) return "Automations are not available in the foundation release.";
        await saveRule(ruleInput.parse(input));
        break;
      case "delete":
        if (!legacy) return "Automations are not available in the foundation release.";
        await deleteRule(reviewed.parse(input));
        break;
      default:
        return "Unknown action.";
    }
    revalidatePath("/(dashboard)", "layout");
    return "";
  } catch (e) {
    return explain(e);
  }
}

export async function media(id: string, thumbnails = false) {
  const workspace = await currentWorkspace();
  if (!workspace) return { error: "Session expired. Reload to sign in." };
  try {
    const accountId = byId.parse({ id }).id;
    return { items: workspace.mode === "legacy"
      ? await recentMedia(accountId, thumbnails === true)
      : await recentWorkspaceMedia(workspace, accountId, thumbnails === true) };
  } catch (e) {
    return { error: explain(e) };
  }
}

export async function planner(input: Parameters<typeof readPlanner>[0]) {
  const workspace = await currentWorkspace();
  if (!workspace) return null;
  try {
    return workspace.mode === "legacy"
      ? await readPlanner(input)
      : await readWorkspacePlanner(workspace, input);
  } catch {
    return null;
  }
}
