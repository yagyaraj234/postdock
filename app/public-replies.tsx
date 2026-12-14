"use client";

import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { publicReplyLimit } from "../lib/channels";

export function readPublicReplies(form: FormData) {
  return form.getAll("reply").map((value) => String(value).trim()).filter(Boolean);
}

export function PublicRepliesFields({ replies }: { replies?: string[] }) {
  const [values, setValues] = useState(replies?.length ? replies : [""]);
  const addReply = useRef<HTMLButtonElement>(null);
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">Public replies</legend>
      {values.map((value, index) => (
        <div key={index} className="flex items-start gap-2">
          <Textarea
            name="reply"
            aria-label={`Public reply ${index + 1}`}
            placeholder="Take a look at your DMs"
            maxLength={1000}
            value={value}
            onChange={(event) => setValues(values.map((reply, i) => i === index ? event.target.value : reply))}
          />
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`Remove reply ${index + 1}`}
            onClick={() => {
              setValues(values.filter((_, i) => i !== index));
              requestAnimationFrame(() => addReply.current?.focus());
            }}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="justify-self-start"
        ref={addReply}
        disabled={values.length >= publicReplyLimit}
        onClick={() => setValues([...values, ""])}
      >
        <Plus /> Add reply
      </Button>
      <small>Postdock picks one reply per comment. When a private message is configured, the reply waits for its delivery receipt.</small>
    </fieldset>
  );
}
