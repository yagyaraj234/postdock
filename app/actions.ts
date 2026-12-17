"use server";
import { readPlanner } from "../lib/planner";
import { revalidatePath } from "next/cache";
import { login, logout, signedIn } from "../lib/auth";
import { connect, disconnect, connection, recentMedia } from "../lib/accounts";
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
} from "../lib/service";

export async function signIn(_: string, data: FormData) {
  const error = await login(String(data.get("email")), String(data.get("password")));
  if (error) return error;
  revalidatePath("/(dashboard)", "layout");
  revalidatePath("/oauth/authorize");
  return "";
}
export async function signOut() {
  await logout();
  revalidatePath("/(dashboard)", "layout");
}
export async function change(action: string, input: unknown) {
  if (!(await signedIn())) return "Session expired. Reload to sign in.";
  try {
    switch (action) {
      case "connect":
        await connect(connection.parse(input));
        break;
      case "disconnect":
        await disconnect(byId.parse(input).id);
        break;
      case "post":
        await savePost(postInput.parse(input));
        break;
      case "cancel":
        await cancelPost(reviewed.parse(input));
        break;
      case "rule":
        await saveRule(ruleInput.parse(input));
        break;
      case "delete":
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
  if (!(await signedIn())) return { error: "Session expired. Reload to sign in." };
  try {
    return { items: await recentMedia(byId.parse({ id }).id, thumbnails === true) };
  } catch (e) {
    return { error: explain(e) };
  }
}

export async function planner(input: Parameters<typeof readPlanner>[0]) {
  if (!(await signedIn())) return null;
  try {
    return await readPlanner(input);
  } catch {
    return null;
  }
}
