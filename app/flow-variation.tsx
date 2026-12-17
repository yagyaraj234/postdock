import type { conversationStats } from "./analytics-actions";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { FlowNode } from "@/lib/flow";

type Message = Extract<FlowNode, { type: "message" }>;

export function VariationEditor({ node, patch }: { node: Message; patch: (changes: Partial<Message>) => void }) {
  const [suggestion, suggest] = useState<string>();
  return <div className="grid gap-2 text-sm">
    <small>Use {"{{name|there}}"} for a signed comment username or {"{{profile|us}}"} for this profile.
      Keep each variable separate. The text after | is the fallback.</small>
    {node.alternate !== undefined ? <>
      <label>Variant B
        <Textarea aria-label={"Variant B for " + node.id} maxLength={1000} value={node.alternate}
          onChange={e => patch({ alternate: e.target.value })} />
      </label>
      <small>Each person keeps A or B across all split messages in this version. Both share the links below.</small>
      <Button variant="outline" size="sm" onClick={() => patch({ alternate: undefined })}>Remove B</Button>
    </> : suggestion ? <>
      <strong>Simulated AI suggestion</strong>
      <p className="whitespace-pre-wrap wrap-anywhere">{suggestion}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => { patch({ alternate: suggestion }); suggest(undefined); }}>Approve for draft</Button>
        <Button variant="outline" size="sm" onClick={() => suggest(undefined)}>Dismiss</Button>
      </div>
    </> : <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" aria-label={"Add variant for " + node.id}
        onClick={() => patch({ alternate: "" })}>Add variant B</Button>
      <Button variant="outline" size="sm" aria-label={"Suggest variant for " + node.id}
        disabled={!node.text.trim() || node.text.length > 997}
        onClick={() => suggest("👋 " + node.text)}>Suggest B · simulated AI</Button>
    </div>}
  </div>;
}

export function VariationReport({ row }: { row: Awaited<ReturnType<typeof conversationStats>>[number] }) {
  if (!row.variations.length) return null;
  return <section className="grid gap-1 tabular-nums">
    <h4 className="font-medium">DM variants</h4>
    <p className="text-muted-foreground">Each step counts distinct people with an accepted send.
      Responses and estimated clicks include later activity in that conversation. Small samples can mislead.</p>
    {row.variations.map(v => <p key={v.nodeId + ":" + v.variant}>
      {v.nodeId} · {v.variant} · {v.estimatedClickers} / {v.exposed} estimated clickers ({Math.round(v.estimatedClickerShare * 1000) / 10}%)
      {" · "}{v.responders} / {v.exposed} responders
    </p>)}
  </section>;
}
