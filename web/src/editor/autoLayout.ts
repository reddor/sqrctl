import type { EngineDocument, EngineNode, NodeTypeDescriptor } from './types';
import { GRID, layoutDocument, NODE_HEADER_HEIGHT, portRowHeights, positionLocked, snap, type Rect } from './layout';
import { descriptorFor } from './ports';
import { editorMetadata } from './parameters';
import { mixerSendTaps, mixerTarget } from './mixer';
import { routingCost } from './routing';

// Horizontal pitch and minimum vertical clearance, in canvas grid squares.
export const spacingPresets = {
  Compact: { columns: 17, rows: 1 },
  Balanced: { columns: 19, rows: 2 },
  Spacious: { columns: 22, rows: 4 },
};
export type Spacing = keyof typeof spacingPresets;
export interface LayoutOptions {
  selection?: string[];
  spacing?: Spacing;
  heights?: Map<string, number>;
}

interface Card {
  node: EngineNode;
  rect: Rect;
  locked: boolean;
  column: number;
  inputs: Map<string, number>;
  outputs: Map<string, number>;
  before: Link[];
  after: Link[];
}
interface Link { card: Card; offset: number }
const output = (c: Card) => c.node.type === 'group.output' || c.node.id === 'master';
const ceilGrid = (n: number) => Math.ceil(n / GRID) * GRID;

// Trace upstream from feedback nodes first. The cycle then breaks at the
// feedback output, leaving the forward signal chain in processing order.
function columns(cards: Card[]) {
  const visiting = new Set<Card>();
  const rank = (c: Card): number => {
    if (c.column >= 0) return c.column;
    if (visiting.has(c)) return -1;
    visiting.add(c);
    c.column = Math.max(0, ...c.before.map(({ card }) => rank(card) + 1));
    visiting.delete(c);
    return c.column;
  };
  cards.filter(c => c.node.type === 'feedback').forEach(rank);
  cards.forEach(rank);
  // Keep short modulation branches near the processor that uses them.
  // Boundary inputs stay in column zero and feedback arcs never pull a
  // processor behind its own source.
  for (const c of [...cards].sort((a, b) => b.column - a.column)) {
    if (c.node.type === 'group.input' || !c.after.length) continue;
    const next = Math.min(...c.after.map(l => l.card.column));
    if (next > c.column + 1) c.column = next - 1;
  }
  // Pack loose cards into rows instead of one unbounded vertical stack.
  // They share the same pitch as connected columns.
  const loose = cards.filter(c => !c.locked && !c.before.length && !c.after.length && !output(c) && c.node.type !== 'group.input');
  const width = Math.max(1, Math.ceil(Math.sqrt(loose.length / 2)));
  loose.forEach((c, i) => { c.column = i % width; });
  const last = Math.max(-1, ...cards.filter(c => !output(c)).map(c => c.column)) + 1;
  for (const c of cards) if (output(c)) c.column = last;
  return loose;
}

// Separate connected signal chains into horizontal bands. The same column
// pitch across bands keeps group interfaces aligned, even for short chains.
function bands(cards: Card[]) {
  const seen = new Set<Card>(), result: Card[][][] = [];
  for (const start of cards) {
    if (seen.has(start)) continue;
    const group = new Map<number, Card[]>();
    const queue = [start];
    seen.add(start);
    for (const c of queue) {
      if (!group.has(c.column)) group.set(c.column, []);
      group.get(c.column)!.push(c);
      for (const { card } of [...c.before, ...c.after]) if (!seen.has(card)) {
        seen.add(card);
        queue.push(card);
      }
    }
    result.push([...group.keys()].sort((a, b) => a - b).map(k => group.get(k)!));
  }
  return result;
}

// Sort each column by the average vertical position of the ports feeding it
// (or receiving its outputs on the reverse sweep). Ties keep their old order.
function sweep(group: Card[][], forward: boolean) {
  for (const column of forward ? group : [...group].reverse()) {
    const centers = new Map<Card, number>();
    for (const c of column) {
      const links = (forward ? c.before : c.after).filter(l => forward ? l.card.column < c.column : l.card.column > c.column);
      centers.set(c, links.length ? links.reduce((sum, l) => sum + l.card.rect.y + l.offset, 0) / links.length
        : c.rect.y + c.rect.height / 2);
    }
    column.sort((a, b) => centers.get(a)! - centers.get(b)!);
  }
}

export function autoLayout(doc: EngineDocument, types: Map<string, NodeTypeDescriptor>, parent: string, options: LayoutOptions = {}) {
  const preset = spacingPresets[options.spacing ?? 'Balanced'];
  const pitch = preset.columns * GRID, gap = preset.rows * GRID;
  const selection = options.selection && new Set(options.selection);
  const rects = layoutDocument(doc, types);
  const connected = new Map<string, Set<string>>();
  for (const e of doc.connections) {
    if (!connected.has(e.to)) connected.set(e.to, new Set());
    connected.get(e.to)!.add(e.input);
  }
  const visible = new Map<string, Card>();
  for (const node of doc.nodes) {
    if (node.parent !== parent) continue;
    const rect = rects.get(node.id)!;
    rect.height = options.heights?.get(node.id) || rect.height;
    const { inputs = [], outputs = [] } = descriptorFor(doc, node, types) ?? {};
    const heights = portRowHeights(node, inputs, outputs, connected.get(node.id));
    let y = NODE_HEADER_HEIGHT;
    const centers = heights.map(h => { y += h; return y - h / 2; });
    visible.set(node.id, { node, rect, column: -1, before: [], after: [], locked: positionLocked(node),
      inputs: new Map(inputs.map((p, i) => [p.id, centers[i]])), outputs: new Map(outputs.map((p, i) => [p.id, centers[i]])) });
  }
  const all = [...visible.values()];
  const cards = all.filter(c => !selection || selection.has(c.node.id));
  const moving = cards.filter(c => !c.locked);
  if (!moving.length) return rects;
  const fixed = all.filter(c => c.locked || (selection && !selection.has(c.node.id))).map(c => c.rect).sort((a, b) => a.y - b.y);
  const link = (from: string, to: string, out = 'out', input = 'in') => {
    const a = visible.get(from), b = visible.get(to);
    if (!a || !b || a === b || (selection && (!selection.has(from) || !selection.has(to)))) return;
    a.after.push({ card: b, offset: b.inputs.get(input) ?? 53 });
    b.before.push({ card: a, offset: a.outputs.get(out) ?? 53 });
  };
  const edges = doc.connections.filter(e => visible.has(e.from) && visible.has(e.to));
  for (const e of edges) link(e.from, e.to, e.output, e.input);
  // Nested track channels often feed a bus in the parent graph without a
  // visible wire. Order the containing modules without touching their children.
  const parents = new Map(doc.nodes.map(n => [n.id, n.parent]));
  const representative = (id: string) => {
    let remaining = parents.size;
    while (id && id !== parent && !visible.has(id) && remaining-- > 0) id = parents.get(id) ?? '';
    return id;
  };
  for (const node of doc.nodes) if (node.type === 'mixer.channel') {
    const source = representative(node.id);
    link(source, representative(mixerTarget(node)));
    for (const bus of Object.keys(mixerSendTaps(node))) link(source, representative(bus));
  }

  cards.sort((a, b) => Number(editorMetadata(a.node).portOrder ?? 0) - Number(editorMetadata(b.node).portOrder ?? 0)
    || a.node.id.localeCompare(b.node.id));
  const loose = columns(cards);
  const groups = bands(cards.filter(c => !loose.includes(c)));
  const anchor = cards.find(c => c.locked);
  const left = anchor ? snap(anchor.rect.x - anchor.column * pitch)
    : selection ? snap(Math.min(...cards.map(c => c.rect.x))) : 0;
  const top = selection ? snap(Math.min(...cards.map(c => c.rect.y))) : 0;
  const right = Math.max(...cards.map(c => left + c.column * pitch),
    ...cards.filter(c => c.locked && !output(c)).map(c => ceilGrid(c.rect.x + pitch)));
  const fitRow = (r: Rect, y: number) => {
    for (const other of fixed) {
      if (other.y >= y + r.height + gap) break;
      if (r.x < other.x + other.width + GRID && r.x + r.width + GRID > other.x)
        y = Math.max(y, ceilGrid(other.y + other.height + gap));
    }
    return y;
  };
  // Reserve a stable first row for at least one column, regardless of which
  // of its cards ends up first after crossing reduction.
  const first = groups.find(g => g.some(col => col.some(c => !c.locked)));
  const origin = selection && first ? Math.min(...first.map(column => {
    const stack = column.filter(c => !c.locked);
    if (!stack.length) return Infinity;
    const c = stack[0];
    return fitRow({ ...c.rect, x: output(c) ? right : left + pitch * c.column,
      height: Math.max(...stack.map(item => item.rect.height)) }, top);
  })) : top;
  const place = () => {
    let start = origin;
    for (const group of groups) {
      const stacks = group.map(column => column.filter(c => !c.locked));
      const sizes = stacks.map(stack => stack.reduce((n, c) => n + ceilGrid(c.rect.height) + gap, 0));
      const tallest = Math.max(...sizes);
      if (!tallest) continue;
      let end = start;
      stacks.forEach((stack, index) => {
        // A selection is anchored to its topmost card. Centering its first
        // band can shift that anchor on every run when a sibling blocks it.
        let y = selection && group === first ? start : start + snap((tallest - sizes[index]) / 2);
        for (const c of stack) {
          const r = c.rect;
          r.x = output(c) ? right : left + pitch * c.column;
          r.y = fitRow(r, y);
          y = r.y + ceilGrid(r.height) + gap;
        }
        end = Math.max(end, y);
      });
      start = end + gap;
    }
    let end = start;
    for (const c of loose) {
      if (c.column === 0) start = end;
      const r = c.rect;
      r.x = left + pitch * c.column;
      r.y = fitRow(r, start);
      end = Math.max(end, r.y + ceilGrid(r.height) + gap);
    }
  };

  const cost = () => routingCost(edges.map(e => {
    const a = visible.get(e.from)!, b = visible.get(e.to)!;
    return { id: e.id, feedback: a.node.type === 'feedback',
      source: { x: a.rect.x + a.rect.width + 10, y: a.rect.y + (a.outputs.get(e.output) ?? 53) },
      target: { x: b.rect.x - 10, y: b.rect.y + (b.inputs.get(e.input) ?? 53) } };
  }), all.map(c => c.rect));
  place();
  // Compare actual routes for normal-size patches. Bound work for large
  // canvases by using only the two ordering sweeps before final routing.
  const compare = edges.length > 0 && edges.length <= 96 && groups.some(g => g.some(col => col.length > 1));
  let best = compare ? cost() : Infinity;
  let order = moving.map(c => c.rect.y);
  for (const forward of [true, false]) {
    for (const group of groups) sweep(group, forward);
    place();
    if (compare) {
      const score = cost();
      if (score < best) { best = score; order = moving.map(c => c.rect.y); }
    }
  }
  if (compare) moving.forEach((c, i) => { c.rect.y = order[i]; });
  return rects;
}
