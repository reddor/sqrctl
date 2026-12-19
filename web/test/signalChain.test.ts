import { describe, expect, it } from 'vitest';
import { canAudition, canMove, canReplace, chainOperations, instrumentDeletion, presetRole, signalChain } from '../src/editor/signalChain';
import { filterSounds, soundOptions } from '../src/ui/soundOptions';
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
register('master', [port('audio')], []);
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

function parallelFixture() {
  const doc = fixture();
  doc.nodes.push(node('second', 'instrument'), node('sound', 'group.output', 'second', { port: 'audio' }),
    node('drive', 'gain'), node('echo', 'delay'), node('channel', 'mixer.channel'));
  doc.connections[0].id = 'c-9';
  doc.connections.unshift({ ...edge('seq', 'second', 'out', 'midi'), id: 'c-10' });
  doc.connections.push(edge('second', 'drive', 'audio'), edge('drive', 'echo'), edge('echo', 'channel'));
  return doc;
}
const secondary = (doc: EngineDocument) => signalChain(doc, types, 'seq', { instrument: 'second' });
const removal = (doc: EngineDocument) => instrumentDeletion(doc, types, secondary(doc)).map(s => s.node.id);

describe('parallel instrument deletion', () => {
  it('protects the first path and deletes only the secondary instrument, its private effects and channel', () => {
    const doc = parallelFixture(), primary = chain(doc);
    expect(primary.instruments.map(n => n.id)).toEqual(['inst', 'second']);
    expect(instrumentDeletion(doc, types, primary)).toEqual([]);
    expect(() => chainOperations(doc, types, primary, { kind: 'deleteInstrument', count: 1 })).toThrow();
    expect(chainOperations(doc, types, secondary(doc), { kind: 'deleteInstrument', count: 4 })).toEqual(
      ['second', 'drive', 'echo', 'channel'].map(id => ({ op: 'node.delete', id })));
  });

  it('stops at a merge, fork, modulation input or the first group with sequencing nodes', () => {
    for (const other of [edge('c', 'echo'), edge('echo', 'm'), edge('lfo', 'echo', 'out', 'seconds')]) {
      const doc = parallelFixture();
      doc.connections.push(other);
      expect(removal(doc)).toEqual(['second', 'drive']);
    }
    const doc = parallelFixture();
    doc.nodes.find(n => n.id === 'drive')!.type = 'group';
    doc.nodes.push(node('in', 'group.input', 'drive', { port: 'in' }), node('out', 'group.output', 'drive', { port: 'out' }),
      node('embedded', 'automation', 'drive'));
    expect(removal(doc)).toEqual(['second']);
  });

  it('keeps a mixer channel with any other explicit wire or implicit mixer input', () => {
    for (const other of [edge('c', 'channel'), edge('lfo', 'channel', 'out', 'gain'), edge('channel', 'a')]) {
      const doc = parallelFixture();
      doc.connections.push(other);
      expect(removal(doc)).toEqual(['second', 'drive', 'echo']);
    }
    const doc = parallelFixture(), shown = secondary(doc);
    doc.nodes.find(n => n.id === 'm')!.data.target = 'channel';
    expect(removal(doc)).toEqual(['second', 'drive', 'echo']);
    expect(() => chainOperations(doc, types, shown, { kind: 'deleteInstrument', count: 4 })).toThrow(/changed/);
  });

  it('never removes a master output, upstream MIDI processor or an instrument driven by multiple lanes', () => {
    const doc = parallelFixture();
    doc.nodes.push(node('master', 'master'), node('transpose', 'midi.transpose'), node('other', 'sequencer'));
    doc.connections = doc.connections.filter(e => e.to !== 'second' && e.to !== 'channel');
    doc.connections.push(edge('seq', 'transpose'), edge('transpose', 'second', 'out', 'midi'), edge('echo', 'master', 'out', 'audio'));
    expect(removal(doc)).toEqual(['second', 'drive', 'echo']);
    doc.connections.push(edge('other', 'transpose'));
    expect(removal(doc)).toEqual([]);
    doc.connections.pop();
    doc.connections.push(edge('other', 'second', 'out', 'midi'));
    expect(removal(doc)).toEqual([]);
  });
});

describe('sequencer signal chain', () => {
  it('auditions effects only where the preset can preserve all input and output cables', () => {
    const doc = fixture();
    const [, gain, delay, , output] = chain(doc).steps;
    const entries = [{ preset: gainPreset, source: 'builtin' as const }];
    const options = (step: typeof gain) => soundOptions({ kind: 'audition', step }, 'root', doc, types, entries, true, true);
    expect(canAudition(doc, gain)).toBe(true);
    expect(options(gain).map(o => o.item)).toEqual([gainPreset]);
    // The delay has a modulation cable to its seconds input.
    expect(options(delay)).toEqual([]);
    expect(canAudition(doc, output)).toBe(false);
    doc.connections.push(edge('a', 'm'));
    expect(canAudition(doc, chain(doc).steps[1])).toBe(false);
  });

  it('auditions compatible groups and instruments in browser order, accounting for the replaced graph', () => {
    const doc = fixture(), step = chain(doc).steps[0];
    const library = ['Glass key', 'Glass bell', 'Small room'].map(name =>
      ({ preset: builtins.find(p => p.title === name)!, source: 'builtin' as const }));
    const registry = new Map(types);
    for (const { preset } of library) for (const [type, version] of Object.entries(preset.requirements.nodeTypes))
      registry.set(type, { type, version, inputs: [], outputs: [] });
    const options = () => soundOptions({ kind: 'audition', step }, 'root', doc, registry, library, true, true);
    expect(canAudition(doc, step)).toBe(true);
    expect(filterSounds(options(), { query: 'glass', category: 'Instruments' }).visible.map(o => o.name))
      .toEqual(['Glass bell', 'Glass key']);
    expect(options().some(o => o.name === 'Small room')).toBe(false);
    while (doc.nodes.length < 512 - library[0].preset.graph.nodes.length + 2)
      doc.nodes.push(node('extra-' + doc.nodes.length, 'constant'));
    expect(options().some(o => o.name === 'Glass key')).toBe(true);
    doc.nodes.push(node('extra', 'constant'));
    expect(options().some(o => o.name === 'Glass key')).toBe(false);
    doc.connections.push(edge('inst', 'extra', 'audio'));
    expect(canAudition(doc, chain(doc).steps[0])).toBe(false);
  });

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
