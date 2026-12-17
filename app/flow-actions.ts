"use server";

import { signedIn } from "../lib/auth";
import { manageFlow as execute, type FlowCommand } from "../lib/flow-store";
import { explain } from "../lib/service";

export async function manageFlow(input: FlowCommand) {
  if (!(await signedIn())) return { error: "Session expired. Reload to sign in." };
  try {
    return await execute(input);
  } catch (error) {
    return { error: explain(error) };
  }
}
