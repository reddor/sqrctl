import { freshId, selectionRoots, groupingError } from './actions';
import { documentOperations } from './history';
import { descendantIds } from './graph';
import { editorMetadata, sliderRange } from './parameters';
import { descriptorFor, isGroupType } from './ports';
import { EDITOR_METADATA_KEY, type EngineDocument, type EngineNode, type NodeTypeDescriptor, type Operation } from './types';

export function editPortOperations(doc: EngineDocument, id: string, port: string, kind: 'signal' | 'midi', defaultValues?: number[]): Operation[] {
  const next = structuredClone(doc), node = next.nodes.find((n) => n.id === id)!;
  if (!['group.input', 'group.output'].includes(node.type)) throw new Error('Select a group port.');
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(port)) throw new Error('Port IDs use 1–128 letters, digits, dots, colons, underscores or hyphens.');
  const parent = next.nodes.find((n) => n.id === node.parent)!;
  if (next.nodes.some((n) => n.id !== id && n.parent === node.parent && n.type === node.type && n.data.port === port) || (node.type === 'group.input' && parent.type === 'instrument' && port === 'midi')) throw new Error('This port ID is already in use.');
  const old = String(node.data.port);
  const input = node.type === 'group.input';
  const external = (e: EngineDocument['connections'][number]) => input ? e.to === parent.id && e.input === old : e.from === parent.id && e.output === old;
  if (kind !== (node.data.kind ?? 'signal') && next.connections.some((e) => e.from === id || e.to === id || external(e))) throw new Error('Disconnect this port before changing its signal/MIDI type.');
  node.data = { ...node.data, port, kind };
  if (!input && kind === 'midi') delete node.parameters.in;
  if (input) {
    if (old in parent.parameters) { const values = parent.parameters[old]; delete parent.parameters[old]; if (kind === 'signal') parent.parameters[port] = values; }
    if (kind === 'signal' && defaultValues) node.parameters.default = defaultValues;
    if (kind === 'midi') delete node.parameters.default;
    const meta = editorMetadata(parent);
    if (meta.sliders?.[old]) { const sliders = { ...meta.sliders }, bounds = sliders[old]; delete sliders[old]; if (kind === 'signal') sliders[port] = bounds; parent.metadata[EDITOR_METADATA_KEY] = { ...meta, sliders }; }
    for (const lane of next.nodes.filter((n) => n.type === 'automation' && n.data.target)) {
      const target = lane.data.target as { nodeId: string; portId: string };
      if (target.nodeId === parent.id && target.portId === old) {
        if (kind !== 'signal') throw new Error('Remove this port’s automation before changing it to MIDI.');
        lane.data.target = { ...target, portId: port };
      }
    }
  }
  for (const edge of next.connections.filter(external)) { if (input) edge.input = port; else edge.output = port; }
  return documentOperations(doc, next);
}

export function exposeOperations(doc: EngineDocument, id: string, portId: string, types: Map<string, NodeTypeDescriptor>): Operation[] {
  const node = doc.nodes.find((n) => n.id === id)!;
  if (node.parent === 'root') throw new Error('Open a group to expose one of its node parameters.');
  const port = descriptorFor(doc, node, types)?.inputs.find((p) => p.id === portId);
  if (!port || port.kind !== 'signal') throw new Error('Select a signal parameter.');
  if (doc.connections.some((e) => e.to === id && e.input === portId)) throw new Error('Disconnect the parameter before exposing it.');
  const parent = doc.nodes.find((n) => n.id === node.parent)!;
  const used = new Set(descriptorFor(doc, parent, types)?.inputs.map((p) => p.id));
  let name = portId;
  for (let i = 2; used.has(name); i++) name = `${portId.slice(0, 115)}-${i}`;
  const helperId = freshId();
  const meta = editorMetadata(parent);
  const [x, y] = editorMetadata(node).position ?? [400, 100];
  const ops: Operation[] = [
    { op: 'node.create', id: helperId, type: 'group.input', parent: parent.id, name: `${node.name || node.type} · ${portId}`, data: { port: name, kind: 'signal' }, parameters: { default: node.parameters[portId] ?? port.default ?? [0] }, metadata: { [EDITOR_METADATA_KEY]: { position: [x - 380, y] } } },
    { op: 'connect', from: helperId, output: 'out', to: id, input: portId },
    { op: 'node.metadata.set', id: parent.id, key: EDITOR_METADATA_KEY, value: { ...meta, sliders: { ...meta.sliders, [name]: sliderRange(node, port) } } },
  ];
  // Automation follows the exposed control instead of targeting a now-wired input.
  for (const lane of doc.nodes.filter((n) => n.type === 'automation' && n.data.target)) {
    const target = lane.data.target as { nodeId: string; portId: string };
    if (target.nodeId === id && target.portId === portId) ops.push({ op: 'node.data', id: lane.id, data: { ...lane.data, target: { nodeId: parent.id, portId: name } } });
  }
  return ops;
}

export function ungroupOperations(doc: EngineDocument, id: string, types: Map<string, NodeTypeDescriptor>): { operations: Operation[]; ids: string[] } {
  const group = doc.nodes.find((n) => n.id === id);
  if (!group || group.type !== 'group' || id === 'root') throw new Error('Only ordinary groups can be ungrouped; instruments define voice behavior.');
  const next = structuredClone(doc);
  const ports = doc.nodes.filter((n) => n.parent === id && ['group.input', 'group.output'].includes(n.type));
  const byId = new Map(ports.map((n) => [n.id, n]));
  const removed = new Set([id, ...byId.keys()]);
  next.nodes = next.nodes.filter((n) => !removed.has(n.id));
  const children = next.nodes.filter((n) => n.parent === id);
  const [gx, gy] = editorMetadata(group).position ?? [0, 0];
  const left = children.length ? Math.min(...children.map((n) => editorMetadata(n).position?.[0] ?? 0)) : 0;
  const top = children.length ? Math.min(...children.map((n) => editorMetadata(n).position?.[1] ?? 0)) : 0;
  for (const n of children) { n.parent = group.parent; const [x, y] = editorMetadata(n).position ?? [0, 0]; n.metadata[EDITOR_METADATA_KEY] = { ...editorMetadata(n), position: [gx + x - left, gy + y - top] }; }
  const constants = new Map<string, string>();
  const defaultSource = (port: EngineNode): { from: string; output: string }[] => {
    if (port.data.kind === 'midi') return [];
    let constant = constants.get(port.id);
    if (!constant) {
      constant = freshId(); constants.set(port.id, constant);
      const values = port.type === 'group.input' ? group.parameters[String(port.data.port)] ?? port.parameters.default ?? [0] : port.parameters.in ?? [0];
      next.nodes.push({ id: constant, type: 'constant', parent: group.parent, incarnation: '', name: `${group.name || 'Group'} · ${port.data.port}`, parameters: { value: values }, data: {}, metadata: { [EDITOR_METADATA_KEY]: { position: [gx - 360, gy + (constants.size - 1) * 110], sliders: editorMetadata(group).sliders?.[String(port.data.port)] ? { value: editorMetadata(group).sliders![String(port.data.port)] } : {} } } });
    }
    return [{ from: constant, output: 'out' }];
  };
  const expand = (from: string, output: string, seen = new Set<string>()): { from: string; output: string }[] => {
    if (from !== id && !byId.has(from)) return [{ from, output }];
    const key = JSON.stringify([from, output]);
    if (seen.has(key)) throw new Error('Cannot flatten a cyclic group interface.');
    const visited = new Set(seen).add(key);
    const port = from === id ? ports.find((p) => p.type === 'group.output' && p.data.port === output) : byId.get(from);
    if (!port) throw new Error('Unknown group interface.');
    const sources = port.type === 'group.input' ? doc.connections.filter((e) => e.to === id && e.input === port.data.port) : doc.connections.filter((e) => e.to === port.id);
    return sources.length ? sources.flatMap((e) => expand(e.from, e.output, visited)) : defaultSource(port);
  };
  next.connections = doc.connections.filter((e) => !removed.has(e.to)).flatMap((e) => expand(e.from, e.output).map((source, i) => ({ ...e, ...source, id: i === 0 ? e.id : freshId() })));
  // Two distinct interface paths can collapse to the same pair of ports.
  // Keep both contributions using an identity node; duplicate wires are illegal.
  const seenWires = new Set<string>();
  for (const edge of [...next.connections]) {
    const signature = JSON.stringify([edge.from, edge.output, edge.to, edge.input]);
    if (!seenWires.has(signature)) { seenWires.add(signature); continue; }
    const originalTarget = doc.nodes.find((n) => n.id === edge.to)!;
    const kind = descriptorFor(doc, originalTarget, types)?.inputs.find((p) => p.id === edge.input)?.kind;
    if (!kind) throw new Error('Unknown port type while preserving parallel routes.');
    const identity = freshId();
    next.nodes.push({ id: identity, parent: group.parent, incarnation: '', type: kind === 'midi' ? 'midi.transpose' : 'gain', name: 'Parallel route', data: {}, parameters: {}, metadata: { [EDITOR_METADATA_KEY]: { position: [gx, gy + next.nodes.length * 10] } } });
    next.connections.push({ id: freshId(), from: edge.from, output: edge.output, to: identity, input: 'in' });
    edge.from = identity; edge.output = 'out';
  }
  for (const lane of next.nodes.filter((n) => n.type === 'automation' && n.data.target)) {
    const target = lane.data.target as { nodeId: string; portId: string };
    if (target.nodeId === id) {
      const port = ports.find((p) => p.type === 'group.input' && p.data.port === target.portId)!;
      lane.data.target = { nodeId: defaultSource(port)[0].from, portId: 'value' };
    }
    if (byId.has(target.nodeId)) lane.data.target = { nodeId: defaultSource(byId.get(target.nodeId)!)[0].from, portId: 'value' };
  }
  return { operations: documentOperations(doc, next), ids: children.map((n) => n.id) };
}

// Moving existing nodes keeps identity and routes cross-level wires through
// explicit group interfaces along their nearest common ancestor.
export function moveError(doc: EngineDocument, ids: string[], destination: string) {
  const roots = selectionRoots(doc, ids);
  const error = groupingError(doc, ids);
  if (error) return error;
  const target = doc.nodes.find((n) => n.id === destination);
  if (!target || !isGroupType(target.type)) return 'Choose a group destination.';
  if (roots.some((n) => n.id === destination || descendantIds(doc, n.id).includes(destination))) return 'A group cannot contain itself.';
  const containsInstrument = roots.some((n) => n.type === 'instrument' || descendantIds(doc, n.id).some((id) => doc.nodes.find((n) => n.id === id)?.type === 'instrument'));
  let ancestor: EngineNode | undefined = target;
  while (ancestor) {
    if (containsInstrument && ancestor.type === 'instrument') return 'Nested instruments are not supported.';
    ancestor = doc.nodes.find((n) => n.id === ancestor!.parent);
  }
  return null;
}
export function moveOperations(doc: EngineDocument, ids: string[], destination: string, types: Map<string, NodeTypeDescriptor>): Operation[] {
  const error = moveError(doc, ids, destination);
  if (error) throw new Error(error);
  const next = structuredClone(doc);
  for (const [i, original] of selectionRoots(doc, ids).entries()) {
    const n = next.nodes.find((n) => n.id === original.id)!;
    n.parent = destination; n.metadata[EDITOR_METADATA_KEY] = { ...editorMetadata(n), position: [40 + i * 340, 40] };
  }
  const byId = new Map(next.nodes.map((n) => [n.id, n]));
  const ancestors = (id: string) => { const chain: string[] = []; while (id && !chain.includes(id)) { chain.push(id); id = byId.get(id)?.parent ?? ''; } return chain; };
  const helper = (parent: string, type: 'group.input' | 'group.output', kind: 'signal' | 'midi') => {
    const count = next.nodes.filter((n) => n.parent === parent && n.type === type).length;
    const id = freshId(), port = `route-${id}`.slice(0, 128);
    const n: EngineNode = { id, type, parent, incarnation: '', name: 'Routed connection', parameters: {}, data: { port, kind }, metadata: { [EDITOR_METADATA_KEY]: { position: [type === 'group.input' ? -340 : 760, 40 + count * 110] } } };
    next.nodes.push(n); return n;
  };
  next.connections = [];
  for (const edge of doc.connections) {
    let from = edge.from, output = edge.output;
    let sourceScope = byId.get(from)!.parent;
    const targetScope = byId.get(edge.to)!.parent;
    if (sourceScope === targetScope) { next.connections.push(edge); continue; }
    const kind = descriptorFor(doc, doc.nodes.find((n) => n.id === edge.from)!, types)?.outputs.find((p) => p.id === edge.output)?.kind;
    if (!kind) throw new Error('Unknown connection type.');
    const targetAncestors = ancestors(targetScope);
    const common = ancestors(sourceScope).find((scope) => targetAncestors.includes(scope));
    if (!common) throw new Error('Cannot route between these groups.');
    while (sourceScope !== common) {
      const port = helper(sourceScope, 'group.output', kind);
      next.connections.push({ id: freshId(), from, output, to: port.id, input: 'in' });
      from = sourceScope; output = String(port.data.port); sourceScope = byId.get(sourceScope)!.parent;
    }
    for (const scope of targetAncestors.slice(0, targetAncestors.indexOf(common)).reverse()) {
      const port = helper(scope, 'group.input', kind);
      next.connections.push({ id: freshId(), from, output, to: scope, input: String(port.data.port) });
      from = port.id; output = 'out';
    }
    next.connections.push({ ...edge, from, output });
  }
  return documentOperations(doc, next);
}
