import { descendantIds, positionOp } from './graph';
import { layoutDocument } from './layout';
import { descriptorFor, isGroupType } from './ports';
import { editorMetadata, sliderRange } from './parameters';
import { EDITOR_METADATA_KEY, type EngineDocument, type EngineNode, type EngineEdge, type NodeTypeDescriptor, type Operation, type SliderRange } from './types';

export interface GraphClipboard { nodes: EngineNode[]; connections: EngineEdge[]; roots: string[] }
// getRandomValues also works when a remote editor is served over plain HTTP.
export const freshId = () => `editor-${Array.from(crypto.getRandomValues(new Uint32Array(4)), (v) => v.toString(36)).join('-')}`;

export function selectionRoots(doc: EngineDocument, ids: string[]): EngineNode[] {
  const selected = new Set(ids);
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  return doc.nodes.filter((n) => {
    if (n.id === 'root' || !selected.has(n.id)) return false;
    let parent = n.parent;
    const seen = new Set<string>();
    while (parent && !seen.has(parent)) {
      if (selected.has(parent) && parent !== 'root') return false;
      seen.add(parent);
      parent = byId.get(parent)?.parent ?? '';
    }
    return true;
  });
}

export function selectionClosure(doc: EngineDocument, ids: string[]): Set<string> {
  return new Set(selectionRoots(doc, ids).flatMap((n) => [n.id, ...descendantIds(doc, n.id)]));
}

export function groupingError(doc: EngineDocument, ids: string[]): string | null {
  const roots = selectionRoots(doc, ids);
  if (!roots.length) return 'Select nodes to group.';
  if (new Set(roots.map((n) => n.parent)).size !== 1) return 'Select nodes in the same parent group.';
  if (roots.some((n) => n.type === 'audio.output')) return 'Audio outputs must stay on the root canvas. Select their source nodes to group.';
  if (roots.some((n) => n.type === 'group.input' || n.type === 'group.output')) return 'Existing group ports must stay in their parent group. Select the processing nodes to group.';
  return null;
}

export function groupOperations(doc: EngineDocument, ids: string[], types: Map<string, NodeTypeDescriptor>, id = freshId()) {
  const error = groupingError(doc, ids);
  if (error) throw new Error(error);
  const roots = selectionRoots(doc, ids);
  const inside = selectionClosure(doc, ids);
  const rects = layoutDocument(doc, types);
  const selectedRects = roots.map((n) => rects.get(n.id)!);
  const left = Math.min(...selectedRects.map((r) => r.x));
  const top = Math.min(...selectedRects.map((r) => r.y));
  const right = Math.max(...selectedRects.map((r) => r.x + r.width));
  const incoming = doc.connections.filter((e) => !inside.has(e.from) && inside.has(e.to));
  const outgoing = doc.connections.filter((e) => inside.has(e.from) && !inside.has(e.to));
  const inputs = new Map<string, { id: string; port: string }>();
  const outputs = new Map<string, { id: string; port: string }>();
  const sliders: Record<string, SliderRange> = {};
  const operations: Operation[] = [];
  // Freeze auto positions before a topology change so unrelated nodes stay put.
  for (const n of doc.nodes) {
    const r = rects.get(n.id);
    const saved = editorMetadata(n).position;
    if (r && (saved?.[0] !== r.x || saved?.[1] !== r.y)) operations.push(positionOp(n, [r.x, r.y]));
  }
  const group: Operation = { op: 'node.create', id, type: 'group', parent: roots[0].parent, name: 'Group', metadata: {} };
  operations.push(group);
  for (const n of roots) operations.push({ op: 'node.move', id: n.id, parent: id });
  for (const edge of [...incoming, ...outgoing]) operations.push({ op: 'disconnect', id: edge.id });
  const nodeById = new Map(doc.nodes.map((n) => [n.id, n]));
  for (const edge of incoming) {
    const key = JSON.stringify([edge.to, edge.input]);
    let input = inputs.get(key);
    if (!input) {
      const target = nodeById.get(edge.to)!;
      const port = descriptorFor(doc, target, types)?.inputs.find((p) => p.id === edge.input);
      if (!port) throw new Error(`Unknown input: ${edge.to}.${edge.input}`);
      const portId = `in-${inputs.size + 1}-${edge.input}`.slice(0, 128);
      input = { id: freshId(), port: portId };
      inputs.set(key, input);
      if (port.kind === 'signal') sliders[portId] = sliderRange(target, port);
      operations.push({ op: 'node.create', id: input.id, type: 'group.input', parent: id,
        name: `${target.name || target.type} · ${edge.input}`, data: { port: portId, kind: port.kind },
        parameters: port.kind === 'signal' ? { default: target.parameters[edge.input] ?? port.default ?? [0] } : {},
        metadata: { [EDITOR_METADATA_KEY]: { position: [left - 380, top + (inputs.size - 1) * 110] } },
      });
      operations.push({ op: 'connect', from: input.id, output: 'out', to: edge.to, input: edge.input });
    }
    operations.push({ op: 'connect', id: edge.id, from: edge.from, output: edge.output, to: id, input: input.port });
  }
  for (const edge of outgoing) {
    const key = JSON.stringify([edge.from, edge.output]);
    let output = outputs.get(key);
    if (!output) {
      const source = nodeById.get(edge.from)!;
      const port = descriptorFor(doc, source, types)?.outputs.find((p) => p.id === edge.output);
      if (!port) throw new Error(`Unknown output: ${edge.from}.${edge.output}`);
      output = { id: freshId(), port: `out-${outputs.size + 1}-${edge.output}`.slice(0, 128) };
      outputs.set(key, output);
      operations.push({ op: 'node.create', id: output.id, type: 'group.output', parent: id,
        name: `${source.name || source.type} · ${edge.output}`, data: { port: output.port, kind: port.kind },
        metadata: { [EDITOR_METADATA_KEY]: { position: [right + 80, top + (outputs.size - 1) * 110] } },
      });
      operations.push({ op: 'connect', from: edge.from, output: edge.output, to: output.id, input: 'in' });
    }
    operations.push({ op: 'connect', id: edge.id, from: id, output: output.port, to: edge.to, input: edge.input });
  }
  group.metadata = { [EDITOR_METADATA_KEY]: {
    position: [left - (inputs.size ? 412 : 32), top - Math.max(62, 44 + Math.max(inputs.size, outputs.size) * 22)], sliders,
  } };
  // Make room for the container and its new interface nodes. Move the whole
  // selection together only if it would cover an unselected sibling.
  const meta = group.metadata[EDITOR_METADATA_KEY] as { position: [number, number] };
  const groupLeft = meta.position[0], groupTop = meta.position[1];
  const groupRight = right + (outputs.size ? 412 : 32);
  const groupBottom = Math.max(...selectedRects.map((r) => r.y + r.height), top + (Math.max(inputs.size, outputs.size) - 1) * 110 + 58) + 32;
  const siblings = doc.nodes.filter((n) => n.parent === roots[0].parent && !inside.has(n.id)).map((n) => rects.get(n.id)!);
  let dy = 0;
  for (let i = 0; i <= siblings.length; i++) {
    const collisions = siblings.filter((r) => r.x < groupRight + 24 && r.x + r.width > groupLeft - 24 && r.y < groupBottom + dy + 24 && r.y + r.height > groupTop + dy - 24);
    if (!collisions.length) break;
    dy = Math.max(...collisions.map((r) => r.y + r.height)) + 40 - groupTop;
  }
  if (dy) {
    for (const op of operations) if (op.op === 'node.create' && op.metadata?.[EDITOR_METADATA_KEY]) {
      const m = op.metadata[EDITOR_METADATA_KEY] as { position: [number, number] };
      m.position[1] += dy;
    }
    for (const n of doc.nodes.filter((n) => inside.has(n.id))) {
      const r = rects.get(n.id)!;
      const previous = operations.findIndex((op) => op.op === 'node.metadata.set' && op.id === n.id);
      const op = positionOp(n, [r.x, r.y + dy]);
      if (previous >= 0) operations[previous] = op;
      else operations.push(op);
    }
  }
  return { operations, id };
}

export function copyGraph(doc: EngineDocument, ids: string[], types: Map<string, NodeTypeDescriptor>): GraphClipboard | null {
  const roots = selectionRoots(doc, ids);
  if (!roots.length) return null;
  const inside = selectionClosure(doc, ids);
  const rects = layoutDocument(doc, types);
  return structuredClone({
    roots: roots.map((n) => n.id),
    nodes: doc.nodes.filter((n) => inside.has(n.id)).map((n) => {
      const r = rects.get(n.id)!;
      return { ...n, metadata: { ...n.metadata, [EDITOR_METADATA_KEY]: { ...editorMetadata(n), position: [r.x, r.y] } } };
    }),
    connections: doc.connections.filter((e) => inside.has(e.from) && inside.has(e.to)),
  });
}

export function pasteOperations(doc: EngineDocument, clipboard: GraphClipboard, offset: [number, number], parent?: string) {
  const nodes = structuredClone(clipboard.nodes);
  const idMap = new Map(nodes.map((n) => [n.id, freshId()]));
  const operations: Operation[] = [];
  const roots = new Set(clipboard.roots);
  for (const n of nodes) {
    const newParent = idMap.get(n.parent) ?? parent ?? (doc.nodes.some((p) => p.id === n.parent && isGroupType(p.type)) ? n.parent : 'root');
    if ((n.type === 'group.input' || n.type === 'group.output') && !idMap.has(n.parent)) {
      if (newParent === 'root') throw new Error('Paste group ports inside a group.');
      const used = new Set([...doc.nodes, ...nodes.filter((p) => p !== n)].filter((p) => p.type === n.type).map((p) => p.data.port));
      const stem = String(n.data.port).slice(0, 110);
      let port = stem;
      for (let i = 2; used.has(port) || (n.type === 'group.input' && port === 'midi' && doc.nodes.find((p) => p.id === newParent)?.type === 'instrument'); i++) port = `${stem}-${i}`;
      n.data.port = port;
    }
    if (n.type === 'automation') {
      const target = n.data.target as { nodeId: string; portId: string } | undefined;
      if (!target || !idMap.has(target.nodeId)) throw new Error('Copy an automation lane together with its target node.');
      n.data.target = { ...target, nodeId: idMap.get(target.nodeId)! };
    }
    const meta = editorMetadata(n);
    const [x, y] = meta.position ?? [0, 0];
    operations.push({ op: 'node.create', id: idMap.get(n.id), type: n.type, parent: newParent,
      name: n.name, parameters: n.parameters, data: n.data,
      metadata: { ...n.metadata, [EDITOR_METADATA_KEY]: { ...meta, position: [x + offset[0], y + offset[1]] } },
    });
  }
  for (const e of clipboard.connections) operations.push({ op: 'connect', from: idMap.get(e.from)!, output: e.output, to: idMap.get(e.to)!, input: e.input });
  return { operations, ids: nodes.filter((n) => roots.has(n.id)).map((n) => idMap.get(n.id)!) };
}

export function deleteOperations(doc: EngineDocument, ids: string[], edgeIds: string[] = []): Operation[] {
  const removed = selectionClosure(doc, ids);
  // The engine also deletes automation targeting removed nodes.
  for (const n of doc.nodes) if (n.type === 'automation' && removed.has((n.data.target as { nodeId?: string })?.nodeId ?? '')) removed.add(n.id);
  const operations: Operation[] = doc.connections.filter((e) => edgeIds.includes(e.id) && !removed.has(e.from) && !removed.has(e.to)).map((e) => ({ op: 'disconnect', id: e.id }));
  // Removing a public group port also removes its external wires and parameter.
  const parents = new Map<string, EngineNode>();
  for (const n of doc.nodes.filter((n) => removed.has(n.id) && !removed.has(n.parent))) {
    if (n.type !== 'group.input' && n.type !== 'group.output') continue;
    for (const e of doc.connections) {
      if ((n.type === 'group.input' && e.to === n.parent && e.input === n.data.port) || (n.type === 'group.output' && e.from === n.parent && e.output === n.data.port)) {
        if (!operations.some((op) => op.op === 'disconnect' && op.id === e.id)) operations.push({ op: 'disconnect', id: e.id });
      }
    }
    if (n.type === 'group.input') {
      const original = parents.get(n.parent) ?? doc.nodes.find((p) => p.id === n.parent)!;
      const parameters = { ...original.parameters };
      delete parameters[String(n.data.port)];
      parents.set(n.parent, { ...original, parameters });
    }
  }
  // There is no parameter.delete operation. A port with a stored parent value
  // cannot be removed alone; the user can delete its whole group instead.
  for (const [id, next] of parents) if (Object.keys(next.parameters).length !== Object.keys(doc.nodes.find((n) => n.id === id)!.parameters).length) {
    throw new Error('This group input has a stored parameter. Delete its group or keep the input port.');
  }
  const rootNodes = selectionRoots(doc, ids);
  // Explicit automation deletes must precede targets that cascade-delete them.
  rootNodes.sort((a, b) => Number(b.type === 'automation') - Number(a.type === 'automation'));
  operations.push(...rootNodes.map((n): Operation => ({ op: 'node.delete', id: n.id })));
  return operations;
}
