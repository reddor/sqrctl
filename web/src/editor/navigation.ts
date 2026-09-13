import type { EngineDocument, EngineNode } from './types';
import { isGroupType } from './ports';

// Return only complete, cycle-free paths to the root canvas.
export function groupPath(doc: EngineDocument | null, id: string): EngineNode[] {
  const byId = new Map(doc?.nodes.map((n) => [n.id, n]));
  const path: EngineNode[] = [];
  const seen = new Set<string>();
  let node = byId.get(id);
  while (node && isGroupType(node.type) && !seen.has(node.id)) {
    path.unshift(node);
    if (node.id === 'root') return path;
    seen.add(node.id);
    node = byId.get(node.parent);
  }
  return [];
}

// If another client deletes the open group, return to its nearest surviving
// ancestor. Loading a different document falls back to root.
export function survivingGroup(doc: EngineDocument | null, previous: EngineDocument | null, id: string): string {
  if (groupPath(doc, id).length) return id;
  return groupPath(previous, id).reverse().find((n) => groupPath(doc, n.id).length)?.id ?? 'root';
}
