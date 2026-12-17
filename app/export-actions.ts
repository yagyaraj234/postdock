"use server";

import { signedIn } from "../lib/auth";
import { manageExports } from "../lib/flow-exports";
import { wake } from "../lib/queue";
import { explain } from "../lib/service";

export async function exportAction(input: Parameters<typeof manageExports>[0]) {
  if (!await signedIn()) return { error: "Session expired. Reload to sign in." };
  try {
    const result = await manageExports(input);
    if (input.action === "submit" || input.action === "lead") wake();
    return result;
  } catch (error) {
    return { error: explain(error) };
  }
}
