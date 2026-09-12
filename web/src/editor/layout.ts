import type { EngineDocument } from './types';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const NODE_W = 190;
const NODE_H = 72;
const GROUP_W = 260;
const GROUP_H = 130;
const H_GAP = 60;
const V_GAP = 28;
const GROUP_PAD = 26;

// A deterministic layered layout for a node graph. Columns are the longest-path
// distance from a source (cycle-safe), rows are the order within a column, and
// group/instrument nodes contain their children in a nested box. Positions are
// absolute in canvas space; group children are stored relative to their group.
export function layoutDocument(doc: EngineDocument): Map<string, Rect> {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));

  // Longest-path columns from the sources (cycle-safe), so sources sit at the
  // left and sinks at the right. A node's column is 1 + its predecessor's max.
  const inAdj = new Map<string, Set<string>>();
  for (const n of doc.nodes) inAdj.set(n.id, new Set());
  for (const e of doc.connections) {
    if (byId.has(e.from) && byId.has(e.to)) inAdj.get(e.to)!.add(e.from);
  }
  const column = new Map<string, number>();
  const visiting = new Set<string>();
  const visit = (id: string): number => {
    if (column.has(id)) return column.get(id)!;
    if (visiting.has(id)) return 0; // back edge: ignore
    visiting.add(id);
    let best = 0;
    for (const pred of inAdj.get(id) ?? []) {
      if (pred === id) continue;
      best = Math.max(best, visit(pred) + 1);
    }
    visiting.delete(id);
    column.set(id, best);
    return best;
  };
  for (const n of doc.nodes) if (!column.has(n.id)) visit(n.id);

  // Group children by parent. A node is never its own child (root's parent is
  // '', mapped to 'root'); exclude it to avoid infinite recursion.
  const children = new Map<string, string[]>();
  for (const n of doc.nodes) {
    const key = n.parent || 'root';
    if (key === n.id) continue;
    if (!children.has(key)) children.set(key, []);
    children.get(key)!.push(n.id);
  }

  const rects = new Map<string, Rect>();
  const isGroup = (id: string) => {
    const t = byId.get(id)?.type;
    return t === 'group' || t === 'instrument';
  };

  // Assign a relative (x, y) within a parent, then recurse groups bottom-up.
  const placed = new Set<string>();
  const place = (parent: string, originX: number, originY: number): Rect => {
    if (placed.has(parent)) return { x: 0, y: 0, width: 0, height: 0 };
    placed.add(parent);
    const kids = (children.get(parent) ?? []).slice();
    // Order by column, then by declared order for a tidy read.
    kids.sort((a, b) => column.get(a)! - column.get(b)!);
    const byColumn = new Map<number, string[]>();
    for (const k of kids) {
      const c = column.get(k)!;
      if (!byColumn.has(c)) byColumn.set(c, []);
      byColumn.get(c)!.push(k);
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let maxBottom = 0;
    for (const [c, col] of byColumn) {
      let y = originY;
      for (const k of col) {
        const size = isGroup(k) ? { w: GROUP_W, h: GROUP_H } : { w: NODE_W, h: NODE_H };
        let width = size.w;
        let height = size.h;
        if (isGroup(k)) {
          const inner = place(k, originX + c * (NODE_W + H_GAP) + GROUP_PAD, y + GROUP_PAD);
          width = inner.width;
          height = inner.height;
        }
        const x = originX + c * (NODE_W + H_GAP);
        rects.set(k, { x, y, width, height });
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x + width);
        maxBottom = Math.max(maxBottom, y + height);
        y += height + V_GAP;
      }
    }
    if (!isFinite(minX)) minX = originX;
    return { x: minX, y: originY, width: maxX - minX, height: maxBottom - originY };
  };

  // Lay out root's children.
  place('root', 0, 0);
  // Position the root's own group box (the root group itself is not drawn).
  return rects;
}
