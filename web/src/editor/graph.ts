import type { Node, Edge } from '@xyflow/react';
import { layoutDocument, type Rect } from './layout';
import type { EngineDocument, NodeTypeDescriptor } from './types';

// The editor's metadata namespace, re-declared here to keep graph conversion
// self-contained. Positions are absolute canvas coordinates (React Flow does
// not nest group children as parent nodes; groups are large container boxes and
// children sit at absolute positions inside them).
export const EDITOR_KEY = 'org.example.editor';

const GROUP_W = 300;
const GROUP_H = 150;

export const isGroupType = (type: string | undefined): boolean =>
  type === 'group' || type === 'instrument';

export interface SqrctlNodeData {
  engineNode: EngineNodeLike;
  descriptor?: NodeTypeDescriptor;
  isGroup: boolean;
  connectedInputs: Set<string>;
  connectedOutputs: Set<string>;
}

// A minimal view of an engine node, so the data type stays decoupled from the
// full EngineNode shape without an extra import cycle.
interface EngineNodeLike {
  id: string;
  type: string;
  name: string;
  parameters: Record<string, number[]>;
}

// Convert an engine document into React Flow nodes and edges, using persisted
// positions where present and a layered auto-layout otherwise.
export function toGraph(
  doc: EngineDocument,
  types: Map<string, NodeTypeDescriptor>,
): { nodes: Node[]; edges: Edge[]; rects: Map<string, Rect> } {
  const layout = layoutDocument(doc);
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));

  // Depth = number of group/instrument ancestors. Container boxes must render
  // behind their contents (low z-index); nested containers stack by depth.
  const depth = new Map<string, number>();
  const depthOf = (id: string, seen: Set<string> = new Set()): number => {
    if (seen.has(id)) return 0;
    seen.add(id);
    const n = byId.get(id);
    if (!n) return 0;
    const parent = n.parent && n.parent !== 'root' ? n.parent : '';
    if (parent && byId.has(parent) && isGroupType(byId.get(parent)!.type)) {
      return 1 + depthOf(parent, seen);
    }
    return 0;
  };
  for (const n of doc.nodes) depth.set(n.id, depthOf(n.id));

  // Which input/output ports of each node are already wired, so the node can
  // hide the control for a connected input (the value then comes from a source).
  const connectedIn = new Map<string, Set<string>>();
  const connectedOut = new Map<string, Set<string>>();
  for (const c of doc.connections) {
    if (!connectedIn.has(c.to)) connectedIn.set(c.to, new Set());
    if (!connectedOut.has(c.from)) connectedOut.set(c.from, new Set());
    connectedIn.get(c.to)!.add(c.input);
    connectedOut.get(c.from)!.add(c.output);
  }

  const nodes: Node[] = [];
  for (const n of doc.nodes) {
    if (n.id === 'root') continue; // root is the canvas, not a drawn node
    const editor = (n.metadata?.[EDITOR_KEY] ?? {}) as { position?: [number, number] };
    const isGroup = isGroupType(n.type);
    const rect =
      layout.get(n.id) ??
      { x: 0, y: 0, width: isGroup ? GROUP_W : 190, height: isGroup ? GROUP_H : 72 };
    const meta = editor.position;
    const position = meta ? { x: meta[0], y: meta[1] } : { x: rect.x, y: rect.y };
    const d = depth.get(n.id) ?? 0;

    nodes.push({
      id: n.id,
      type: isGroup ? 'groupNode' : 'sqrctlNode',
      position,
      data: {
        engineNode: n,
        descriptor: types.get(n.type),
        isGroup,
        connectedInputs: connectedIn.get(n.id) ?? new Set(),
        connectedOutputs: connectedOut.get(n.id) ?? new Set(),
      },
      // Groups sit behind their contents; nested containers stack by depth.
      zIndex: isGroup ? d : 100 + d,
      ...(isGroup ? { width: rect.width, height: rect.height } : {}),
    });
  }

  const edges: Edge[] = doc.connections.map((c) => ({
    id: c.id,
    source: c.from,
    target: c.to,
    sourceHandle: c.output,
    targetHandle: c.input,
    type: 'smoothstep',
    animated: c.input === 'in' || c.output === 'out',
  }));

  return { nodes, edges, rects: layout };
}

// Persist a node's current canvas position back into the document metadata so it
// survives a snapshot and replicates to other clients.
export function positionOp(nodeId: string, position: [number, number]) {
  return { op: 'node.metadata.set', id: nodeId, key: EDITOR_KEY, value: { position } };
}

// All node ids whose parent chain descends from `groupId` (recursive).
export function descendantIds(doc: EngineDocument, groupId: string): string[] {
  const out: string[] = [];
  const visit = (id: string) => {
    for (const n of doc.nodes) {
      if (n.parent === id) {
        out.push(n.id);
        visit(n.id);
      }
    }
  };
  visit(groupId);
  return out;
}

// A sensible drop position for a click-added node: just past the current
// graph's bounding box, cascading in a loose diagonal grid so repeated adds
// don't land on top of each other.
export function defaultAddPosition(doc: EngineDocument): [number, number] {
  const layout = layoutDocument(doc);
  let maxX = 0;
  let maxY = 0;
  for (const rect of layout.values()) {
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  const count = doc.nodes.length;
  const step = 34;
  const col = count % 6;
  const row = Math.floor(count / 6);
  return [maxX + 60 + col * step, maxY + 60 + row * 26 + col * 10];
}
