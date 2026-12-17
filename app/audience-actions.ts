"use server";

import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { signedIn } from "../lib/auth";
import { db } from "../lib/db";
import { audienceCommand, manageAudience, reviewAnswers } from "../lib/flow-audience";
import { stopParticipant } from "../lib/flow-inbound";
import { accounts, audienceAnswers as answers } from "../lib/schema";
import { InputError, open } from "../lib/security";
import { explain } from "../lib/service";

const command = audienceCommand.extend({
  action: z.enum(["review", "erase", "save", "list", "count"]),
  reference: z.string().max(1024).optional(),
});

export async function audienceAction(input: z.infer<typeof command>) {
  if (!await signedIn()) return { error: "Session expired. Reload to sign in." };
  try {
    const { accountId, action, field, value, reference, name, segmentId } = command.parse(input);
    if (action === "erase") {
      if (!reference) throw new InputError("Review this contact first.");
      const reviewed = open(reference, "erase:" + accountId);
      await db.transaction(async tx => {
        await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for("no key update");
        const [row] = await tx.select({ id: answers.participantId }).from(answers).where(and(
          eq(answers.accountId, accountId), eq(answers.pending, ""), gt(answers.expiresAt, new Date()),
          eq(answers.value, reviewed),
        ));
        if (!row) throw new InputError("Answer changed or expired. Review again.");
        await stopParticipant(tx, accountId, row.id);
      });
      return { erased: true };
    }
    if (action === "review") {
      if (!field) throw new InputError("Select a field.");
      return { rows: await reviewAnswers(accountId, field, value) };
    }
    return await manageAudience({ action, accountId, field, value, name, segmentId });
  } catch (error) {
    return { error: explain(error) };
  }
}
