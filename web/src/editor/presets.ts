import { freshId, pasteOperations, selectionClosure } from './actions';
import { EDITOR_METADATA_KEY, type EngineDocument, type Operation, type NodeTypeDescriptor } from './types';
import { starterSynthPreset } from '../presets/builtins';
import { initialBank } from './sequencing';
import { layoutDocument } from './layout';
import { editorMetadata } from './parameters';
import { descriptorFor, groupDescriptor, isGroupType } from './ports';
import { presetError, readPreset, type Preset } from '../presets/model';
import { planConnectionInsertion } from './connections';
import { positionOp } from './graph';

export function presetDescriptor({ graph: { nodes, root } }: Preset) {
  return groupDescriptor(nodes.find(n => n.id === root)!, nodes);
}

function presetNodes(preset: Preset) {
  return preset.graph.nodes.map(n => ({ ...n, incarnation: '', ...(n.id === preset.graph.root ? {
    name: preset.title, metadata: { ...n.metadata, [EDITOR_METADATA_KEY]: { ...editorMetadata(n), position: [0, 0] }, 'org.sqrctl.preset': { id: preset.id, revision: preset.revision } },
  } : {}) }));
}

export function presetCreation(doc: EngineDocument, value: Preset, position: [number, number], parent: string, types: Map<string, NodeTypeDescriptor>, supported = true) {
  const preset = readPreset(value);
  const reason = presetError(preset, doc, parent, types, supported);
  if (reason) throw new Error(reason);
  const nodes = presetNodes(preset);
  const insertion = pasteOperations(doc, { nodes, connections: preset.graph.connections, roots: [preset.graph.root] }, position, parent);
  return { rootId: insertion.ids[0], operations: insertion.operations };
}

export function insertPresetOnConnectionOperations(doc: EngineDocument, value: Preset, position: [number, number], parent: string, edgeId: string, types: Map<string, NodeTypeDescriptor>, supported = true) {
  const insertion = presetCreation(doc, value, position, parent, types, supported);
  const rootId = insertion.rootId;
  return { rootId, ...planConnectionInsertion(doc, types, insertion.operations, rootId, edgeId) };
}

export function replacePresetOperations(doc: EngineDocument, value: Preset, nodeId: string, types: Map<string, NodeTypeDescriptor>, supported = true, mode: 'patch' | 'chain' | 'compatible' = 'patch') {
  const preset = readPreset(value), target = doc.nodes.find(n => n.id === nodeId);
  const root = preset.graph.nodes.find(n => n.id === preset.graph.root)!;
  if (!target || target.id === 'root' || (mode !== 'chain' && (!isGroupType(target.type) || target.type !== root.type))) {
    throw new Error('Replace an instrument with an instrument preset, or a group with a group preset.');
  }
  const removed = selectionClosure(doc, [nodeId]);
  const remaining = { ...doc, nodes: doc.nodes.filter(n => !removed.has(n.id)), connections: doc.connections.filter(e => !removed.has(e.from) && !removed.has(e.to)) };
  const reason = presetError(preset, remaining, target.parent, types, supported);
  if (reason) throw new Error(reason);
  const position = layoutDocument(doc, types).get(nodeId)!;
  const nodes = presetNodes(preset);
  const insertion = pasteOperations(remaining, { nodes, connections: preset.graph.connections, roots: [root.id] }, [position.x, position.y], target.parent);
  const oldPorts = descriptorFor(doc, target, types)!;
  const newPorts = presetDescriptor(preset);
  const matches = (direction: 'inputs' | 'outputs', id: string) => oldPorts[direction].some(p => p.id === id && newPorts[direction].some(next => next.id === p.id && next.kind === p.kind));
  const rootId = insertion.ids[0];
  const wires = doc.connections.filter(e => (e.from === nodeId || e.to === nodeId)
    && (e.from === nodeId ? matches('outputs', e.output) : !removed.has(e.from))
    && (e.to === nodeId ? matches('inputs', e.input) : !removed.has(e.to)));
  if (mode !== 'patch' && wires.length !== doc.connections.filter(e => e.from === nodeId || e.to === nodeId).length) {
    throw new Error('This preset would disconnect existing wires. Use Patch to change routing.');
  }
  if (remaining.connections.length + preset.graph.connections.length + wires.length > 2048) throw new Error('This patch has insufficient graph capacity.');
  const operations: Operation[] = [{ op: 'node.delete', id: nodeId }, ...insertion.operations,
    ...wires.map(e => ({ ...e, op: 'connect' as const, from: e.from === nodeId ? rootId : e.from, to: e.to === nodeId ? rootId : e.to }))];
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
  const ids = Object.fromEntries(['instrument', 'keys', 'sequence', 'channel'].map((key) => [key, freshId()]));
  const ops: Operation[] = [];
  const add = (id: string, type: string, parent: string, x: number, y: number, name: string, data = {}, parameters = {}) => ops.push({ op: 'node.create', id, type, parent, name, data, parameters, metadata: { [EDITOR_METADATA_KEY]: { position: [x, y] } } });
  const wire = (from: string, output: string, to: string, input: string) => ops.push({ op: 'connect', from, output, to, input });
  const layout = layoutDocument(doc, types);
  const existing = doc.nodes.filter(n => n.parent === 'root');
  // Freeze unsaved source positions before adding cards changes auto-layout.
  // In particular Mixer Sum must not slide over the playable keyboard.
  for (const node of existing) {
    const rect = layout.get(node.id);
    if (rect && node.id !== 'master' && !editorMetadata(node).position) ops.push({ op: 'node.metadata.set', id: node.id, key: EDITOR_METADATA_KEY, value: { ...editorMetadata(node), position: [rect.x, rect.y] } });
  }
  const y = Math.max(20, ...existing.map(node => { const rect = layout.get(node.id); return rect ? rect.y + rect.height : 0; })) + 80;
  const presetIds = Object.fromEntries(starterSynthPreset.graph.nodes.map(node => [node.id, node.id === starterSynthPreset.graph.root ? ids.instrument : freshId()]));
  for (const node of starterSynthPreset.graph.nodes) {
    ops.push({ op: 'node.create', ...structuredClone(node), id: presetIds[node.id], parent: node.id === starterSynthPreset.graph.root ? 'root' : presetIds[node.parent],
      ...(node.id === starterSynthPreset.graph.root ? { metadata: { ...structuredClone(node.metadata), [EDITOR_METADATA_KEY]: { ...editorMetadata(node), position: [500, y] } } } : {}) });
  }
  add(ids.keys, 'midi.input', 'root', 80, y, 'Keyboard');
  const bank = initialBank('sequencer');
  bank.clips = [{ id: freshId(), pattern: bank.patterns[0].id, beat: 0, length: 16, loop: true }];
  add(ids.sequence, 'sequencer', 'root', 80, y + 320, 'Melody', bank);
  wire(ids.keys, 'out', ids.sequence, 'in'); wire(ids.sequence, 'out', ids.instrument, 'midi');
  for (const edge of starterSynthPreset.graph.connections) wire(presetIds[edge.from], edge.output, presetIds[edge.to], edge.input);
  add(ids.channel, 'mixer.channel', 'root', 920, y, starterSynthPreset.title);
  wire(ids.instrument, 'audio', ids.channel, 'in');
  return { operations: ops, ids };
}
