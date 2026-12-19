import { freshId, pasteOperations, selectionClosure } from './actions';
import { EDITOR_METADATA_KEY, type EngineDocument, type Operation, type NodeTypeDescriptor } from './types';
import { starterSynthPreset } from '../presets/builtins';
import { layoutDocument } from './layout';
import { MIXER_SUM } from './mixer';
import { editorMetadata } from './parameters';
import { descriptorFor, groupDescriptor, replacementKind, replacementPorts } from './ports';
import { presetError, readPreset, type Preset } from '../presets/model';
import { nodeCreation, planConnectionInsertion } from './connections';
import { positionOp } from './graph';

export function presetDescriptor({ graph: { nodes, root } }: Preset) {
  return groupDescriptor(nodes.find(n => n.id === root)!, nodes);
}

function pastePreset(doc: EngineDocument, preset: Preset, position: [number, number], parent: string) {
  const nodes = preset.graph.nodes.map(n => ({ ...n, incarnation: '', ...(n.id === preset.graph.root ? {
    name: preset.title, metadata: { ...n.metadata, [EDITOR_METADATA_KEY]: { ...editorMetadata(n), position: [0, 0] }, 'org.sqrctl.preset': { id: preset.id, revision: preset.revision } },
  } : {}) }));
  const insertion = pasteOperations(doc, { nodes, connections: preset.graph.connections, roots: [preset.graph.root] }, position, parent);
  return { rootId: insertion.ids[0], operations: insertion.operations };
}

export function presetCreation(doc: EngineDocument, value: Preset, position: [number, number], parent: string, types: Map<string, NodeTypeDescriptor>, supported = true) {
  const preset = readPreset(value);
  const reason = presetError(preset, doc, parent, types, supported);
  if (reason) throw new Error(reason);
  return pastePreset(doc, preset, position, parent);
}

export function insertPresetOnConnectionOperations(doc: EngineDocument, value: Preset, position: [number, number], parent: string, edgeId: string, types: Map<string, NodeTypeDescriptor>, supported = true) {
  const insertion = presetCreation(doc, value, position, parent, types, supported);
  const rootId = insertion.rootId;
  return { rootId, ...planConnectionInsertion(doc, types, insertion.operations, rootId, edgeId) };
}

export function replacePresetOperations(doc: EngineDocument, value: Preset, nodeId: string, types: Map<string, NodeTypeDescriptor>, supported = true, mode: 'patch' | 'chain' | 'compatible' = 'patch') {
  const preset = readPreset(value), target = doc.nodes.find(n => n.id === nodeId);
  const oldPorts = target && descriptorFor(doc, target, types);
  const newPorts = presetDescriptor(preset);
  if (!target || target.id === 'root' || !oldPorts || (mode !== 'chain' && replacementKind(oldPorts) !== replacementKind(newPorts))) {
    throw new Error('Choose an instrument preset for an instrument or playable group, and a group preset for other groups.');
  }
  const removed = selectionClosure(doc, [nodeId]);
  const remaining = { ...doc, nodes: doc.nodes.filter(n => !removed.has(n.id)), connections: doc.connections.filter(e => !removed.has(e.from) && !removed.has(e.to)) };
  const reason = presetError(preset, remaining, target.parent, types, supported);
  if (reason) throw new Error(reason);
  const position = layoutDocument(doc, types).get(nodeId)!;
  const insertion = pastePreset(remaining, preset, [position.x, position.y], target.parent);
  const match = replacementPorts(oldPorts, newPorts);
  const rootId = insertion.rootId;
  const wires: Operation[] = [];
  for (const edge of doc.connections) {
    if (edge.from !== nodeId && edge.to !== nodeId) continue;
    const from = edge.from === nodeId ? rootId : edge.from, to = edge.to === nodeId ? rootId : edge.to;
    const output = edge.from === nodeId ? match.outputs.get(edge.output) : edge.output;
    const input = edge.to === nodeId ? match.inputs.get(edge.input) : edge.input;
    if (!input || !output || removed.has(from) || removed.has(to)) {
      if (mode !== 'patch') throw new Error('This preset would disconnect existing wires. Use Patch to change routing.');
      continue;
    }
    wires.push({ op: 'connect', id: edge.id, from, output, to, input });
  }
  if (remaining.connections.length + preset.graph.connections.length + wires.length > 2048) throw new Error('This patch has insufficient graph capacity.');
  const operations: Operation[] = [{ op: 'node.delete', id: nodeId }, ...insertion.operations, ...wires];
  return { operations, rootId, parent: target.parent };
}

// Turn an unwired root sampler into a playable instrument in one history entry.
// Move the existing node, preserving its identity, settings and sample reference.
export function samplerInstrument(doc: EngineDocument, types: Map<string, NodeTypeDescriptor>, id: string, pitched: boolean) {
  const sampler = doc.nodes.find(n => n.id === id && n.type === 'sample' && n.parent === 'root');
  if (!sampler || doc.connections.some(c => c.from === id || c.to === id))
    throw new Error('Choose an unwired sampler in Root.');
  const layout = layoutDocument(doc, types);
  const y = Math.max(0, ...doc.nodes.filter(n => n.parent === 'root' && n.id !== id).map(n => {
    const r = layout.get(n.id)!;
    return r.y + r.height;
  })) + 64;
  const ops: Operation[] = [];
  const add = (type: string, x: number, y: number, name: string, parent = 'root', data = {}) => {
    const id = freshId();
    ops.push({ op: 'node.create', id, type, name, parent, data, metadata: { [EDITOR_METADATA_KEY]: { position: [x, y] } } });
    return id;
  };
  const wire = (from: string, output: string, to: string, input: string) => ops.push({ op: 'connect', from, output, to, input });
  const name = sampler.name || (pitched ? 'Pitched sampler' : 'Fixed sampler');
  const keys = add('midi.input', 0, y, 'Keyboard');
  const instrument = add('instrument', 400, y, name, 'root', { voices: 8 });
  const channel = add('mixer.channel', 800, y, name, 'root', { target: 'mixer-sum' });
  const note = add('note', 0, 0, 'Note', instrument);
  const volume = add('gain', 800, 0, 'Velocity', instrument);
  const output = add('group.output', 1200, 0, 'Output', instrument, { port: 'audio' });
  ops.push({ op: 'node.move', id, parent: instrument }, positionOp(sampler, [400, 0]));
  wire(keys, 'out', instrument, 'midi');
  wire(note, 'gate', id, 'gate');
  if (pitched) wire(note, 'pitch', id, 'pitch');
  wire(id, 'out', volume, 'in');
  wire(note, 'velocity', volume, 'gain');
  wire(volume, 'out', output, 'in');
  wire(instrument, 'audio', channel, 'in');
  return { keys, ops };
}

export function starterInstrument(doc: EngineDocument, types = new Map<string, NodeTypeDescriptor>()) {
  const group = freshId(), keys = freshId(), sequence = freshId(), channel = freshId();
  const names = new Set(doc.nodes.map(node => node.name.trim()));
  let number = 1;
  while (names.has(`Instrument ${number}`)) number++;
  const ops: Operation[] = [];
  const layout = layoutDocument(doc, types);
  const existing = doc.nodes.filter(n => n.parent === 'root');
  // Freeze unsaved source positions before adding cards changes auto-layout.
  for (const node of existing) {
    const rect = layout.get(node.id);
    if (rect && node.id !== 'master' && !editorMetadata(node).position) ops.push(positionOp(node, [rect.x, rect.y]));
  }
  const y = Math.max(20, ...existing.map(node => { const rect = layout.get(node.id); return rect ? rect.y + rect.height : 0; })) + 80;
  const synth = pastePreset(doc, starterSynthPreset, [800, 0], group);
  const instrument = synth.rootId;
  // Keep successive starter strips in creation order, independent of random IDs.
  const mixerOrder = 1 + Math.max(-1, ...doc.nodes.filter(n => n.type === 'mixer.channel')
    .map(n => editorMetadata(n).mixerOrder).filter((order): order is number => Number.isSafeInteger(order)));
  ops.push(
    { op: 'node.create', id: group, type: 'group', parent: 'root', name: `Instrument ${number}`, metadata: { [EDITOR_METADATA_KEY]: { position: [80, y] } } },
    nodeCreation(doc, keys, 'midi.input', [0, 0], group),
    nodeCreation(doc, sequence, 'sequencer', [400, 0], group),
    ...synth.operations,
    { op: 'node.create', id: channel, type: 'mixer.channel', parent: group, data: { target: MIXER_SUM },
      metadata: { [EDITOR_METADATA_KEY]: { position: [1200, 0], mixerOrder } } },
    { op: 'connect', from: keys, output: 'out', to: sequence, input: 'in' },
    { op: 'connect', from: sequence, output: 'out', to: instrument, input: 'midi' },
    { op: 'connect', from: instrument, output: 'audio', to: channel, input: 'in' },
  );
  return { operations: ops, ids: { group, keys, sequence, instrument, channel } };
}
