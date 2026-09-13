import type { EngineDocument, NodeTypeDescriptor } from './types';
import { descriptorFor, isGroupType } from './ports';
import { editorMetadata } from './parameters';

export interface Rect { x: number; y: number; width: number; height: number }
export const NODE_WIDTH = 300;

// Every parent is an independent canvas. Existing saved coordinates remain
// valid, but moving a group card never changes the layout inside that group.
export function layoutDocument(doc: EngineDocument, types = new Map<string, NodeTypeDescriptor>()): Map<string, Rect> {
  const rects = new Map<string, Rect>();
  const visited = new Set<string>();
  const place = (parent: string) => {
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
    let x = 0;
    for (const col of cols) {
      let y = 0;
      let width = NODE_WIDTH;
      for (const n of kids.filter((k) => columns.get(k.id) === col)) {
        const saved = editorMetadata(n).position;
        const rect: Rect = { x: saved?.[0] ?? x, y: saved?.[1] ?? y, width: NODE_WIDTH, height: 80 };
        const desc = descriptorFor(doc, n, types);
        const rows = Math.max(desc?.inputs.length ?? 0, desc?.outputs.length ?? 0);
        rect.height = 36 + 22 * rows;
        if (isGroupType(n.type)) {
          rect.height += 30;
          place(n.id);
        }
        rects.set(n.id, rect);
        width = Math.max(width, rect.width);
        y += rect.height + 40;
      }
      x += width + 80;
    }
  };
  place('root');
  return rects;
}
