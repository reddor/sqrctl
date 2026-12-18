import type { Node, Edge } from '@xyflow/react';
import { layoutDocument, NODE_WIDTH, positionLocked, type Rect } from './layout';
import { EDITOR_METADATA_KEY, type EngineDocument, type EngineNode, type NodeTypeDescriptor, type Operation } from './types';
import { descriptorFor, isGroupType } from './ports';
import { editorMetadata } from './parameters';
import { mixerName, mixerTarget, mixerSendTaps } from './mixer';
export { isGroupType } from './ports';

// Positions are coordinates within the node's parent canvas.
export const EDITOR_KEY = EDITOR_METADATA_KEY;

export interface SqrctlNodeData {
  engineNode: EngineNode;
  descriptor?: NodeTypeDescriptor;
  isGroup: boolean;
  childCount: number;
  connectedInputs: Set<string>;
  connectedOutputs: Set<string>;
  displayName: string;
  cardHeight: number;
  mixerDestination?: string;
}

// Convert an engine document into React Flow nodes and edges, using persisted
// positions where present and a layered auto-layout otherwise.
export function toGraph(
  doc: EngineDocument,
  types: Map<string, NodeTypeDescriptor>,
  parent = 'root',
): { nodes: Node[]; edges: Edge[]; rects: Map<string, Rect> } {
  const layout = layoutDocument(doc, types);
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
  for (const n of doc.nodes) if (n.type === 'mixer.channel') {
    const target = mixerTarget(n);
    if (target) {
      if (!connectedIn.has(target)) connectedIn.set(target, new Set());
      connectedIn.get(target)!.add('in');
    }
    for (const aux of Object.keys(mixerSendTaps(n))) {
      if (!connectedIn.has(aux)) connectedIn.set(aux, new Set());
      connectedIn.get(aux)!.add('in');
    }
  }

  const nodes: Node[] = [];
  for (const n of doc.nodes) {
    if (n.id === 'root' || n.parent !== parent) continue;
    const isGroup = isGroupType(n.type);
    const rect =
      layout.get(n.id) ??
      { x: 0, y: 0, width: NODE_WIDTH, height: 72 };
    const position = { x: rect.x, y: rect.y };

    nodes.push({
      id: n.id,
      deletable: n.id !== 'master' && n.id !== 'mixer-sum',
      draggable: !positionLocked(n),
      type: isGroup ? 'groupNode' : 'sqrctlNode',
      position,
      data: {
        cardHeight: rect.height,
        engineNode: n,
        descriptor: descriptorFor(doc, n, types),
        isGroup,
        childCount: isGroup ? doc.nodes.filter((child) => child.parent === n.id).length : 0,
        connectedInputs: connectedIn.get(n.id) ?? new Set(),
        connectedOutputs: connectedOut.get(n.id) ?? new Set(),
        displayName: n.type.startsWith('mixer.') ? mixerName(doc, n) : n.name || (n.type === 'sample' ? 'Sampler' : '') ||
          (n.type === 'group.input' || n.type === 'group.output' ? String(n.data.port ?? n.type) : n.type),
        ...(n.type === 'mixer.channel' ? { mixerDestination: mixerTarget(n) ? mixerName(doc, doc.nodes.find((p) => p.id === mixerTarget(n)) ?? n) : 'None' } : {}),
        ...(n.type === 'mixer.sendto' ? { mixerDestination: 'Aux sum · graph output' } : {}),
      },
      width: rect.width,
    });
  }

  const visible = new Map(nodes.map(n => [n.id, n.data as unknown as SqrctlNodeData]));
  const edges: Edge[] = doc.connections.filter((c) => visible.has(c.from) && visible.has(c.to)).map((c) => ({
    id: c.id,
    source: c.from,
    target: c.to,
    sourceHandle: c.output,
    targetHandle: c.input,
    type: 'connection',
    data: { kind: visible.get(c.from)!.descriptor?.outputs.find(p => p.id === c.output)?.kind ?? 'signal',
      feedback: visible.get(c.from)!.engineNode.type === 'feedback' },
  }));

  return { nodes, edges, rects: layout };
}

// Persist a node's current canvas position back into the document metadata so it
// survives a snapshot and replicates to other clients.
export function positionOp(node: EngineNode, position: [number, number]) {
  return { op: 'node.metadata.set' as const, id: node.id, key: EDITOR_KEY, value: { ...editorMetadata(node), position } };
}

export function initialPositionOps(raw: EngineDocument, view: EngineDocument, edits: Operation[]) {
  if (edits.every(e => e.op === 'parameter.set' || e.op === 'parameter.delete')) return [];
  const parents = new Set<string>(), changed = new Set<string>();
  const byId = new Map(raw.nodes.map(n => [n.id, n]));
  const includeCanvas = (id?: string) => {
    const parent = id && byId.get(id)?.parent;
    if (parent) parents.add(parent);
  };
  for (const edit of edits) {
    switch (edit.op) {
      case 'node.create': parents.add(edit.parent ?? 'root'); break;
      case 'node.move':
      case 'node.delete':
        if (edit.op === 'node.move') parents.add(edit.parent);
        includeCanvas(edit.id);
        changed.add(edit.id);
        break;
      case 'node.metadata.set':
      case 'node.metadata.delete':
        if (edit.key === EDITOR_KEY) {
          changed.add(edit.id);
          if (edit.op === 'node.metadata.set' && editorMetadata({ metadata: { [EDITOR_KEY]: edit.value } }).position) includeCanvas(edit.id);
        }
        break;
      case 'connect': includeCanvas(edit.from); break;
      case 'disconnect': includeCanvas(raw.connections.find(c => c.id === edit.id)?.from); break;
    }
  }
  const positions: ReturnType<typeof positionOp>[] = [];
  if (parents.size) for (const n of view.nodes) {
    if (positions.length + edits.length >= 512) break;
    if (!parents.has(n.parent) || changed.has(n.id)) continue;
    const original = byId.get(n.id), position = editorMetadata(n).position;
    if (original && position && !editorMetadata(original).position) positions.push(positionOp(n, position));
  }
  return positions;
}

// All node ids whose parent chain descends from `groupId` (recursive).
export function descendantIds(doc: EngineDocument, groupId: string): string[] {
  const out: string[] = [];
  const seen = new Set([groupId]);
  const visit = (id: string) => {
    for (const n of doc.nodes) {
      if (n.parent === id && !seen.has(n.id)) {
        seen.add(n.id);
        out.push(n.id);
        visit(n.id);
      }
    }
  };
  visit(groupId);
  return out;
}

// Stack click-added nodes to the left of the existing cards.
export function defaultAddPosition(doc: EngineDocument, parent = 'root', types = new Map<string, NodeTypeDescriptor>()): [number, number] {
  const layout = layoutDocument(doc, types);
  const rects = doc.nodes.filter(n => n.parent === parent).flatMap(n => layout.get(n.id) ?? []);
  if (!rects.length) return [40, 40];
  const left = Math.min(0, ...rects.map(r => r.x));
  const top = Math.min(...rects.map(r => r.y));
  const columnWidth = NODE_WIDTH + 80;
  if (left <= -columnWidth) {
    const column = rects.filter(r => r.x < left + columnWidth);
    const next = Math.max(...column.map(r => r.y + r.height)) + 48;
    if (next - top <= 2 * NODE_WIDTH) return [left, next];
  }
  return [left - columnWidth, top];
}
