import { branchLabel, BranchEditor } from "./flow-branches";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { AudienceField } from "./flow-audience";
import { Input } from "@/components/ui/input";
import { Clock, Eye, GitBranch, ListOrdered, Maximize, MessageCircle, MessageSquareReply, Minus, Plus,
  Send, SlidersHorizontal, Split, Square, UserCheck, X, Zap } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { insertStep, nodeWidth as width, nodeHeight as height, columnPitch, rowPitch } from "@/lib/flow-insert";
import { Background, BaseEdge, EdgeLabelRenderer, getBezierPath, Handle, MiniMap, Position, ReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps, type ReactFlowInstance, type Viewport } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { MessageFields } from "./flow-message-fields";
import { anyTriggerLabel, PostCover, scopeLabel, type FlowPost } from "./flow-target";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { exits, validateFlow, type Flow, type FlowExit, type FlowNode } from "@/lib/flow";

const titles = { condition: "Condition", split: "Weighted split", delay: "Delay", question: "Question", message: "Message", wait: "Wait for reply", follow: "Follow check", end: "End" };
function label(node: FlowNode) {
  return titles[node.type] + " · " + node.id;
}

const disconnected = "none!"; // Outside the step ID alphabet.
const fitOptions = { padding: { x: "48px", y: "78px" }, maxZoom: 1.15 } as const;
const stepTypes = ["message", "wait", "question", "follow", "condition", "split", "delay", "end"] as const;
const icons = { condition: GitBranch, split: Split, delay: Clock, question: MessageCircle, message: Send, wait: MessageSquareReply, follow: UserCheck, end: Square };

type Step = Node<{
  step: FlowNode;
  active: boolean;
  invalid: boolean;
  select: () => void;
  move: (dx: number, dy: number) => void;
}, "step">;

function StepNode({ data: { step, active, invalid, select, move } }: NodeProps<Step>) {
  const Icon = icons[step.type];
  const ports = exits[step.type];
  const summary = step.type === "condition" || step.type === "split" || step.type === "delay" ? branchLabel(step) :
    step.type === "message" ? step.text || "Write a message" : step.type === "question" ? "Optional " + step.field :
    step.type === "follow" ? step.strict ? "Verified only" : "Optional" : step.type === "end" ? "Finish" : "Await a response";
  return <>
    <Handle type="target" position={Position.Top} className="size-3! bg-(--subtle)!" />
    <button type="button" id={"step-" + step.id} aria-label={label(step)} aria-pressed={active} aria-invalid={invalid}
      className="grid size-full cursor-grab gap-1 rounded-2xl border bg-card px-4 py-3 text-left text-sm shadow-sm hover:border-primary/60 focus-visible:outline-2 active:cursor-grabbing aria-pressed:ring-2 aria-pressed:ring-primary aria-invalid:border-destructive"
      onClick={select}
      onKeyDown={event => {
        const key = event.key;
        if (!key.startsWith("Arrow")) return;
        event.preventDefault();
        event.stopPropagation();
        select();
        move(key === "ArrowLeft" ? -16 : key === "ArrowRight" ? 16 : 0, key === "ArrowUp" ? -16 : key === "ArrowDown" ? 16 : 0);
      }}>
      <span className="flex min-w-0 items-center gap-2 font-semibold">
        <span className="rounded-md bg-primary/10 p-1.5 text-(--highlight)"><Icon className="size-4" /></span>
        <span className="truncate">{titles[step.type]}</span>
        <span className="ml-auto truncate font-mono text-xs font-normal text-muted-foreground">{step.id}</span>
      </span>
      <span className="truncate text-muted-foreground">{summary}</span>
      <span className="-mx-4 flex text-center text-[11px] font-medium text-(--highlight)">
        {ports.map(exit => <span key={exit} className="flex-1 capitalize">{exit}</span>)}
      </span>
    </button>
    {ports.map((exit, index) => <Handle key={exit} type="source" position={Position.Bottom} id={exit}
      style={{ left: (index + .5) * 100 / ports.length + "%" }} className="size-3! bg-primary!" />)}
  </>;
}

type Start = Node<{ target: string; trigger: string; post?: FlowPost; edit: () => void }, "start">;

function StartNode({ data }: NodeProps<Start>) {
  return <>
    <button type="button" className="nodrag nopan pointer-events-auto flex size-full cursor-pointer items-center gap-3 rounded-2xl border border-primary/40 bg-card p-2 pr-4 text-left text-sm shadow-sm hover:border-primary"
      aria-label="Edit trigger" onClick={data.edit}>
      <PostCover post={data.post} className="h-full w-16 shrink-0 rounded-lg object-cover" />
      <span className="grid min-w-0 gap-1">
        <span className="flex min-w-0 items-center gap-2 font-semibold">
          <Zap className="size-4 shrink-0 text-(--highlight)" /><span className="truncate">{data.target}</span>
        </span>
        {data.post?.caption && <span className="truncate">{data.post.caption}</span>}
        <span className="truncate text-muted-foreground">{data.trigger}</span>
      </span>
    </button>
    <Handle type="source" position={Position.Bottom} className="bg-(--subtle)!" isConnectable={false} />
  </>;
}

const nodeTypes = { step: StepNode, start: StartNode };
type Path = Flow["edges"][number];
export type EditorPanel = "Trigger" | "Settings" | "Preview" | { id: string } | { edge: Path } | null;

function InsertEdge(props: EdgeProps<Edge<{ edge: Path; insert: () => void }>>) {
  const [path, x, y] = getBezierPath(props);
  const { edge, insert } = props.data!;
  return <>
    <BaseEdge path={path} style={props.style} />
    <EdgeLabelRenderer>
      <Button type="button" size="icon-sm" variant="outline" title="Insert step"
        aria-label={`Insert between ${edge.from} (${edge.exit}) and ${edge.to}`}
        className="nodrag nopan absolute pointer-events-auto rounded-full bg-card shadow-sm hover:border-primary hover:text-primary"
        style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }} onClick={insert}>
        <Plus />
      </Button>
    </EdgeLabelRenderer>
  </>;
}

const edgeTypes = { insert: InsertEdge };

function InsertMenu({ edge, insert }: { edge: Path; insert: (type: FlowNode["type"], exit: FlowExit) => void }) {
  const [branch, choose] = useState<FlowNode["type"]>();
  if (branch) return <>
    <p>Which {titles[branch].toLowerCase()} exit should continue to <strong>{edge.to}</strong>?</p>
    {exits[branch].map(exit => (
      <Button key={exit} variant="outline" className="capitalize" onClick={() => insert(branch, exit)}>{exit}</Button>
    ))}
    <Button variant="ghost" onClick={() => choose(undefined)}>Back</Button>
  </>;
  return <>
    <p className="text-sm text-muted-foreground">{edge.from} · {edge.exit} → {edge.to}</p>
    {stepTypes.filter(type => type !== "end").map(type => {
      const Icon = icons[type];
      const ports = exits[type];
      return (
        <Button key={type} variant="outline" className="justify-start" aria-label={"Insert " + titles[type].toLowerCase()}
          onClick={() => ports.length === 1 ? insert(type, ports[0]) : choose(type)}>
          <Icon />{titles[type]}
        </Button>
      );
    })}
  </>;
}

function positions(flow: Flow) {
  const points = new Map<string, { x: number; y: number }>();
  let level = [flow.entry];
  for (let row = 0; row < flow.nodes.length; row++) {
    let items = flow.nodes.filter((n) => level.includes(n.id) && !points.has(n.id));
    if (!items.length) items = flow.nodes.filter((n) => !points.has(n.id));
    if (!items.length) break;
    items.forEach(({ id }, i) => {
      const saved = flow.layout && Object.hasOwn(flow.layout, id) ? flow.layout[id] : undefined;
      points.set(id, saved ?? { x: 16 + i * columnPitch, y: 16 + row * rowPitch });
    });
    level = flow.edges.filter((edge) => items.some((n) => n.id === edge.from)).map((edge) => edge.to);
  }
  return points;
}

export default function FlowCanvas({ flow, post, onChange, panel, showPanel, viewport, children }: {
  flow: Flow;
  post?: FlowPost;
  onChange: (flow: Flow) => void;
  panel: EditorPanel;
  showPanel: (panel: EditorPanel) => void;
  viewport: RefObject<Viewport | null>;
  children: ReactNode;
}) {
  const [list, setList] = useState(false);
  const [initialView] = useState(() => viewport.current);
  const area = useRef<HTMLElement>(null);
  const node = panel && typeof panel === "object" && "id" in panel ? flow.nodes.find(n => n.id === panel.id) : undefined;
  const edge = panel && typeof panel === "object" && "edge" in panel ? flow.edges.find(e =>
    e.from === panel.edge.from && e.exit === panel.edge.exit && e.to === panel.edge.to) : undefined;
  const select = (id: string) => showPanel({ id });
  const full = flow.nodes.length >= 100;
  const issues = validateFlow(flow, flow.accountId);
  const diagram = useRef<ReactFlowInstance<Step | Start> | null>(null);
  const points = positions(flow);
  const entry = points.get(flow.entry);
  const nodes: (Step | Start)[] = flow.nodes.map(step => {
    const position = points.get(step.id)!;
    return {
      id: step.id, type: "step", position, width, height,
      data: {
        step, active: node === step, invalid: issues.some(issue => issue.nodeId === step.id),
        select: () => select(step.id),
        move: (dx, dy) => move(step.id, position.x + dx, position.y + dy),
      },
    };
  });
  const edges: Edge[] = flow.edges.flatMap((edge, i) => {
    const { from, exit, to } = edge;
    const source = flow.nodes.find(n => n.id === from);
    return source && exits[source.type].includes(exit) && points.has(to)
      ? [{ id: String(i), source: from, sourceHandle: exit, target: to, type: full ? "default" : "insert",
          data: { edge, insert: () => showPanel({ edge }) } }] : [];
  });
  if (entry) {
    const trigger = flow.trigger.type === "keywords" ? flow.trigger.keywords.join(", ") || "Choose keywords" :
      anyTriggerLabel(flow.scope);
    const startHeight = ["media", "share", "permalink"].includes(flow.scope.type) ? 104 : 76;
    nodes.unshift({ id: "start!", type: "start", draggable: false, width, height: startHeight,
      position: { x: entry.x, y: entry.y - startHeight - 68 },
      data: { target: scopeLabel(flow.scope), trigger, post, edit: () => showPanel("Trigger") } });
    edges.unshift({ id: "entry", source: "start!", sourceHandle: null, target: flow.entry });
  }

  function update(step: FlowNode) {
    onChange({ ...flow, nodes: flow.nodes.map((n) => n === node ? step : n) });
  }

  function move(id: string, x: number, y: number) {
    const current = points.get(id);
    if (current && (x !== current.x || y !== current.y))
      onChange({ ...flow, layout: { ...flow.layout, [id]: { x: Math.round(x), y: Math.round(y) } } });
  }

  function connect(from: string, exit: FlowExit, to: string) {
    if (panel && typeof panel === "object" && "edge" in panel) showPanel(null);
    const others = flow.edges.filter(edge => edge.from !== from || edge.exit !== exit);
    onChange({ ...flow, edges: to === disconnected ? others : [...others, { from, exit, to }] });
  }

  function remove() {
    if (!node) return;
    const layout = { ...flow.layout };
    delete layout[node.id];
    onChange({ ...flow, layout,
      nodes: flow.nodes.filter((n) => n !== node),
      edges: flow.edges.filter((e) => e.from !== node.id && e.to !== node.id),
    });
    showPanel(null);
  }

  function add(type: FlowNode["type"], exit?: FlowExit) {
    if (full) return;
    let id: string = type;
    for (let i = 2; flow.nodes.some((n) => n.id === id); i++) id = type + i;
    const step: FlowNode = type === "message" ? { id, type, text: "" } :
      type === "condition" ? { id, type, field: "city", purpose: "", operator: "equals", value: "" } :
      type === "split" ? { id, type, a: 50, b: 50 } :
      type === "delay" ? { id, type, minutes: 10 } :
      type === "question" ? { id, type, field: "email", purpose: "" } :
      type === "follow" ? { id, type, strict: false } : { id, type };
    if (edge && exit) {
      onChange(insertStep(flow, edge, step, exit, points));
    } else {
      const rect = area.current!.getBoundingClientRect();
      const center = diagram.current?.screenToFlowPosition({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
      const next = { ...flow, nodes: [...flow.nodes, step] };
      if (center && !list) {
        const point = { x: Math.round(center.x - width / 2), y: Math.round(center.y - height / 2) };
        const occupied = () => nodes.some(n =>
          Math.abs(n.position.x - point.x) < width + 16 && Math.abs(n.position.y - point.y) < height + 16);
        if (occupied()) {
          point.x -= columnPitch;
          for (let i = 1; i <= nodes.length && occupied(); i++) point.y += (i % 2 ? -i : i) * rowPitch;
        }
        next.layout = { ...flow.layout, [id]: point };
      }
      onChange(next);
    }
    select(id);
  }

  return (
    <section ref={area} aria-label="Visual editor" className="absolute inset-0 isolate overflow-hidden bg-background text-sm">
      <div className="absolute top-3 left-3 z-10 flex max-w-[calc(100%-1.5rem)] gap-1 overflow-auto rounded-xl border bg-card p-1 shadow-sm">
        {(["Trigger", "Settings", "Preview"] as const).map((name, i) => {
          const Icon = [Zap, SlidersHorizontal, Eye][i];
          return <Button key={name} size="sm" variant={panel === name ? "secondary" : "ghost"}
            aria-pressed={panel === name} className="max-sm:px-2" onClick={() => showPanel(name)}>
            <Icon className="max-sm:hidden" />{name}
          </Button>;
        })}
        <Button size="sm" variant={list ? "secondary" : "ghost"} onClick={() => { setList(!list); showPanel(null); }}>
          <ListOrdered className="max-sm:hidden" />{list ? "Show diagram" : "Step list"}
        </Button>
      </div>
      <div role="group" aria-label="Add a step"
        className="absolute bottom-3 left-1/2 z-10 flex max-h-[calc(100%-9rem)] max-w-[calc(100%-1.5rem)] -translate-x-1/2 gap-1 overflow-auto rounded-xl border bg-card p-1 shadow-md md:top-1/2 md:bottom-auto md:left-3 md:-translate-y-1/2 md:translate-x-0 md:flex-col">
        {stepTypes.map(type => {
          const Icon = icons[type];
          const title = "Add " + titles[type].toLowerCase();
          return <Tooltip key={type}>
            <TooltipTrigger asChild>
              <Button type="button" size="icon" variant="ghost" disabled={full} aria-label={title} onClick={() => add(type)}>
                <Icon className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{title}</TooltipContent>
          </Tooltip>;
        })}
      </div>
      {list && (
        <ol aria-label="Steps" className="absolute inset-3 top-16 bottom-16 grid list-decimal content-start gap-2 overflow-auto px-7 py-2 md:left-20 md:w-80">
          {Array.from(points.keys(), (id) => {
            const step = flow.nodes.find((n) => n.id === id)!;
            return (
              <li key={id}>
                <Button type="button" id={"list-step-" + id} aria-pressed={node === step}
                  variant={node === step ? "secondary" : "outline"} className="h-auto w-full justify-start py-2 whitespace-normal"
                  aria-invalid={issues.some((issue) => issue.nodeId === id)} onClick={() => select(id)}>
                  <span className="break-all">{label(step)}</span>
                </Button>
              </li>
            );
          })}
        </ol>
      )}
      <section aria-label="Flow diagram" inert={list} aria-hidden={list} className={list ? "size-full opacity-0" : "size-full"}>
        <ReactFlow<Step | Start> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          onInit={instance => { diagram.current = instance; }} fitView={!initialView} fitViewOptions={fitOptions}
          defaultViewport={initialView ?? undefined} onMoveEnd={(_, view) => { viewport.current = view; }}
          onPaneClick={() => showPanel(null)}
          nodeDragThreshold={0} minZoom={0.05} nodesFocusable={false} edgesFocusable={false} elementsSelectable={false}
          deleteKeyCode={null} panOnDrag zoomOnScroll zoomOnPinch
          defaultEdgeOptions={{ style: { stroke: "var(--subtle)", strokeWidth: 1.5 } }}
          onNodesChange={changes => {
            for (const { id, position } of changes.getByType("position")) {
              if (position && points.has(id)) move(id, position.x, position.y);
            }
          }}
          isValidConnection={({ source, target }) => source !== target && source !== "start!"}
          onConnect={({ source, sourceHandle, target }) => {
            const step = flow.nodes.find(n => n.id === source);
            const exit = step && exits[step.type].find(port => port === sourceHandle);
            if (exit && points.has(target)) connect(source, exit, target);
          }}>
          <Background gap={22} size={1.3} color="color-mix(in srgb, var(--subtle) 32%, transparent)" />
          <MiniMap pannable zoomable className="hidden rounded-lg border shadow-sm lg:block"
            style={{ width: 156, height: 96, bottom: 12 }} nodeColor="var(--subtle)" bgColor="var(--paper)" />
        </ReactFlow>
        <div className="absolute bottom-16 left-3 flex items-center rounded-xl border bg-card p-1 shadow-sm md:bottom-3">
          <Button size="icon-sm" variant="ghost" aria-label="Zoom out" onClick={() => diagram.current?.zoomOut()}><Minus /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="Zoom in" onClick={() => diagram.current?.zoomIn()}><Plus /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="Fit diagram" onClick={() => diagram.current?.fitView(fitOptions)}><Maximize /></Button>
        </div>
      </section>
      {panel && (
        <aside aria-label="Flow inspector" className="@container absolute inset-x-3 top-16 bottom-16 z-10 flex flex-col rounded-2xl border bg-card shadow-lg md:inset-x-auto md:right-4 md:bottom-4 md:w-[min(24rem,40vw)] lg:top-4">
          <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
            <h3 className="truncate font-semibold">{node ? label(node) : typeof panel === "string" ? panel : "Insert step"}</h3>
            <Button size="icon-sm" variant="ghost" aria-label="Close panel" onClick={() => showPanel(null)}><X /></Button>
          </div>
          <div key={node?.id ?? (typeof panel === "string" ? panel : JSON.stringify(edge))}
            className="grid min-h-0 content-start gap-4 overflow-auto overscroll-contain p-4 wrap-anywhere">
            {children}
            {edge && <InsertMenu edge={edge} insert={add} />}
            {node && (
              <fieldset aria-label={label(node)} className="grid min-w-0 content-start gap-3">
                {issues.filter((issue) => issue.nodeId === node.id).map((issue, i) => (
                  <p key={i} role="alert" className="text-destructive">{issue.message}</p>
                ))}
                {node.type === "message" && <MessageFields key={node.id} flow={flow} node={node} update={update} visual />}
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
                      <Select value={target ?? disconnected} onValueChange={to => connect(node.id, exit, to)}>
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
          </div>
        </aside>
      )}
    </section>
  );
}
