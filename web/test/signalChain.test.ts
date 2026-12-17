import { describe, expect, it } from 'vitest';
import { canMove, canReplace, chainOperations, presetRole, signalChain } from '../src/editor/signalChain';
import { builtins, gainPreset } from '../src/presets/builtins';
import type { EngineDocument, EngineEdge, EngineNode, NodeTypeDescriptor, PortDescriptor } from '../src/editor/types';

const port = (id: string, kind: 'midi' | 'signal' = 'signal'): PortDescriptor => ({ id, kind });
const node = (id: string, type: string, parent = 'root', data = {}): EngineNode =>
  ({ id, name: id, type, parent, data, incarnation: id, parameters: {}, metadata: {} });
const edge = (from: string, to: string, output = 'out', input = 'in'): EngineEdge =>
  ({ id: from + '-' + to, from, to, output, input });
const types = new Map<string, NodeTypeDescriptor>();
function register(type: string, inputs: PortDescriptor[], outputs: PortDescriptor[]) {
  types.set(type, { type, version: 1, inputs, outputs });
}
for (const type of Object.keys(gainPreset.requirements.nodeTypes)) register(type, [], []);
register('sequencer', [], [port('out', 'midi')]);
register('midi.transpose', [port('in', 'midi')], [port('out', 'midi')]);
register('gain', [port('in'), port('gain')], [port('out')]);
register('delay', [port('in'), port('seconds'), port('feedback')], [port('out')]);
register('mixer.channel', [port('in'), port('gain')], [port('out')]);
function fixture(): EngineDocument {
  return {
    format: 1, revision: '1', nextId: '4', data: {},
    nodes: [node('root', 'group', ''), node('seq', 'sequencer'), node('inst', 'instrument'),
      node('audio', 'group.output', 'inst', { port: 'audio' }), node('a', 'gain'), node('b', 'delay'),
      node('c', 'gain'), node('m', 'mixer.channel'), node('lfo', 'lfo')],
    connections: [edge('seq', 'inst', 'out', 'midi'), edge('inst', 'a', 'audio'), edge('a', 'b'),
      edge('b', 'c'), edge('c', 'm'), edge('lfo', 'b', 'out', 'seconds')],
  };
}
const chain = (doc: EngineDocument) => signalChain(doc, types, 'seq');

describe('sequencer signal chain', () => {
  it('distinguishes a MIDI-controlled group from an effect, even behind a transposer', () => {
    const doc = fixture();
    doc.nodes.push(node('octave', 'midi.transpose'), node('keys', 'group'),
      node('notes', 'group.input', 'keys', { kind: 'midi', port: 'midi' }),
      node('sound', 'group.output', 'keys', { port: 'audio' }));
    doc.connections.push(edge('seq', 'octave'), edge('octave', 'keys', 'out', 'midi'), edge('keys', 'm', 'audio'));
    const path = signalChain(doc, types, 'seq', { instrument: 'keys' });
    expect(path.instruments.map(n => n.id)).toEqual(['inst', 'keys']);
    expect(path.steps.map(s => s.node.id)).toEqual(['keys', 'm']);
    expect(path.steps[1].shared).toBe(true);
    expect(presetRole(builtins.find(p => p.title === 'Glass key')!)).toBe('instrument');
    expect(presetRole(gainPreset)).toBe('effect');
  });

  it('shows only free controls and reorders audio without touching modulation or recreating nodes', () => {
    const doc = fixture(), shown = chain(doc), before = structuredClone(doc);
    expect(shown.steps[2].linked).toEqual(['seconds']);
    expect(shown.steps[2].inputs.map(p => p.id)).toEqual(['feedback']);
    const ops = chainOperations(doc, types, shown, { kind: 'move', from: 2, to: 1 });
    expect(ops).toEqual([
      { op: 'disconnect', id: 'a-b' }, { op: 'disconnect', id: 'inst-a' }, { op: 'disconnect', id: 'b-c' },
      { ...edge('inst', 'b', 'audio'), id: 'a-b', op: 'connect' },
      { ...edge('b', 'a'), id: 'inst-a', op: 'connect' },
      { ...edge('a', 'c'), id: 'b-c', op: 'connect' },
    ]);
    expect(doc).toEqual(before);
  });

  it('keeps branch points fixed while allowing moves on the selected downstream path', () => {
    const doc = fixture();
    doc.nodes.push(node('room', 'mixer.channel'));
    doc.connections.push(edge('a', 'room'));
    const { steps } = chain(doc);
    expect(steps[1].branches.map(e => e.id)).toEqual(['a-b', 'a-room']);
    expect(canMove(steps, 1, 2)).toBe(false);
    expect(canMove(steps, 3, 2)).toBe(true);
    const secondary = signalChain(doc, types, 'seq', { branches: { a: 'a-room' } });
    expect(secondary.steps.map(s => s.node.id)).toEqual(['inst', 'a', 'room']);
    const ops = chainOperations(doc, types, secondary, { kind: 'insert', index: 1, item: 'delay' });
    expect(ops.filter(op => op.op === 'disconnect')).toEqual([{ op: 'disconnect', id: 'a-room' }]);
  });

  it('rejects stale paths, merges and replacements that would lose a control wire', () => {
    const doc = fixture(), shown = chain(doc);
    expect(canReplace(shown.steps[2], gainPreset)).toBe(false);
    expect(canReplace(shown.steps[1], gainPreset)).toBe(true);
    expect(() => chainOperations(doc, types, shown, { kind: 'replace', index: 2, preset: gainPreset })).toThrow(/disconnect/);
    expect(() => chainOperations(doc, types, shown, { kind: 'remove', index: 2 })).toThrow(/additional connections/);
    doc.connections.push(edge('lfo', 'c'));
    expect(() => chainOperations(doc, types, shown, { kind: 'move', from: 1, to: 3 })).toThrow(/changed/);
    expect(canMove(chain(doc).steps, 1, 3)).toBe(false);
  });

  it('changes only the selected instrument feed when routing to a different mixer channel', () => {
    const doc = fixture();
    doc.nodes.push(node('other', 'gain'), node('target', 'mixer.channel'));
    doc.connections.push(edge('other', 'm'));
    const ops = chainOperations(doc, types, chain(doc), { kind: 'route', channel: 'target' });
    expect(ops).toEqual([{ op: 'disconnect', id: 'c-m' }, { ...edge('c', 'target'), id: 'c-m', op: 'connect' }]);
  });
});
