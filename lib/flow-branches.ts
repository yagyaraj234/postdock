import { createHash } from "node:crypto";
import type { FlowNode } from "./flow";

export function conditionExit(node: Extract<FlowNode, { type: "condition" }>, answer?: string) {
  if (!answer) return "absent";
  const matches = answer === node.value;
  return matches === (node.operator === "equals") ? "yes" : "no";
}

export function splitExit(node: Extract<FlowNode, { type: "split" }>, accountId: string, key: string) {
  const bucket = createHash("sha256").update([accountId, node.id, key].join(":")).digest().readUInt32BE();
  return bucket / 2 ** 32 < node.a / 100 ? "a" : "b";
}
