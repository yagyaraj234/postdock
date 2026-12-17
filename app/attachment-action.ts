"use server";

import { signedIn } from "../lib/auth";
import { listFlowAttachments } from "../lib/flow-attachment";
import { byId } from "../lib/service";

export async function attachmentChoices(accountId: string) {
  if (!await signedIn()) throw new Error("Session expired.");
  return listFlowAttachments(byId.parse({ id: accountId }).id);
}
