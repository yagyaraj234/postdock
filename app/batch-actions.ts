"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedIn } from "../lib/auth";
import { batchLimit } from "../lib/batch";
import { explain, postInput, savePost } from "../lib/service";

const item = postInput
  .pick({
    requestId: true,
    accountId: true,
    channel: true,
    body: true,
    kind: true,
    mediaUrl: true,
    providerOptions: true,
    coverUrl: true,
    scheduledAt: true,
    automation: true,
  })
  .strict()
  .required({ requestId: true, accountId: true, scheduledAt: true });

export async function scheduleBatch(input: unknown) {
  if (!(await signedIn())) return "Session expired. Reload to sign in.";
  const parsed = z.array(item).min(1).max(batchLimit).safeParse(input);
  if (!parsed.success) return explain(parsed.error);
  const errors: string[] = [];
  for (const row of parsed.data) {
    try {
      await savePost({ ...row, action: "schedule" });
      errors.push("");
    } catch (error) {
      errors.push(explain(error));
    }
  }
  revalidatePath("/");
  return errors;
}
