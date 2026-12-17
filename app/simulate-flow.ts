"use server";

import { z } from "zod";
import { signedIn } from "../lib/auth";
import { requireAccount } from "../lib/accounts";
import { db } from "../lib/db";
import { flowSchema } from "../lib/flow";
import { scenarioSchema, simulateFlow } from "../lib/flow-simulation";
import { explain } from "../lib/service";

export async function simulateDraft(draft: unknown, input: unknown, flowId?: string) {
  if (!(await signedIn())) return { error: "Session expired. Reload to sign in." };
  try {
    const flow = flowSchema.parse(draft);
    await requireAccount(flow.accountId, "instagram", db);
    return await simulateFlow(flow.accountId, scenarioSchema.parse(input), flow, z.uuid().toLowerCase().optional().parse(flowId));
  } catch (error) {
    return { error: explain(error) };
  }
}
