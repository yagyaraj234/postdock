import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { Flow } from "../lib/flow";

export function FlowTarget({ flow, update }: { flow: Flow; update: (flow: Flow) => void }) {
  const { scope, trigger } = flow;
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="grid min-w-0 content-start gap-2">
        Target scope
        <Select value={scope.type === "unset" ? "media" : scope.type}
          onValueChange={v => update({ ...flow, scope: v === "profile" || v === "attachment" ? { type: v } : { type: "unset" } })}>
          <SelectTrigger className="w-full" aria-label="Target scope"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="media">One post or Reel</SelectItem>
            <SelectItem value="attachment">Upcoming post</SelectItem>
            <SelectItem value="profile">All posts and Reels</SelectItem>
          </SelectContent>
        </Select>
        {scope.type === "profile" ? <small>Every post and Reel on this profile can start the flow.</small> :
          scope.type === "attachment" ? <small>Attach this version in Planner or Bulk schedule. Replies start after publication.</small> :
          <label>Post ID
            <Input id="flow-media" inputMode="numeric" maxLength={100} value={scope.type === "media" ? scope.mediaId : ""}
              onChange={e => update({ ...flow, scope: e.target.value ?
                { type: "media", mediaId: e.target.value } : { type: "unset" } })} />
          </label>}
      </div>
      <div className="grid min-w-0 content-start gap-2">
        Comment trigger
        <Select value={trigger.type} onValueChange={v => update({
          ...flow, trigger: v === "keywords" ? { type: "keywords", keywords: [] } : { type: "any_comment" },
        })}>
          <SelectTrigger className="w-full" aria-label="Comment trigger"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="any_comment">Any comment</SelectItem>
            <SelectItem value="keywords">Keywords</SelectItem>
          </SelectContent>
        </Select>
        {trigger.type === "keywords" && <>
          <label>Keywords
            <Textarea id="flow-keywords" aria-label="Keywords" value={trigger.keywords.join("\n")}
              onChange={e => update({ ...flow, trigger: { ...trigger, keywords: e.target.value.split("\n") } })} />
          </label>
          <small>Up to 20 keywords, one per line, 100 characters each. Matches any part of a comment.</small>
        </>}
      </div>
    </div>
  );
}
