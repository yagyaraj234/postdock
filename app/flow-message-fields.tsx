import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { nextNode, renderMessage, type Flow, type FlowNode } from "../lib/flow";
import { RichMessage } from "./flow-rich";
import { VariationEditor } from "./flow-variation";

export function MessageFields({ flow, node, update, visual }: {
  flow: Flow;
  node: Extract<FlowNode, { type: "message" }>;
  update: (node: FlowNode) => void;
  visual?: boolean;
}) {
  const label = node.id === flow.entry ? "Opening DM" : node.id === "offer" ? "Offer message" :
    node.id === "prompt" ? "Follow prompt" : node.id;
  const patch = (changes: Partial<typeof node>) => update({ ...node, ...changes });
  const links = node.links ?? [];
  const prompt = flow.nodes.some(n => n.type === "follow" && n.strict && nextNode(flow, n.id, "no") === node);
  return (
    <fieldset className="@container grid min-w-0 gap-2">
      <label>{visual ? "Message text" : label}
        <Textarea id={"message-" + node.id} aria-label={visual ? "Message text" : label} value={node.text} maxLength={1000}
          onChange={e => patch({ text: e.target.value })} />
      </label>
      <small>{renderMessage(node).length}/1000 characters including links</small>
      <VariationEditor node={node} patch={patch} />
      {!prompt && node.id !== flow.entry && <RichMessage accountId={flow.accountId} node={node} patch={patch} />}
      {links.map((link, index) => (
        <div key={index} className="grid min-w-0 gap-2 @sm:grid-cols-[1fr_2fr]">
          <label>Link {index + 1} label
            <Input id={"label-" + node.id + "-" + index} aria-label={label + " link " + (index + 1) + " label"}
              value={link.label} maxLength={80}
              onChange={e => patch({ links: links.map(l => l === link ? { ...l, label: e.target.value } : l) })} />
          </label>
          <label>Link {index + 1} URL
            <Input id={"url-" + node.id + "-" + index} aria-label={label + " link " + (index + 1) + " URL"}
              value={link.url} maxLength={2048}
              onChange={e => patch({ links: links.map(l => l === link ? { ...l, url: e.target.value } : l) })} />
          </label>
          <Button size="sm" variant="ghost" aria-label={label + " remove link " + (index + 1)}
            onClick={() => patch({ links: links.filter(l => l !== link) })}>Remove link</Button>
        </div>
      ))}
      {!prompt && <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={links.length >= 3}
          onClick={() => patch({ links: [...links, { label: "", url: "" }] })}>Add link</Button>
        <small>{links.length}/3 links</small>
      </div>}
    </fieldset>
  );
}
