import type { EngineDocument, EngineNode } from './types';
import { isGroupType } from './ports';
import { mixerName } from './mixer';

export function graphNodeName(doc: EngineDocument, node: EngineNode): string {
  if (node.type.startsWith('mixer.')) return mixerName(doc, node);
  if (node.name) return node.name;
  if (node.type === 'sample') return 'Sampler';
  if (node.type === 'group.input' || node.type === 'group.output') return String(node.data.port ?? node.type);
  return node.type;
}

// Walk from root so unreachable nodes cannot be offered as destinations.
export function patchIndex(doc: EngineDocument) {
  const children = new Map<string, EngineNode[]>();
  for (const n of doc.nodes) {
    if (n.id === 'root') continue;
    if (!children.has(n.parent)) children.set(n.parent, []);
    children.get(n.parent)!.push(n);
  }
  const entries = [];
  const paths = new Map([['root', 'Root']]);
  for (const [parent, path] of paths) {
    for (const node of children.get(parent) ?? []) {
      const name = graphNodeName(doc, node);
      entries.push({ node, name, path, text: [name, node.type, node.id, path].join(' ').toLowerCase() });
      if (isGroupType(node.type)) paths.set(node.id, path + ' › ' + name);
    }
  }
  return entries;
}

export function findInPatch(index: ReturnType<typeof patchIndex>, group: string, search: string) {
  const query = search.trim().toLowerCase();
  const terms = query.split(/\s+/);
  const rank = ({ node, name }: typeof index[number]) => {
    if (!query) return 0;
    if (node.id.toLowerCase() === query || name.toLowerCase() === query) return 0;
    if (name.toLowerCase().startsWith(query) || node.type.toLowerCase() === query) return 1;
    return 2;
  };
  return index.filter(item => terms.every(t => item.text.includes(t)))
    .sort((a, b) => rank(a) - rank(b) || Number(b.node.parent === group) - Number(a.node.parent === group)
      || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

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
