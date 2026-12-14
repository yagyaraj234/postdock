"use client";

import { useId, useState } from "react";
import { Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { CommentTrigger } from "../lib/schema";

export function commentTriggerLabel(keyword: string, trigger?: CommentTrigger | null) {
  if (trigger?.type === "keywords") return trigger.keywords.join(", ");
  return trigger?.type === "any_comment" || keyword === "*" ? "Any comment" : keyword;
}

export function readCommentTrigger(form: FormData): CommentTrigger {
  if (form.has("anyComment")) return { type: "any_comment" };
  const keywords = String(form.get("keyword") ?? "").split("\n").map((value) => value.trim()).filter(Boolean);
  return { type: "keywords", keywords };
}

export function CommentTriggerFields({ keyword, trigger }: { keyword?: string; trigger?: CommentTrigger | null }) {
  const id = useId();
  const [anyComment, setAnyComment] = useState(trigger?.type === "any_comment" || keyword === "*");
  const keywords = trigger?.type === "keywords" ? trigger.keywords.join("\n") : keyword === "*" ? "" : keyword;
  return (
    <div className="grid gap-2">
      <Field orientation="horizontal">
        <Switch id={id} name="anyComment" checked={anyComment} onCheckedChange={setAnyComment} />
        <FieldLabel htmlFor={id}>Any comment</FieldLabel>
      </Field>
      <label className={anyComment ? "hidden" : undefined}>
        Keywords
        <Textarea
          name="keyword"
          required={!anyComment}
          disabled={anyComment}
          placeholder="Link"
          defaultValue={keywords}
          rows={2}
          aria-describedby={id + "-help"}
        />
        <small id={id + "-help"}>Enter one keyword per line. Matches any part of a comment.</small>
      </label>
    </div>
  );
}
