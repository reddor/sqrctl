import type { EngineDocument, EngineNode, NodeTypeDescriptor, PortDescriptor } from './types';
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
        const connected = new Set(doc.connections.filter((e) => e.to === n.id).map((e) => e.input));
        rect.height = NODE_HEADER_HEIGHT + 2 + portRowHeights(n, desc?.inputs ?? [], desc?.outputs ?? [], connected).reduce((sum, h) => sum + h, 0);
        if (n.type === 'midi.input' || n.type === 'midi.output' || n.type === 'osc.output') rect.height += 32;
        if (n.type === 'midi.input') rect.height += 164;
        if (n.type === 'mixer.channel' || n.type === 'mixer.sendto') rect.height += 28;
        if (isPattern(n.type)) rect.height += 144;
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
  // A fresh master has no saved position. Keep the output sink to the right
  // of the other root cards, including nodes with explicit saved coordinates.
  const master = doc.nodes.find((n) => n.id === 'master');
  const masterRect = rects.get('master');
  if (master && masterRect && !editorMetadata(master).position) {
    const siblings = doc.nodes.filter((n) => n.parent === 'root' && n.id !== 'master');
    if (siblings.length) masterRect.x = Math.max(...siblings.map((n) => { const r = rects.get(n.id)!; return r.x + r.width; })) + 80;
  }
  return rects;
}
