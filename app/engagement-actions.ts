"use server";
import { signedIn } from "../lib/auth";
import { InputError } from "../lib/security";
import { readEngagement, sendEngagementReply } from "../lib/social-engagement";

export async function readSocialEngagement(accountId: string, postId: string) {
  if (!(await signedIn())) throw new InputError("Session expired. Reload to sign in.");
  return readEngagement({accountId,postId});
}

export async function replySocialEngagement(accountId: string, postId: string, parentId: string, text: string) {
  if (!(await signedIn())) throw new InputError("Session expired. Reload to sign in.");
  return sendEngagementReply({accountId, postId, parentId, text});
}
