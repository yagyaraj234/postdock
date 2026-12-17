import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { branchFields, type FlowNode } from "@/lib/flow";

type Branch = Extract<FlowNode, { type: "condition" | "delay" | "split" }>;

export function branchLabel(node: Branch) {
  if (node.type === "delay") return "Wait " + node.minutes + " min";
  if (node.type === "split") return "A " + node.a + "% / B " + node.b + "%";
  return node.field + (node.operator === "equals" ? " = " : " ≠ ") + node.value;
}

export function BranchEditor({ node, update }: { node: Branch; update: (step: FlowNode) => void }) {
  if (node.type === "delay") return <>
    <label>Delay in minutes
      <Input type="number" min={1} max={1440} value={node.minutes}
        onChange={e => update({ ...node, minutes: Number(e.target.value) })} />
    </label>
    <small>Waiting does not extend the messaging window. Expired conversations stop.</small>
  </>;
  if (node.type === "split") return <>
    {(["a", "b"] as const).map(key => <label key={key}>Path {key.toUpperCase()} (%)
      <Input type="number" min={1} max={99} value={node[key]}
        onChange={e => update({ ...node, [key]: Number(e.target.value) })} />
    </label>)}
    <small>Use whole percentages totaling 100. Assignment stays stable for this participant and step.</small>
  </>;
  return <div className="grid gap-3"
    onBlur={e => { if (e.relatedTarget instanceof Element && e.relatedTarget.closest('[role="listbox"]')) e.stopPropagation(); }}
    onFocus={e => { if (e.target.closest('[role="listbox"]')) e.stopPropagation(); }}>
    Compare field
    <Select value={node.field} onValueChange={field => update({ ...node, field: branchFields.parse(field) })}>
      <SelectTrigger className="w-full" aria-label="Compare field"><SelectValue /></SelectTrigger>
      <SelectContent>{branchFields.options.map(field => <SelectItem key={field} value={field}>{field}</SelectItem>)}</SelectContent>
    </Select>
    <label>Question purpose
      <Input maxLength={180} value={node.purpose} onChange={e => update({ ...node, purpose: e.target.value })} />
    </label>
    <Select value={node.operator} onValueChange={operator => update({ ...node, operator: operator === "equals" ? "equals" : "notEquals" })}>
      <SelectTrigger className="w-full" aria-label="Comparison"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="equals">Equals</SelectItem>
        <SelectItem value="notEquals">Does not equal</SelectItem>
      </SelectContent>
    </Select>
    <label>Compare choice
      <Input maxLength={40} value={node.value} onChange={e => update({ ...node, value: e.target.value })} />
    </label>
    <small>Use the exact question purpose and choice. Missing or expired consent takes the absent path.</small>
  </div>;
}
