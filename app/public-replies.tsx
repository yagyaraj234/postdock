"use client";

import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { publicReplyLimit } from "../lib/channels";

export function readPublicReplies(form: FormData) {
  return form.getAll("reply").map((value) => String(value).trim()).filter(Boolean);
}

export function PublicRepliesFields({ replies }: { replies?: string[] }) {
  const [values, setValues] = useState(replies?.length ? replies : [""]);
  return <ReplyInputs values={values} onChange={setValues} addLabel="Add reply" />;
}

export function ReplyInputs({ values, onChange, addLabel }: {
  values: string[]; onChange: (values: string[]) => void; addLabel: string;
}) {
  const addReply = useRef<HTMLButtonElement>(null);
  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className="mb-2 text-sm font-medium">Public replies · {values.length}/{publicReplyLimit}</legend>
      {values.map((value, index) => (
        <div key={index} className="flex items-center gap-2">
          {/* Preserve existing multiline replies on form submissions until the user edits them. */}
          {/[\r\n]/.test(value) && <input type="hidden" name="reply" value={value} />}
          <Input
            id={"reply-" + index}
            name={/[\r\n]/.test(value) ? undefined : "reply"}
            aria-label={`Public reply ${index + 1}`}
            placeholder="Take a look at your DMs"
            maxLength={1000}
            value={value.replace(/\r\n?|\n/g, " ")}
            onChange={(event) => onChange(values.map((reply, i) => i === index ? event.target.value : reply))}
          />
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`Remove reply ${index + 1}`}
            onClick={() => {
              onChange(values.filter((_, i) => i !== index));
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
        onClick={() => onChange([...values, ""])}
      >
        <Plus /> {addLabel}
      </Button>
      <small>One reply per comment, up to 1,000 characters each. If you send a DM, the public reply waits for its delivery receipt.</small>
    </fieldset>
  );
}
