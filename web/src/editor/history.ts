import type { EngineDocument, EngineNode, Operation } from './types';

// Ignore authority counters, but compare every editable field. Object key order
// is immaterial; array order (parameter channels, notes) remains significant.
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export const contentKey = (doc: EngineDocument) => stable({
  nodes: doc.nodes.map(({ incarnation: _, ...n }) => n).sort((a, b) => a.id.localeCompare(b.id)),
  connections: [...doc.connections].sort((a, b) => a.id.localeCompare(b.id)), data: doc.data, transport: doc.transport,
});

// Restore through ordinary atomic operations so surviving nodes keep their DSP
// state and incarnations. Moves happen before cascading deletes (undo grouping).
export function documentOperations(current: EngineDocument, target: EngineDocument): Operation[] {
  const ops: Operation[] = [];
  const before = new Map(current.nodes.map((n) => [n.id, n]));
  const after = new Map(target.nodes.map((n) => [n.id, n]));
  const edges = new Map(target.connections.map((e) => [e.id, e]));
  const retained = new Set<string>();
  for (const edge of current.connections) {
    if (stable(edge) === stable(edges.get(edge.id))) retained.add(edge.id);
    else ops.push({ op: 'disconnect', id: edge.id });
  }
  for (const n of target.nodes) {
    const old = before.get(n.id);
    if (!old) {
      ops.push({ op: 'node.create', id: n.id, type: n.type, parent: n.parent, name: n.name, data: n.data, parameters: n.parameters, metadata: n.metadata });
      continue;
    }
    if (old.type !== n.type) throw new Error('Cannot restore a changed node type.');
    if (old.parent !== n.parent) ops.push({ op: 'node.move', id: n.id, parent: n.parent });
    if (old.name !== n.name) ops.push({ op: 'node.rename', id: n.id, name: n.name });
    if (stable(old.data) !== stable(n.data)) ops.push({ op: 'node.data', id: n.id, data: n.data });
    for (const key of Object.keys(old.parameters)) if (!(key in n.parameters)) ops.push({ op: 'parameter.delete', nodeId: n.id, portId: key });
    for (const [portId, values] of Object.entries(n.parameters)) if (stable(old.parameters[portId]) !== stable(values)) ops.push({ op: 'parameter.set', nodeId: n.id, portId, values });
    for (const key of Object.keys(old.metadata)) if (!(key in n.metadata)) ops.push({ op: 'node.metadata.delete', id: n.id, key });
    for (const [key, value] of Object.entries(n.metadata)) if (stable(old.metadata[key]) !== stable(value)) ops.push({ op: 'node.metadata.set', id: n.id, key, value });
  }
  const depth = (n: EngineNode): number => { let d = 0, p = n.parent; const seen = new Set<string>(); while (before.has(p) && !seen.has(p)) { seen.add(p); p = before.get(p)!.parent; d++; } return d; };
  const removed = current.nodes.filter((n) => !after.has(n.id));
  removed.sort((a, b) => Number(b.type === 'automation') - Number(a.type === 'automation') || depth(b) - depth(a));
  ops.push(...removed.map((n): Operation => ({ op: 'node.delete', id: n.id })));
  for (const edge of target.connections) if (!retained.has(edge.id)) ops.push({ op: 'connect', ...edge });
  if (stable(current.data) !== stable(target.data)) ops.push({ op: 'document.data', data: target.data });
  if (current.transport.tempo !== target.transport.tempo) ops.push({ op: 'transport.tempo', value: target.transport.tempo });
  return ops;
}

export interface HistoryEntry { before: EngineDocument; after: EngineDocument; label: string; gesture?: number }
export class EditHistory {
  undo: HistoryEntry[] = [];
  redo: HistoryEntry[] = [];
  clear() { this.undo = []; this.redo = []; }
  record(entry: HistoryEntry) {
    if (contentKey(entry.before) === contentKey(entry.after)) return;
    const last = this.undo.at(-1);
    if (last && entry.gesture !== undefined && last.gesture === entry.gesture) last.after = entry.after;
    else this.undo.push(entry);
    this.redo = [];
    // Bound memory for large patches as well as the number of edits.
    while (this.undo.length > 1 && (this.undo.length > 60 || JSON.stringify(this.undo).length > 8_000_000)) this.undo.shift();
    if (this.undo.at(-1) && contentKey(this.undo.at(-1)!.before) === contentKey(this.undo.at(-1)!.after)) this.undo.pop();
  }
}
