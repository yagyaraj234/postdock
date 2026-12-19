"use server";
import { listSocialRules, saveSocialRule } from "../lib/social-rules";
import { signedIn } from "../lib/auth";
import { InputError } from "../lib/security";
import { readEngagement, sendEngagementDm, sendEngagementReply } from "../lib/social-engagement";

export async function readSocialEngagement(accountId: string, postId: string) {
  if (!(await signedIn())) throw new InputError("Session expired. Reload to sign in.");
  return readEngagement({accountId,postId});
}

export async function replySocialEngagement(accountId: string, postId: string, parentId: string, text: string) {
  if (!(await signedIn())) throw new InputError("Session expired. Reload to sign in.");
  return sendEngagementReply({accountId, postId, parentId, text});
}

export async function dmSocialEngagement(accountId: string, postId: string, parentId: string, text: string) {
  if (!(await signedIn())) throw new InputError("Session expired. Reload to sign in.");
  return sendEngagementDm({accountId,postId,parentId,text});
}

export async function socialRuleAction(accountId: string, postId: string, keyword: string, reply: string, enabled: boolean) {
  if (!(await signedIn())) throw new InputError("Session expired. Reload to sign in.");
  return saveSocialRule({accountId, postId, keyword, reply, enabled});
}

export async function listSocialRulesAction(accountId: string) {
  if (!(await signedIn())) throw new InputError("Session expired. Reload to sign in.");
  return listSocialRules({accountId});
}
