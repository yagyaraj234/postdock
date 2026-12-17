import { renderMessage, variants, type FlowNode } from "../lib/flow";
import { personalize } from "../lib/flow-variation";

export function FlowMessagePreview({ node, profile }: {
  node: Extract<FlowNode, { type: "message" }>;
  profile: string;
}) {
  return variants(node).map((text, index) => (
    <p key={index} className="whitespace-pre-wrap">
      DM {node.alternate && (index ? "B" : "A")} · {renderMessage({ ...node, text: personalize(text, profile) })}
    </p>
  ));
}
