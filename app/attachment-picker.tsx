import { useEffect, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { questionPrompt } from "../lib/flow";
import { FlowMessagePreview } from "./flow-message-preview";
import { attachmentChoices } from "./attachment-action";

export function AttachmentPicker({ account: { id: accountId, name }, value, onChange, fallback }: {
  account: { id: string; name: string };
  value?: string;
  onChange: (version?: string) => void;
  fallback: string;
}) {
  const [choices, setChoices] = useState<Awaited<ReturnType<typeof attachmentChoices>> | null>();
  useEffect(() => {
    let ignore = false;
    attachmentChoices(accountId).then(
      rows => { if (!ignore) setChoices(rows); },
      () => { if (!ignore) setChoices(null); },
    );
    return () => { ignore = true; };
  }, [accountId]);
  const flow = choices?.find(choice => choice.flowVersionId === value)?.flow;
  return (
    <div className="grid min-w-0 gap-2">
      Reply source
      <Select value={value ?? "none"} onValueChange={id => onChange(id === "none" ? undefined : id)}>
        <SelectTrigger aria-label="Reply source" className="w-full">
          <SelectValue placeholder="Choose a flow" />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectItem value="none">{fallback}</SelectItem>
          {choices?.map(({ name, flowVersionId }) =>
            <SelectItem key={flowVersionId} value={flowVersionId}>{name} · {flowVersionId.slice(0, 8)}</SelectItem>)}
        </SelectContent>
      </Select>
      {choices === null && <small role="alert">Could not load flows. Reopen to retry.</small>}
      {value && choices && !flow && <small role="alert">This version is unavailable. Select another flow or remove it.</small>}
      {flow && <div className="grid gap-1 text-sm wrap-anywhere">
        <b>{flow.trigger.type === "keywords" ? flow.trigger.keywords.join(", ") : "Any comment"}</b>
        {flow.nodes.map(node => node.type === "question"
          ? <p key={node.id}>Private question · {questionPrompt(node)}</p>
          : node.type === "message" && <FlowMessagePreview key={node.id} node={node} profile={name} />)}
        {Object.entries(flow.reminders ?? {}).map(([key, reminder]) => reminder &&
          <p key={key} className="whitespace-pre-wrap">
            {key === "incompleteFollow" ? "Incomplete follow" : "Unclicked link"} reminder · {reminder.delayMinutes} min · {reminder.text}
          </p>)}
        {flow.publicReplies?.map((reply, index) => <p key={index}>Public reply · {reply}</p>)}
        {flow.recovery && <p className="whitespace-pre-wrap">Public recovery reply · {flow.recovery.text}</p>}
        <small>Applies only to this post after Instagram confirms publication.</small>
      </div>}
    </div>
  );
}
