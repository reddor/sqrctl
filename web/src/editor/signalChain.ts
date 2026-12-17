import { freshId, selectionClosure } from './actions';
import { connectionError, nodeCreation, planConnectionInsertion } from './connections';
import { defaultAddPosition } from './graph';
import { layoutDocument } from './layout';
import { descriptorFor, isGroupType } from './ports';
import { presetCreation, replacePresetOperations } from './presets';
import type { EngineDocument, EngineEdge, EngineNode, NodeTypeDescriptor, Operation, PortDescriptor } from './types';
import type { Preset } from '../presets/model';

type Types = Map<string, NodeTypeDescriptor>;
export interface ChainChoice { instrument?: string; branches?: Record<string, string> }
export interface ChainStep {
  node: EngineNode;
  role: 'instrument' | 'effect' | 'output';
  inputs: PortDescriptor[];
  linked: string[];
  wiredInputs: PortDescriptor[];
  wiredOutputs: PortDescriptor[];
  branches: EngineEdge[];
  next?: EngineEdge;
  shared: boolean;
}
export interface SignalChain {
  lane: string;
  instruments: EngineNode[];
  steps: ChainStep[];
}

const signal = (ports: PortDescriptor[], id: string) => ports.some(p => p.kind === 'signal' && p.id === id);
export const isInlineEffect = (d: NodeTypeDescriptor) => signal(d.inputs, 'in') && signal(d.outputs, 'out');
const instrumentOutput = (d: NodeTypeDescriptor) => d.outputs.find(p => p.kind === 'signal' && p.id === 'audio')
  ?? d.outputs.find(p => p.kind === 'signal' && p.id === 'out');

// Follow MIDI only until it reaches a playable node. Audio and modulation are both
// 'signal' in the engine, so only follow explicit main audio ports from there.
export function signalChain(doc: EngineDocument, types: Types, lane: string, choice: ChainChoice = {}): SignalChain {
  const nodes = new Map(doc.nodes.map(n => [n.id, n]));
  const incoming = new Map<string, EngineEdge[]>(), outgoing = new Map<string, EngineEdge[]>();
  for (const e of doc.connections) {
    if (!incoming.has(e.to)) incoming.set(e.to, []);
    if (!outgoing.has(e.from)) outgoing.set(e.from, []);
    incoming.get(e.to)!.push(e);
    outgoing.get(e.from)!.push(e);
  }
  const instruments: EngineNode[] = [], steps: ChainStep[] = [];
  const midi = new Set([lane]);
  for (const id of midi) {
    const node = nodes.get(id);
    if (!node) continue;
    const d = descriptorFor(doc, node, types);
    if (!d) continue;
    if ((isGroupType(node.type) || node.type === 'vst3') && instrumentOutput(d)) {
      instruments.push(node);
      continue;
    }
    for (const e of outgoing.get(id) ?? []) {
      if (d.outputs.some(p => p.id === e.output && p.kind === 'midi')) midi.add(e.to);
    }
  }
  const instrument = instruments.find(n => n.id === choice.instrument) ?? instruments[0];
  let id = instrument?.id;
  const visited = new Set<string>();
  while (id && !visited.has(id)) {
    const node = nodes.get(id);
    if (!node) break;
    visited.add(id);
    const d = descriptorFor(doc, node, types);
    if (!d) break;
    const ins = incoming.get(id) ?? [], outs = outgoing.get(id) ?? [];
    const role: ChainStep['role'] = !steps.length ? 'instrument' : node.type.startsWith('mixer.') || !isInlineEffect(d) ? 'output' : 'effect';
    const mainOut = role === 'instrument' ? instrumentOutput(d)?.id : 'out';
    const branches: EngineEdge[] = role === 'output' ? [] : outs.filter(e => e.output === mainOut &&
      (e.input === 'in' || (e.to === 'master' && e.input === 'audio')) && !visited.has(e.to));
    const next: EngineEdge | undefined = branches.find(e => e.id === choice.branches?.[id]) ?? branches[0];
    const connected = new Set(ins.map(e => e.input));
    const controls = d.inputs.filter(p => p.kind === 'signal' && p.id !== 'in' && !(node.type === 'master' && p.id === 'audio'));
    const mainInputs = role === 'instrument' ? d.inputs.filter(p => p.kind === 'midi').map(p => p.id) : ['in'];
    const shared = ins.filter(e => mainInputs.includes(e.input)).length > 1 || (role !== 'output' && outs.length > 1);
    steps.push({ node, role, branches, next, shared,
      wiredInputs: d.inputs.filter(p => connected.has(p.id)),
      wiredOutputs: d.outputs.filter(p => outs.some(e => e.output === p.id)),
      inputs: controls.filter(p => !connected.has(p.id)),
      linked: controls.filter(p => connected.has(p.id)).map(p => p.label ?? p.id) });
    if (!next) break;
    id = next.to;
  }
  return { lane, instruments, steps };
}

export function presetRole(preset: Preset) {
  const ports = preset.graph.nodes.filter(n => n.parent === preset.graph.root);
  const port = (type: string, id: string) => ports.some(n => n.type === type && n.data.kind !== 'midi' && n.data.port === id);
  if (preset.graph.nodes.some(n => n.id === preset.graph.root && n.type === 'instrument') ||
    ports.some(n => n.type === 'group.input' && n.data.kind === 'midi')) {
    if (port('group.output', 'audio') || port('group.output', 'out')) return 'instrument';
  }
  if (port('group.input', 'in') && port('group.output', 'out')) return 'effect';
}

export function canReplace(step: ChainStep, preset: Preset) {
  if (step.shared || step.role === 'output' || step.node.type === 'vst3' || presetRole(preset) !== step.role) return false;
  const { root, nodes } = preset.graph;
  const matches = (type: string, port: PortDescriptor) => nodes.some(n =>
    n.parent === root && n.type === type && n.data.port === port.id && (n.data.kind ?? 'signal') === port.kind);
  const instrument = nodes.some(n => n.id === root && n.type === 'instrument');
  return step.wiredInputs.every(p => (instrument && p.kind === 'midi' && p.id === 'midi') || matches('group.input', p))
    && step.wiredOutputs.every(p => matches('group.output', p));
}

export function canMove(steps: ChainStep[], from: number, to: number) {
  return from !== to && Math.min(from, to) > 0 && Math.max(from, to) < steps.length &&
    steps.slice(Math.min(from, to), Math.max(from, to) + 1).every(s => s.role === 'effect' && s.next && !s.shared);
}

export type ChainEdit =
  | { kind: 'move'; from: number; to: number }
  | { kind: 'remove'; index: number }
  | { kind: 'insert'; index: number; item: Preset | string }
  | { kind: 'replace'; index: number; preset: Preset }
  | { kind: 'parallel'; preset: Preset }
  | { kind: 'route'; channel: string };

// Use the original incoming wire ID of each destination. Only changing the source
// leaves sidechains, automation, node identities and Patch positions intact.
function reconnect(doc: EngineDocument, types: Types, before: EngineEdge, after: EngineEdge): Operation {
  const reason = connectionError(doc, types, before.from, before.output, after.to, after.input, after.id);
  if (reason) throw new Error(reason);
  return { op: 'connect', ...after, from: before.from, output: before.output };
}

export function chainOperations(doc: EngineDocument, types: Types, shown: SignalChain, edit: ChainEdit, supported = true): Operation[] {
  // Recheck the displayed route when the transaction reaches the head of the queue.
  const { steps } = signalChain(doc, types, shown.lane, { instrument: shown.steps[0]?.node.id,
    branches: Object.fromEntries(shown.steps.filter(s => s.next).map(s => [s.node.id, s.next!.id])) });
  if (!steps.length || steps.length !== shown.steps.length || steps.some(({ node, next, shared }, i) => {
    const old = shown.steps[i];
    return node.id !== old.node.id || node.incarnation !== old.node.incarnation || shared !== old.shared ||
      next?.id !== old.next?.id || next?.output !== old.next?.output || next?.input !== old.next?.input;
  })) throw new Error('The signal path changed. Please retry the edit.');

  const parent = steps[0].node.parent, end = steps.at(-1)!;
  if (edit.kind === 'move') {
    if (!canMove(steps, edit.from, edit.to)) throw new Error('Reorder effects within one unbranched path.');
    const order = steps.map((_, i) => i);
    order.splice(edit.to, 0, order.splice(edit.from, 1)[0]);
    const disconnect: Operation[] = [], connect: Operation[] = [];
    for (let i = 1; i < order.length; i++) {
      const input = steps[order[i] - 1].next!;
      const source = steps[order[i - 1]].next!;
      if (input.from === source.from) continue;
      disconnect.push({ op: 'disconnect', id: input.id });
      connect.push(reconnect(doc, types, source, input));
    }
    return [...disconnect, ...connect];
  }
  if (edit.kind === 'route') {
    const edge = steps.at(-2)?.next, channel = doc.nodes.find(n => n.id === edit.channel);
    if (!edge || end.node.type !== 'mixer.channel' || channel?.type !== 'mixer.channel') throw new Error('Choose a mixer channel.');
    return [{ op: 'disconnect', id: edge.id }, reconnect(doc, types, edge, { ...edge, to: channel.id })];
  }
  if (edit.kind === 'parallel') {
    if (presetRole(edit.preset) !== 'instrument' || end.node.type !== 'mixer.channel') throw new Error('A parallel instrument needs a mixer destination.');
    const midi = doc.connections.find(e => e.to === steps[0].node.id && e.input === 'midi');
    if (!midi || steps[0].shared) throw new Error('Choose the MIDI source in Patch.');
    const insertion = presetCreation(doc, edit.preset, defaultAddPosition(doc, parent, types), parent, types, supported);
    const output = edit.preset.graph.nodes.find(n => n.parent === edit.preset.graph.root && n.type === 'group.output' && n.data.port === 'audio') ? 'audio' : 'out';
    return [...insertion.operations, { op: 'connect', from: midi.from, output: midi.output, to: insertion.rootId, input: 'midi' },
      { op: 'connect', from: insertion.rootId, output, to: end.node.id, input: 'in' }];
  }
  const step = steps[edit.index];
  if (edit.kind === 'insert') {
    const edge = step.next;
    if (!edge) throw new Error('Choose a connection for insertion.');
    const layout = layoutDocument(doc, types);
    const a = layout.get(edge.from)!, b = layout.get(edge.to)!;
    const position: [number, number] = [(a.x + a.width + b.x) / 2, (a.y + b.y + a.height) / 2];
    let creation;
    if (typeof edit.item === 'string') {
      const type = types.get(edit.item);
      if (!type || !isInlineEffect(type) || type.type.startsWith('mixer.')) throw new Error('Choose an inline effect.');
      const rootId = freshId();
      creation = { rootId, operations: [nodeCreation(doc, rootId, edit.item, position, parent)] };
    } else {
      if (presetRole(edit.item) !== 'effect') throw new Error('Choose an effect preset with audio in and out.');
      creation = presetCreation(doc, edit.item, position, parent, types, supported);
    }
    return planConnectionInsertion(doc, types, creation.operations, creation.rootId, edge.id, { input: 'in', output: 'out' }).operations;
  }
  if (step.shared || step.role === 'output') throw new Error('Edit shared routing in Patch.');
  if (isGroupType(step.node.type)) {
    const inside = selectionClosure(doc, [step.node.id]);
    if (doc.nodes.some(n => inside.has(n.id) && (n.type.startsWith('mixer.') || n.type === 'sequencer' || n.type === 'automation'))) {
      throw new Error('This group contains mixer or sequencing nodes. Edit it in Patch.');
    }
  }
  if (edit.kind === 'replace') {
    if (!canReplace(step, edit.preset)) throw new Error('This preset is incompatible or would disconnect existing wires.');
    return replacePresetOperations(doc, edit.preset, step.node.id, types, supported, 'chain').operations;
  }
  const before = steps[edit.index - 1]?.next;
  if (!before || !step.next || step.linked.length || doc.connections.some(e => e.to === step.node.id && e.id !== before.id)) {
    throw new Error('Remove only an inline effect without additional connections.');
  }
  return [{ op: 'node.delete', id: step.node.id }, reconnect(doc, types, before, step.next)];
}
