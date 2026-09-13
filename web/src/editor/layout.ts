import type { EngineDocument, NodeTypeDescriptor } from './types';
import { descriptorFor, isGroupType } from './ports';
import { editorMetadata } from './parameters';

export interface Rect { x: number; y: number; width: number; height: number }
export const NODE_WIDTH = 300;

// Coordinates are absolute. Fit containers around the actual persisted child
// positions, including nested containers, rather than an unrelated auto-layout.
export function layoutDocument(doc: EngineDocument, types = new Map<string, NodeTypeDescriptor>()): Map<string, Rect> {
  const rects = new Map<string, Rect>();
  const visited = new Set<string>();
  const place = (parent: string, originX: number, originY: number) => {
    if (visited.has(parent)) return;
    visited.add(parent);
    const kids = doc.nodes.filter((n) => n.parent === parent && n.id !== parent);
    const ids = new Set(kids.map((n) => n.id));
    const columns = new Map<string, number>();
    const visiting = new Set<string>();
    const column = (id: string): number => {
      if (columns.has(id)) return columns.get(id)!;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      let col = 0;
      for (const e of doc.connections) if (e.to === id && ids.has(e.from) && e.from !== id) col = Math.max(col, column(e.from) + 1);
      visiting.delete(id);
      columns.set(id, col);
      return col;
    };
    kids.forEach((n) => column(n.id));
    const cols = [...new Set(columns.values())].sort((a, b) => a - b);
    let x = originX;
    for (const col of cols) {
      let y = originY;
      let width = NODE_WIDTH;
      for (const n of kids.filter((k) => columns.get(k.id) === col)) {
        const saved = editorMetadata(n).position;
        let rect: Rect = { x: saved?.[0] ?? x, y: saved?.[1] ?? y, width: NODE_WIDTH, height: 80 };
        const desc = descriptorFor(doc, n, types);
        const rows = Math.max(desc?.inputs.length ?? 0, desc?.outputs.length ?? 0);
        rect.height = Math.max(58, 36 + 22 * rows);
        if (isGroupType(n.type)) {
          const header = Math.max(62, 44 + rows * 22);
          place(n.id, rect.x + 32, rect.y + header);
          const children = doc.nodes.filter((k) => k.parent === n.id).map((k) => rects.get(k.id)).filter((r): r is Rect => !!r);
          if (children.length) {
            rect.x = Math.min(rect.x, ...children.map((r) => r.x - 32));
            rect.y = Math.min(rect.y, ...children.map((r) => r.y - header));
          }
          rect.width = Math.max(360, ...children.map((r) => r.x + r.width + 32 - rect.x));
          rect.height = Math.max(header + 80, ...children.map((r) => r.y + r.height + 32 - rect.y));
        }
        rects.set(n.id, rect);
        width = Math.max(width, rect.width);
        y += rect.height + 40;
      }
      x += width + 80;
    }
  };
  place('root', 0, 0);
  return rects;
}
