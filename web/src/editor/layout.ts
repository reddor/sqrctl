import { EDITOR_METADATA_KEY, type EngineDocument, type EngineNode, type NodeTypeDescriptor, type PortDescriptor } from './types';
import { descriptorFor, isGroupType } from './ports';
import { editorMetadata } from './parameters';
import { isPattern } from './patterns';

export interface Rect { x: number; y: number; width: number; height: number }
export const NODE_WIDTH = 320;
export const NODE_HEADER_HEIGHT = 36;
export function portRowHeights(node: EngineNode, inputs: PortDescriptor[], outputs: PortDescriptor[], connected = new Set<string>()): number[] {
  return Array.from({ length: Math.max(inputs.length, outputs.length) }, (_, i) => {
    const port = inputs[i];
    const channels = port?.kind === 'signal' && !connected.has(port.id) ? (node.parameters[port.id] ?? port.default ?? [0]).length : 1;
    return Math.max(34, channels * 26 + 8);
  });
}

export function cardHeight(doc: EngineDocument, n: EngineNode, types: Map<string, NodeTypeDescriptor>, connected: Set<string>) {
  const desc = descriptorFor(doc, n, types);
  let height = NODE_HEADER_HEIGHT + 2 + portRowHeights(n, desc?.inputs ?? [], desc?.outputs ?? [], connected).reduce((sum, h) => sum + h, 0);
  if (n.type === 'midi.input' || n.type === 'midi.output' || n.type === 'osc.output') height += 32;
  if (n.type === 'midi.input') height += 164;
  if (n.type === 'mixer.channel' || n.type === 'mixer.sendto') height += 28;
  if (isPattern(n.type)) height += 144;
  if (isGroupType(n.type)) height += 30;
  return height;
}

// Slide along the nearest available row or column. Testing the boundaries
// of occupied intervals also finds gaps in a dense stack without a grid scan.
export function freePosition(wanted: Rect, occupied: Rect[], gap = 32): Rect {
  const { x, y, width, height } = wanted;
  const rows = new Set([y]);
  for (const r of occupied) {
    rows.add(r.y - gap - height);
    rows.add(r.y + r.height + gap);
  }
  let best = wanted, distance = Infinity;
  const sorted = [...occupied].sort((a, b) => a.x - b.x);
  for (const top of [...rows].sort((a, b) => Math.abs(a - y) - Math.abs(b - y))) {
    if ((top - y) ** 2 >= distance) break;
    let left = -Infinity;
    const tryGap = (right: number) => {
      if (left > right) return;
      const px = Math.max(left, Math.min(x, right));
      const d = (px - x) ** 2 + (top - y) ** 2;
      if (d < distance) { distance = d; best = { ...wanted, x: px, y: top }; }
    };
    for (const r of sorted) {
      if (r.y >= top + height + gap || r.y + r.height + gap <= top) continue;
      tryGap(r.x - gap - width);
      left = Math.max(left, r.x + r.width + gap);
    }
    tryGap(Infinity);
  }
  return best;
}

// Arrange one canvas. Only the requested nodes participate in layering on
// explicit arrange. Other cards are obstacles and keep their exact coordinates.
function layer(kids: EngineNode[], rects: Map<string, Rect>, incoming: Map<string, string[]>, arrange?: Set<string>) {
  const moving = kids.filter(n => arrange ? arrange.has(n.id) : !editorMetadata(n).position);
  if (!moving.length) return;
  const ids = new Set((arrange ? moving : kids).map(n => n.id));
  const columns = new Map<string, number>();
  const column = (id: string): number => {
    if (columns.has(id)) return columns.get(id)!;
    columns.set(id, 0); // terminate feedback loops
    let col = 0;
    for (const from of incoming.get(id) ?? []) if (ids.has(from) && from !== id) col = Math.max(col, column(from) + 1);
    columns.set(id, col);
    return col;
  };
  const originX = arrange ? Math.min(...moving.map(n => rects.get(n.id)!.x)) : 0;
  const originY = arrange ? Math.min(...moving.map(n => rects.get(n.id)!.y)) : 0;
  const fixed = kids.filter(n => !moving.includes(n)).map(n => rects.get(n.id)!);
  const nextY = new Map<number, number>();
  const step = NODE_WIDTH + 80;
  // Put Master last so an initial layout can keep it beyond the other cards.
  for (const n of moving.sort((a, b) => Number(a.id === 'master') - Number(b.id === 'master'))) {
    const rect = rects.get(n.id)!;
    rect.x = originX + column(n.id) * step;
    if (n.id === 'master' && kids.length > 1 && (!arrange || moving.length === kids.length)) {
      rect.x = Math.max(...kids.filter(k => k !== n).map(k => rects.get(k.id)!.x)) + step;
    }
    rect.y = nextY.get(rect.x) ?? originY;
    for (const other of fixed.filter(r => Math.abs(r.x - rect.x) < NODE_WIDTH + 32).sort((a, b) => a.y - b.y)) {
      if (rect.y + rect.height + 40 > other.y) rect.y = Math.max(rect.y, other.y + other.height + 40);
    }
    nextY.set(rect.x, rect.y + rect.height + 40);
  }
}

export function layoutDocument(doc: EngineDocument, types = new Map<string, NodeTypeDescriptor>(), arrange?: Set<string>): Map<string, Rect> {
  const rects = new Map<string, Rect>();
  const groups = new Map<string, EngineNode[]>(), incoming = new Map<string, string[]>(), connected = new Map<string, Set<string>>();
  for (const e of doc.connections) {
    if (!incoming.has(e.to)) incoming.set(e.to, []);
    incoming.get(e.to)!.push(e.from);
    if (!connected.has(e.to)) connected.set(e.to, new Set());
    connected.get(e.to)!.add(e.input);
  }
  for (const n of doc.nodes) {
    if (n.id === 'root') continue;
    const [x, y] = editorMetadata(n).position ?? [0, 0];
    rects.set(n.id, { x, y, width: NODE_WIDTH, height: cardHeight(doc, n, types, connected.get(n.id) ?? new Set()) });
    if (!groups.has(n.parent)) groups.set(n.parent, []);
    groups.get(n.parent)!.push(n);
  }
  for (const kids of groups.values()) layer(kids, rects, incoming, arrange);
  return rects;
}

// Resolve missing coordinates on the editor's snapshot only. The protocol
// mirror must stay byte-for-byte compatible with the next incoming JSON patch.
export function resolvePositions(doc: EngineDocument, previous: EngineDocument | null, types: Map<string, NodeTypeDescriptor>) {
  const old = new Map(previous?.nodes.map(n => [n.id, n]));
  const missing: EngineNode[] = [];
  for (const n of doc.nodes) {
    if (n.id === 'root' || editorMetadata(n).position) continue;
    n.metadata ??= {};
    const prior = old.get(n.id);
    const position = prior && prior.parent === n.parent && prior.incarnation === n.incarnation && prior.type === n.type
      ? editorMetadata(prior).position : undefined;
    if (position) n.metadata[EDITOR_METADATA_KEY] = { ...editorMetadata(n), position };
    else missing.push(n);
  }
  if (!missing.length) return;
  const rects = layoutDocument(doc, types);
  for (const n of missing) {
    const { x, y } = rects.get(n.id)!;
    n.metadata[EDITOR_METADATA_KEY] = { ...editorMetadata(n), position: [x, y] };
  }
}
