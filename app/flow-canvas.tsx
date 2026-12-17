import { branchLabel, BranchEditor } from "./flow-branches";
import { useRef, useState } from "react";
import { AudienceField } from "./flow-audience";
import { Input } from "@/components/ui/input";
import { Plus } from "lucide-react";
import { VariationEditor } from "./flow-variation";
import { RichMessage } from "./flow-rich";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { exits, validateFlow, type Flow, type FlowNode } from "@/lib/flow";

const titles = { condition: "Condition", split: "Weighted split", delay: "Delay", question: "Question", message: "Message", wait: "Wait for reply", follow: "Follow check", end: "End" };
function label(node: FlowNode) {
  return titles[node.type] + " · " + node.id;
}

const disconnected = "none!"; // Outside the step ID alphabet.
const width = 192;
const height = 88;

function positions(flow: Flow) {
  const points = new Map<string, { x: number; y: number }>();
  let level = [flow.entry];
  for (let row = 0; row < flow.nodes.length; row++) {
    let items = flow.nodes.filter((n) => level.includes(n.id) && !points.has(n.id));
    if (!items.length) items = flow.nodes.filter((n) => !points.has(n.id));
    if (!items.length) break;
    items.forEach(({ id }, i) => {
      const saved = flow.layout && Object.hasOwn(flow.layout, id) ? flow.layout[id] : undefined;
      points.set(id, saved ?? { x: 16 + i * (width + 24), y: 16 + row * (height + 44) });
    });
    level = flow.edges.filter((edge) => items.some((n) => n.id === edge.from)).map((edge) => edge.to);
  }
  return points;
}

export default function FlowCanvas({ flow, onChange }: { flow: Flow; onChange: (flow: Flow) => void }) {
  const [list, setList] = useState(false);
  const [selected, select] = useState(flow.entry);
  const node = flow.nodes.find((n) => n.id === selected) ?? flow.nodes[0];

  const issues = validateFlow(flow, flow.accountId);
  const viewport = useRef<HTMLElement>(null);
  const [scale, setScale] = useState(1);
  const points = positions(flow);
  const xs = Array.from(points.values(), (p) => p.x);
  const ys = Array.from(points.values(), (p) => p.y);
  const left = Math.min(0, ...xs);
  const top = Math.min(0, ...ys);
  const w = Math.max(left, ...xs) - left + width + 16;
  const h = Math.max(top, ...ys) - top + height + 16;

  function update(step: FlowNode) {
    onChange({ ...flow, nodes: flow.nodes.map((n) => n === node ? step : n) });
  }

  const drag = useRef<{ x: number; y: number } | null>(null);
  function move(id: string, x: number, y: number) {
    const point = { x: Math.max(left, Math.round(x)), y: Math.max(top, Math.round(y)) };
    onChange({ ...flow, layout: { ...flow.layout, [id]: point } });
  }

  function remove() {
    const layout = { ...flow.layout };
    delete layout[node.id];
    onChange({ ...flow, layout,
      nodes: flow.nodes.filter((n) => n !== node),
      edges: flow.edges.filter((e) => e.from !== node.id && e.to !== node.id),
    });
    select(flow.entry);
  }

  function add(type: FlowNode["type"]) {
    let id: string = type;
    for (let i = 2; flow.nodes.some((n) => n.id === id); i++) id = type + i;
    const step: FlowNode = type === "message" ? { id, type, text: "" } :
      type === "condition" ? { id, type, field: "city", purpose: "", operator: "equals", value: "" } :
      type === "split" ? { id, type, a: 50, b: 50 } :
      type === "delay" ? { id, type, minutes: 10 } :
      type === "question" ? { id, type, field: "email", purpose: "" } :
      type === "follow" ? { id, type, strict: false } : { id, type };
    onChange({ ...flow, nodes: [...flow.nodes, step] });
    select(id);
  }

  return (
    <section aria-label="Visual editor" className="grid min-w-0 grid-cols-1 gap-3 text-sm md:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
      <div className="col-span-full flex flex-wrap gap-1">
        {(["message", "wait", "question", "follow", "condition", "split", "delay", "end"] as const).map((type) => (
          <Button key={type} type="button" size="sm" variant="outline" disabled={flow.nodes.length >= 100}
            onClick={() => add(type)}>
            <Plus />Add {titles[type].toLowerCase()}
          </Button>
        ))}
      </div>
      <div className="col-span-full flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setList(!list)}>
          {list ? "Show diagram" : "Step list"}
        </Button>
        {!list && <Button type="button" variant="outline" size="sm" onClick={() => {
          const view = viewport.current!;
          setScale(scale === 1 ? Math.min(1, view.clientWidth / w, view.clientHeight / h) : 1);
        }}>{scale === 1 ? "Fit diagram" : "Actual size"}</Button>}
        {!list && <span className="text-xs text-muted-foreground">Use arrow keys to move a focused step.</span>}
      </div>
      {list ? (
        <ol aria-label="Steps" className="grid max-h-80 list-decimal gap-1 overflow-auto px-7 py-2">
          {Array.from(points.keys(), (id) => {
            const step = flow.nodes.find((n) => n.id === id)!;
            return (
              <li key={id}>
                <Button type="button" id={"step-" + id} aria-pressed={node === step}
                  variant={node === step ? "secondary" : "outline"} className="h-auto w-full justify-start py-2 whitespace-normal"
                  aria-invalid={issues.some((issue) => issue.nodeId === id)} onClick={() => select(id)}>
                  <span className="break-all">{label(step)}</span>
                </Button>
              </li>
            );
          })}
        </ol>
      ) : (
        <section ref={viewport} aria-label="Flow diagram" className="h-96 min-w-0 overflow-auto rounded-xl border bg-muted/40">
          <div className="relative" style={{ width: w, height: h, zoom: scale }}>
            <svg width={w} height={h} viewBox={`${left} ${top} ${w} ${h}`} aria-hidden className="absolute text-muted-foreground">
              <defs>
                <marker id="target" markerWidth="6" markerHeight="6" refX="6" refY="3" orient="auto">
                  <path fill="currentColor" d="M0 0L6 3L0 6Z" />
                </marker>
              </defs>
              {flow.edges.map(({ from, to, exit }, i) => {
                const source = flow.nodes.find((n) => n.id === from);
                const a = points.get(from);
                const b = points.get(to);
                if (!a || !b || !source || !exits[source.type].includes(exit)) return null;
                const ports = exits[source.type];
                const x = a.x + width * (ports.indexOf(exit) + .5) / ports.length;
                const y = a.y + height;
                const end = b.x + width / 2;
                return <path key={i} stroke="currentColor" fill="none" strokeWidth={1.5} markerEnd="url(#target)"
                  d={`M${x} ${y} C${x} ${y + 28},${end} ${b.y - 28},${end} ${b.y}`} />;
              })}
            </svg>
            {flow.nodes.map((n, index) => {
              const { x, y } = points.get(n.id)!;
              return (
                <Button key={index} type="button" aria-invalid={issues.some((issue) => issue.nodeId === n.id)} aria-label={label(n)} aria-pressed={node === n}
                  variant="outline" style={{ left: x - left, top: y - top, width, height }}
                  id={"step-" + n.id}
                  className="absolute grid cursor-grab touch-none transition-none gap-1 p-0 py-2 text-xs shadow-sm aria-pressed:z-10 aria-pressed:ring-2 aria-pressed:ring-primary"
                  onClick={() => select(n.id)}
                  onPointerDown={(event) => {
                    if (!event.isPrimary || event.button !== 0) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    drag.current = { x: event.clientX / scale - x, y: event.clientY / scale - y };
                    select(n.id);
                  }}
                  onPointerMove={(event) => {
                    if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId))
                      move(n.id, event.clientX / scale - drag.current.x, event.clientY / scale - drag.current.y);
                  }}
                  onLostPointerCapture={() => { drag.current = null; }}
                  onKeyDown={(event) => {
                    const key = event.key;
                    if (!key.startsWith("Arrow")) return;
                    event.preventDefault();
                    const dx = key === "ArrowLeft" ? -16 : key === "ArrowRight" ? 16 : 0;
                    const dy = key === "ArrowUp" ? -16 : key === "ArrowDown" ? 16 : 0;
                    select(n.id);
                    move(n.id, x + dx, y + dy);
                  }}>
                  <span className="w-48 truncate px-2 font-semibold">{label(n)}</span>
                  <span className="w-48 truncate px-2 text-muted-foreground">
                    {n.type === "condition" || n.type === "split" || n.type === "delay" ? branchLabel(n) :
                      n.type === "message" ? n.text : n.type === "question" ? "Optional " + n.field : n.type === "follow" ? n.strict ? "Verified only" : "Optional" : n.type === "end" ? "Finish" : "Await a response"}
                  </span>
                  <span className="flex w-full text-primary">
                    {exits[n.type].map((exit) => <span key={exit} className="flex-1 capitalize">{exit}</span>)}
                  </span>
                </Button>
              );
            })}
          </div>
        </section>
      )}
      {node && (
        <fieldset className="grid min-w-0 content-start gap-3 self-start rounded-xl border p-3">
          <legend className="px-1 font-medium break-all">{label(node)}</legend>
          {issues.filter((issue) => issue.nodeId === node.id).map((issue, i) => (
            <p key={i} role="alert" className="text-destructive">{issue.message}</p>
          ))}
          {node.type === "message" && node.id !== flow.entry &&
            <RichMessage key={node.id} accountId={flow.accountId} node={node} patch={patch => update({ ...node, ...patch })} />}
          {node.type === "message" && (
            <label className="grid gap-1">
              Message text
              <Textarea maxLength={1000} value={node.text} onChange={(e) => update({ ...node, text: e.target.value })} />
            </label>
          )}
          {node.type === "message" && <VariationEditor key={"variants-" + node.id} node={node} patch={patch => update({ ...node, ...patch })} />}
          {node.type === "question" && <>
            <AudienceField field={node.field} change={field => update({ ...node, field, choices: undefined })} />
            <label>Purpose
              <Input maxLength={180} value={node.purpose} onChange={e => update({ ...node, purpose: e.target.value })} />
            </label>
            {node.field !== "email" && node.field !== "phone" && <label>Choices · one per line, 2–10
              <Textarea value={node.choices?.join("\n") ?? ""}
                onChange={e => update({ ...node, choices: e.target.value.split("\n") })} />
            </label>}
            <small>Simulation only. Ask after a reply. People can skip or consent to 30 days of storage and reuse for this purpose.</small>
          </>}
          {(node.type === "condition" || node.type === "split" || node.type === "delay") &&
            <BranchEditor node={node} update={update} />}
          {node.type === "follow" && (
            <label className="flex items-center gap-2">
              <Switch checked={node.strict} onCheckedChange={(strict) => update({ ...node, strict })} />
              Require verified follow
            </label>
          )}
          {exits[node.type].map((exit) => {
            const others = flow.edges.filter((e) => e.from !== node.id || e.exit !== exit);
            const target = flow.edges.find((e) => e.from === node.id && e.exit === exit)?.to;
            const title = exit[0].toUpperCase() + exit.slice(1) + " target";
            return (
              <div key={exit} className="grid min-w-0 gap-1"
                // Keep the editor dialog from pulling focus back from the portalled list.
                onBlur={(e) => {
                  if (e.relatedTarget instanceof Element && e.relatedTarget.closest('[role="listbox"]'))
                    e.stopPropagation();
                }}
                onFocus={(e) => { if (e.target.closest('[role="listbox"]')) e.stopPropagation(); }}>
                {title}
                <Select value={target ?? disconnected} onValueChange={(to) => onChange({
                  ...flow, edges: to === disconnected ? others : [...others, { from: node.id, exit, to }],
                })}>
                  <SelectTrigger aria-label={title} className="w-full min-w-0"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={disconnected}>Disconnected</SelectItem>
                    {flow.nodes.filter((n) => n !== node).map((n) => (
                      <SelectItem key={n.id} value={n.id}>{label(n)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          })}
          {node.id !== flow.entry && (
            <Button type="button" variant="destructive" className="justify-self-start" onClick={remove}>
              Delete step
            </Button>
          )}
        </fieldset>
      )}
    </section>
  );
}
