"use server";

import { signedIn } from "../lib/auth";
import { manageCampaign, type CampaignCommand } from "../lib/flow-campaigns";
import { wake } from "../lib/queue";
import { explain } from "../lib/service";

export async function campaignAction(input: CampaignCommand) {
  if (!await signedIn()) return { error: "Session expired. Reload to sign in." };
  try {
    return await manageCampaign(input);
  } catch (error) {
    return { error: explain(error) };
  } finally {
    if (input?.action === "schedule") wake();
  }
}
