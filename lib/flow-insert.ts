import type { Flow, FlowExit, FlowNode } from "./flow";

type Point = { x: number; y: number };

export const nodeWidth = 256;
export const nodeHeight = 110;
export const rowPitch = 184;
export const columnPitch = 320;

function overlaps(a: Point, b: Point) {
  return Math.abs(a.x - b.x) < nodeWidth && Math.abs(a.y - b.y) < nodeHeight;
}

export function insertStep(
  flow: Flow, edge: Flow["edges"][number], step: FlowNode, exit: FlowExit, positions: Map<string, Point>,
): Flow {
  const source = positions.get(edge.from)!;
  const target = positions.get(edge.to)!;
  const point = { x: source.x / 2 + target.x / 2, y: source.y / 2 + target.y / 2 };
  const layout = Object.fromEntries(positions);

  if (overlaps(point, target)) {
    // Move the destination and its descendants together, leaving neighboring branches in place.
    const downstream = new Set([edge.to]);
    for (const id of downstream) {
      for (const { from, to } of flow.edges) {
        if (from === id && to !== edge.from && positions.has(to)) downstream.add(to);
      }
    }
    const fixed = [...positions].filter(([id]) => !downstream.has(id));
    const pitch = target.y < source.y ? -rowPitch : rowPitch;
    const shift = source.y + 2 * pitch - target.y;
    const moved = [...downstream].map(id => {
      const { x, y } = layout[id];
      return [id, { x, y: y + shift }] as const;
    });
    if (!moved.some(([, p]) => fixed.some(([, other]) => overlaps(p, other)))) {
      for (const [id, p] of moved) layout[id] = p;
      point.x = target.x;
      point.y = source.y + pitch;
    }
  }

  // An occupied midpoint can occur on a hand-arranged canvas.
  for (const other of Object.values(layout).sort((a, b) => a.x - b.x)) {
    if (overlaps(point, other)) point.x = other.x + columnPitch;
  }
  const nodes = [...flow.nodes];
  nodes.splice(nodes.findIndex(node => node.id === edge.to), 0, step);
  const edges = flow.edges.map(current => current === edge ? { ...edge, to: step.id } : current);
  edges.push({ from: step.id, exit, to: edge.to });
  return { ...flow, nodes, edges, layout: { ...layout, [step.id]: point } };
}
