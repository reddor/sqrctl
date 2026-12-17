import { descriptorFor } from './ports';
import { cardHeight, freePosition, layoutDocument, NODE_WIDTH } from './layout';
import { initialNodeData } from './factories';
import { editorMetadata } from './parameters';
import { EDITOR_METADATA_KEY, type EngineDocument, type EngineNode, type NodeTypeDescriptor, type Operation, type PortDescriptor } from './types';

export function connectionError(doc: EngineDocument, types: Map<string, NodeTypeDescriptor>, from: string, output: string, to: string, input: string, ignoreId?: string): string | null {
  const source = doc.nodes.find((n) => n.id === from), target = doc.nodes.find((n) => n.id === to);
  if (!source || !target) return 'One of the nodes no longer exists.';
  if (source.parent !== target.parent) return 'Connect through group inputs and outputs to cross group boundaries.';
  const out = descriptorFor(doc, source, types)?.outputs.find((p) => p.id === output);
  const into = descriptorFor(doc, target, types)?.inputs.find((p) => p.id === input);
  if (!out || !into) return 'One of the ports no longer exists.';
  if (out.kind !== into.kind) return 'Signal ports connect to signal ports; MIDI ports connect to MIDI ports.';
  if (doc.connections.some((e) => e.id !== ignoreId && e.from === from && e.output === output && e.to === to && e.input === input)) return 'These ports are already connected.';
  return null;
}

export function nodeCreation(doc: EngineDocument, id: string, type: string, position: [number, number], parent: string, portKind: 'signal' | 'midi' = 'signal'): Operation {
  const data = initialNodeData(type, doc, parent, portKind);
  return { op: 'node.create', id, type, parent, ...(data ? { data } : {}), metadata: { [EDITOR_METADATA_KEY]: { position } } };
}

// The preview and transaction use the same ports, connected height and free
// space. Recheck against the latest document when the queued edit executes.
export function planConnectionInsertion(doc: EngineDocument, types: Map<string, NodeTypeDescriptor>, creation: Operation[], nodeId: string, edgeId: string, preferred?: { input: string; output: string }) {
  const edge = doc.connections.find(e => e.id === edgeId);
  if (!edge) throw new Error('The connection no longer exists.');
  const created: EngineNode[] = creation.flatMap(op => op.op === 'node.create' && op.id ? [{
    id: op.id, type: op.type, parent: op.parent ?? 'root', incarnation: '', name: op.name ?? '',
    data: op.data ?? {}, parameters: op.parameters ?? {}, metadata: op.metadata ?? {},
  }] : []);
  const projected = { ...doc, nodes: [...doc.nodes, ...created] };
  const node = created.find(n => n.id === nodeId);
  const source = doc.nodes.find(n => n.id === edge.from), target = doc.nodes.find(n => n.id === edge.to);
  if (!node || !source || !target) throw new Error('One of the nodes no longer exists.');
  const kind = descriptorFor(doc, source, types)?.outputs.find(p => p.id === edge.output)?.kind;
  const ports = descriptorFor(projected, node, types);
  // Prefer the port being replaced in the same direction, then the ID at the
  // opposite endpoint, before falling back to descriptor order.
  const pick = (ports: PortDescriptor[], preferred: string[]) => {
    const suitable = ports.filter(p => p.kind === kind);
    return preferred.map(id => suitable.find(p => p.id === id)).find(Boolean) ?? suitable[0];
  };
  const input = pick(ports?.inputs ?? [], preferred ? [preferred.input] : [edge.input, edge.output]);
  const output = pick(ports?.outputs ?? [], preferred ? [preferred.output] : [edge.output, edge.input]);
  if (preferred && (input?.id !== preferred.input || output?.id !== preferred.output)) {
    throw new Error('This effect does not expose the requested audio ports.');
  }
  if (!input || !output) throw new Error('Insertion requires a compatible input and output. The connection was left unchanged.');
  const reason = connectionError(projected, types, edge.from, edge.output, nodeId, input.id)
    ?? connectionError(projected, types, nodeId, output.id, edge.to, edge.input, edgeId);
  if (reason) throw new Error(reason);
  if (projected.nodes.length > 512 || doc.connections.length + creation.filter(op => op.op === 'connect').length + 1 > 2048) throw new Error('This patch has insufficient graph capacity.');
  const incoming = { from: edge.from, output: edge.output, to: nodeId, input: input.id };
  const outgoing = { from: nodeId, output: output.id, to: edge.to, input: edge.input };
  const position = editorMetadata(node).position;
  if (!position) throw new Error('Insertion requires a position on the canvas.');
  const [x, y] = position;
  const height = cardHeight(projected, node, types, new Set([input.id]));
  const existing = layoutDocument(doc, types);
  const occupied = doc.nodes.filter(n => n.parent === node.parent).map(n => existing.get(n.id)!);
  const rect = freePosition({ x: x - NODE_WIDTH / 2, y: y - height / 2, width: NODE_WIDTH, height }, occupied);
  const operations: Operation[] = [...creation.map(op => op.op === 'node.create' && op.id === nodeId ? {
    ...op, metadata: { ...op.metadata, [EDITOR_METADATA_KEY]: { ...editorMetadata(node), position: [rect.x, rect.y] } },
  } : op), { op: 'disconnect', id: edgeId }, { op: 'connect', ...incoming }, { op: 'connect', id: edgeId, ...outgoing }];
  return { operations, rect };
}

export function insertOnConnectionOperations(doc: EngineDocument, types: Map<string, NodeTypeDescriptor>, creation: Operation[], nodeId: string, edgeId: string): Operation[] {
  return planConnectionInsertion(doc, types, creation, nodeId, edgeId).operations;
}
