import type { CommentTrigger } from "./schema";
import { InputError } from "./security";

export function ruleKeyword(keyword: string | undefined, trigger: CommentTrigger | undefined) {
  if (keyword !== undefined && trigger) throw new InputError("Choose either keyword or trigger.");
  if (keyword !== undefined) return keyword;
  if (!trigger) throw new InputError("Provide a keyword or select a trigger.");
  return trigger.type === "any_comment" ? "*" : trigger.keywords[0];
}
