"use server";

import { signedIn } from "../lib/auth";
import { manageFaq, type FaqCommand } from "../lib/flow-faq";
import { explain } from "../lib/service";

export async function faqAction(input: FaqCommand) {
  if (!await signedIn()) return { error: "Session expired. Reload to sign in." };
  try {
    return await manageFaq(input);
  } catch (error) {
    return { error: explain(error) };
  }
}
