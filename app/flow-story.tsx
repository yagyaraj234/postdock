import { useEffect, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Flow } from "../lib/flow";
import { manageFlow } from "./flow-actions";

type Scope = Extract<Flow["scope"], { type: "story" }>;

export function StoryTarget({ accountId, scope, update }: {
  accountId: string; scope: Scope; update: (scope: Scope) => void;
}) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof manageFlow>>>();
  useEffect(() => {
    let current = true;
    manageFlow({ accountId, action: "stories" }).then(
      data => { if (current) setResult(data); },
      () => { if (current) setResult({ error: "Stories unavailable. Try again." }); },
    );
    return () => { current = false; };
  }, [accountId]);
  const stories = result && "stories" in result ? result.stories : undefined;
  const issues = result && "issues" in result ? result.issues : undefined;
  const missing = scope.storyId && stories && !stories.some(item => item.id === scope.storyId);
  return <>
    Story event
    <Select value={scope.event} onValueChange={event => {
      if (event === "mention") update({ type: "story", event });
      else if (event === "reaction" || event === "reply") update({ ...scope, event });
    }}>
      <SelectTrigger className="w-full" aria-label="Story event"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="reply">Reply</SelectItem>
        <SelectItem value="reaction">Reaction</SelectItem>
        <SelectItem value="mention">Mention</SelectItem>
      </SelectContent>
    </Select>
    {scope.event === "mention" ? <small>When someone mentions this profile in their Story.</small> : <>
      Story selection
      <Select value={scope.storyId ?? "any"} onValueChange={id => update({ ...scope, storyId: id === "any" ? undefined : id })}>
        <SelectTrigger className="w-full" aria-label="Story selection"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="any">Any eligible Story</SelectItem>
          {missing && <SelectItem value={scope.storyId!} disabled>Story {scope.storyId}</SelectItem>}
          {stories?.map(({ id }) => <SelectItem key={id} value={id}>Story {id}</SelectItem>)}
        </SelectContent>
      </Select>
      {missing && <small role="alert">Story expired or unavailable. Choose another Story.</small>}
      {scope.event === "reaction" && <small>Enter emoji as keywords to filter reactions.</small>}
    </>}
    <small role="status">{!result ? "Checking Stories…" : "error" in result ? result.error : "Simulated Story messaging"}</small>
    {issues && Object.keys(issues).length > 0 && <small>
      Skipped in the last 24 hours · {issues.expired ?? 0} expired events · {issues.unsupported ?? 0} unsupported events · {issues.unavailable ?? 0} unavailable Stories
    </small>}
  </>;
}
