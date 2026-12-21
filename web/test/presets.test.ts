import { describe, it, expect } from 'vitest';
import { builtins, gainPreset, starterSynthPreset } from '../src/presets/builtins';
import { readPreset, presetError, presetCategory } from '../src/presets/model';
import { editorMetadata, validRange, sliderPosition, sliderValue } from '../src/editor/parameters';
import { presetCreation, replacePresetOperations, starterInstrument } from '../src/editor/presets';
import { presetRole } from '../src/editor/signalChain';
import { replacementPorts } from '../src/editor/ports';
import { soundOptions } from '../src/ui/soundOptions';
import { EDITOR_METADATA_KEY, type EngineDocument, type EngineNode, type NodeTypeDescriptor } from '../src/editor/types';
const types = new Map(Object.keys({ ...gainPreset.requirements.nodeTypes, ...starterSynthPreset.requirements.nodeTypes }).map((type) => [type, { type, version: 1, inputs: [], outputs: [] } as NodeTypeDescriptor]));
const doc: EngineDocument = { format: 1, revision: '0', nextId: '2', data: {}, connections: [], nodes: [{ id: 'root', type: 'group', parent: '', incarnation: '0', name: 'Root', parameters: {}, data: {}, metadata: {} }, { id: 'synth', type: 'instrument', parent: 'root', incarnation: '1', name: 'Synth', parameters: {}, data: {}, metadata: {} }] };
describe('portable presets', () => {
  it('imports large presets as one edit and retains the package byte limit', () => {
    const p = structuredClone(gainPreset);
    const gain = p.graph.nodes.find(n => n.type === 'gain')!;
    for (let i = 0; i < 600; i++) p.graph.nodes.push({ ...gain, id: 'more-' + i });
    const insertion = presetCreation(doc, p, [0, 0], 'root', types);
    expect(insertion.operations.filter(op => op.op === 'node.create')).toHaveLength(p.graph.nodes.length);
    expect(insertion.operations.filter(op => op.op === 'connect')).toHaveLength(p.graph.connections.length);
    p.graph.nodes[0].metadata.padding = 'x'.repeat(900000);
    expect(() => readPreset(p)).toThrow(/900 KB/);
  });
  it('replaces the subtree at its position and retains only matching port IDs, kinds and directions', () => {
    const node = (id: string, type: string, parent = 'root', data = {}): EngineNode => ({ id, type, parent, data, name: id, incarnation: id, parameters: {}, metadata: {} });
    const target = node('old', 'group'); target.metadata = { [EDITOR_METADATA_KEY]: { position: [180, 230] } };
    const source = node('src', 'gain'), sink = node('sink', 'gain');
    const ports = [node('in', 'group.input', 'old', { port: 'in', kind: 'signal' }), node('out', 'group.output', 'old', { port: 'out', kind: 'signal' }),
      node('changed', 'group.input', 'old', { port: 'changed', kind: 'midi' }), node('gone', 'group.output', 'old', { port: 'gone', kind: 'signal' })];
    const original: EngineDocument = { ...doc, nodes: [...doc.nodes, target, source, sink, ...ports, node('nested', 'group', 'old'), node('child', 'gain', 'nested')], connections: [
      { id: 'keep-in', from: 'src', output: 'out', to: 'old', input: 'in' }, { id: 'keep-out', from: 'old', output: 'out', to: 'sink', input: 'in' },
      { id: 'drop-kind', from: 'synth', output: 'midi', to: 'old', input: 'changed' }, { id: 'drop-missing', from: 'old', output: 'gone', to: 'sink', input: 'gain' },
    ] };
    const preset = { ...structuredClone(gainPreset), graph: { root: 'p', nodes: [node('p', 'group', ''), node('i', 'group.input', 'p', { port: 'in' }), node('o', 'group.output', 'p', { port: 'out' }), node('c', 'group.input', 'p', { port: 'changed', kind: 'signal' })].map(({ incarnation: _, ...n }) => n), connections: [] } };
    const before = structuredClone(original);
    const options = (graph: EngineDocument) => soundOptions({ kind: 'replace', id: target.id }, 'root', graph, types,
      [{ preset, source: 'personal' }, { preset: starterSynthPreset, source: 'builtin' }], true, true);
    expect(options(original)).toEqual([]);
    expect(options({ ...original, connections: original.connections.slice(0, 2) }).map(o => o.item)).toEqual([preset]);
    // A wire can appear after the popup opens and before the queued edit runs.
    expect(() => replacePresetOperations(original, preset, target.id, types, true, 'compatible')).toThrow(/disconnect/);
    const { operations, rootId } = replacePresetOperations(original, preset, target.id, types);
    expect(operations[0]).toEqual({ op: 'node.delete', id: 'old' });
    expect(operations.filter(op => op.op === 'connect')).toEqual([
      { op: 'connect', id: 'keep-in', from: 'src', output: 'out', to: rootId, input: 'in' },
      { op: 'connect', id: 'keep-out', from: rootId, output: 'out', to: 'sink', input: 'in' },
    ]);
    const created = operations.filter(op => op.op === 'node.create');
    expect(created.find(op => op.id === rootId)?.metadata?.[EDITOR_METADATA_KEY]).toMatchObject({ position: [180, 230] });
    expect(created.every(op => !original.nodes.some(n => n.id === op.id))).toBe(true);
    expect(created.filter(op => op.id !== rootId).every(op => op.parent === rootId)).toBe(true);
    expect(original).toEqual(before);
  });
  it('keeps ordinary groups separate from instruments and protects the root canvas', () => {
    expect(() => replacePresetOperations(doc, gainPreset, 'synth', types)).toThrow(/instrument.*instrument/);
    expect(() => replacePresetOperations(doc, gainPreset, 'root', types)).toThrow(/instrument.*instrument/);
    const replacement = replacePresetOperations(doc, starterSynthPreset, 'synth', types);
    expect(replacement.operations.some(op => op.op === 'node.create' && op.type === 'instrument')).toBe(true);
    expect(replacement.parent).toBe('root');
  });
  it('offers grouped instruments and standalone instruments interchangeably while keeping connected ports', () => {
    const grouped = { ...builtins.find(p => p.title === 'Glass key')!, tags: [] };
    const wrapped = structuredClone(grouped);
    wrapped.id = 'wrapped';
    for (const n of wrapped.graph.nodes.filter(n => n.parent === wrapped.graph.root)) {
      if (n.data.port === 'midi') n.data.port = 'in-1-midi';
      if (n.data.port === 'audio') n.data.port = 'out-1-out';
    }
    const presets = [grouped, wrapped, starterSynthPreset, gainPreset];
    const registry = new Map(presets.flatMap(p => Object.keys(p.requirements.nodeTypes)
      .map(type => [type, { type, version: 1, inputs: [], outputs: [] } as NodeTypeDescriptor] as const)));
    const node = (id: string, type: string, parent: string): EngineNode => ({ ...doc.nodes[1], id, type, parent });
    for (const [source, replacement] of [[starterSynthPreset, grouped], [grouped, starterSynthPreset], [starterSynthPreset, wrapped], [wrapped, starterSynthPreset]]) {
      const target = source.graph.root;
      const original: EngineDocument = { ...doc, nodes: [doc.nodes[0], node('track', 'group', 'root'),
        node('lane', 'sequencer', 'track'), node('channel', 'mixer.channel', 'track'),
        ...source.graph.nodes.map(n => ({ ...n, incarnation: '1', parent: n.parent || 'track' }))],
        connections: [...source.graph.connections,
          { id: 'notes', from: 'lane', output: 'out', to: target, input: source === wrapped ? 'in-1-midi' : 'midi' },
          { id: 'sound', from: target, output: source === wrapped ? 'out-1-out' : 'audio', to: 'channel', input: 'in' }] };
      const options = soundOptions({ kind: 'replace', id: target }, 'track', original, registry,
        presets.map(preset => ({ preset, source: 'personal' })), true, true);
      expect(options.map(o => o.item)).toContain(replacement);
      expect(options.map(o => o.item)).not.toContain(gainPreset);
      const { operations, rootId, parent } = replacePresetOperations(original, replacement, target, registry, true, 'compatible');
      expect(parent).toBe('track');
      expect(operations).toContainEqual({ op: 'node.delete', id: target });
      expect(operations).toContainEqual({ op: 'connect', id: 'notes', from: 'lane', output: 'out', to: rootId, input: replacement === wrapped ? 'in-1-midi' : 'midi' });
      expect(operations).toContainEqual({ op: 'connect', id: 'sound', from: rootId, output: replacement === wrapped ? 'out-1-out' : 'audio', to: 'channel', input: 'in' });
    }
  });
  it('only aliases unambiguous main instrument ports and never redirects changed kinds', () => {
    const synth: NodeTypeDescriptor = { type: 'instrument', version: 1, inputs: [{ id: 'midi', kind: 'midi' }], outputs: [{ id: 'audio', kind: 'signal' }] };
    const group: NodeTypeDescriptor = { ...synth, type: 'group', outputs: [{ id: 'out', kind: 'signal' }] };
    expect(replacementPorts(synth, group).outputs.get('audio')).toBe('out');
    group.outputs.push({ id: 'out-2-audio', kind: 'signal' });
    expect(replacementPorts(synth, group).outputs.size).toBe(0);
    group.outputs[1] = { id: 'audio', kind: 'midi' };
    expect(replacementPorts(synth, group).outputs.size).toBe(0);
    expect(replacementPorts(group, synth).outputs.size).toBe(0);
  });
  it('gives every factory control an explicit usable range and scale', () => {
    expect(new Set(builtins.map(p => p.id)).size).toBe(builtins.length);
    for (const preset of builtins) {
      const root = preset.graph.nodes.find(n => n.id === preset.graph.root)!;
      for (const control of preset.graph.nodes.filter(n => n.parent === root.id && n.type === 'group.input' && n.parameters.default)) {
        const port = String(control.data.port), bounds = editorMetadata(root).sliders?.[port];
        expect(bounds, `${preset.title}: ${port}`).toBeDefined();
        expect(validRange(bounds!)).toBe(true);
        expect(['linear', 'logarithmic', 'power']).toContain(bounds!.scale);
        expect(editorMetadata(control).sliders?.default).toEqual(bounds);
        for (const value of control.parameters.default) {
          expect(value).toBeGreaterThanOrEqual(bounds!.min); expect(value).toBeLessThanOrEqual(bounds!.max);
        }
        expect(sliderValue(sliderPosition(bounds!.min, bounds!), bounds!)).toBe(bounds!.min);
        expect(sliderValue(sliderPosition(bounds!.max, bounds!), bounds!)).toBe(bounds!.max);
      }
      for (const n of preset.graph.nodes.filter(n => n.data.kind === 'midi')) expect(n.parameters).toEqual({});
    }
  });
  it('shows MIDI presets together and rejects voice-only placement of generators', () => {
    const midi = builtins.filter(p => p.tags.includes('midi'));
    expect(midi).toHaveLength(6);
    for (const p of midi) {
      expect(presetCategory(p)).toBe('MIDI');
      const registry = new Map(Object.keys(p.requirements.nodeTypes).map(type => [type, { type, version: 1 } as NodeTypeDescriptor]));
      expect(presetError(p, doc, 'root', registry)).toBeNull();
      if (p.graph.nodes.some(n => ['midi.note', 'midi.arpeggiator'].includes(n.type))) expect(presetError(p, doc, 'synth', registry)).toMatch(/MIDI generators/);
    }
  });
  it.each(['808', '909'])('routes individual notes to the %s kit through one playable MIDI input', model => {
    const kit = builtins.find(p => p.id === `sqrctl.drum-machine-${model}`)!;
    expect(presetCategory(kit)).toBe('Percussion');
    expect(presetRole(kit)).toBe('instrument');
    const { nodes, connections, root } = kit.graph;
    const inputs = nodes.filter(n => n.parent === root && n.type === 'group.input' && n.data.kind === 'midi');
    expect(inputs.map(n => n.data.port)).toEqual(['midi']);
    const destinations = new Map<number, string>();
    for (const filter of nodes.filter(n => n.type === 'midi.filter')) {
      const note = Number(filter.data.low);
      expect(filter.data).toEqual({ channel: -1, low: note, high: note });
      expect(destinations.has(note)).toBe(false);
      expect(connections.filter(e => e.to === filter.id).map(e => e.from)).toEqual([inputs[0].id]);
      const routes = connections.filter(e => e.from === filter.id);
      expect(routes).toHaveLength(1);
      const voice = nodes.find(n => n.id === routes[0].to)!;
      expect(voice.type).toBe('instrument');
      destinations.set(note, voice.name);
    }
    expect(Object.fromEntries(destinations)).toEqual({
      35: 'Short kick', 36: 'Kick', 37: 'Rimshot', 38: 'Snare', 39: 'Clap', 40: 'Electric snare',
      41: 'Toms', 42: 'Hi-hats', 43: 'Toms', 44: 'Hi-hats', 45: 'Toms', 46: 'Hi-hats',
      47: 'Toms', 48: 'Toms', 49: 'Crash', 50: 'Toms', 51: 'Ride', 56: 'Cowbell', 70: 'Maracas', 75: 'Claves',
    });
  });
  it('creates the complete current starter preset with independent IDs and slider metadata', () => {
    const { operations, ids } = starterInstrument(doc);
    const nodes = operations.filter(op => op.op === 'node.create');
    const instrument = nodes.find(n => n.id === ids.instrument)!;
    expect(editorMetadata({ metadata: instrument.metadata! }).sliders).toEqual(editorMetadata(starterSynthPreset.graph.nodes[0]).sliders);
    expect(nodes.length).toBe(starterSynthPreset.graph.nodes.length + 4);
    expect(nodes.filter(n => n.parent === 'root')).toMatchObject([{ id: ids.group, type: 'group', name: 'Instrument 1' }]);
    expect(nodes.filter(n => n.parent === ids.group).map(n => n.id)).toEqual([ids.keys, ids.sequence, ids.instrument, ids.channel]);
    expect(nodes.find(n => n.id === ids.sequence)?.data).toEqual({ patterns: [], slots: [], clips: [] });
    expect(nodes.find(n => n.id === ids.channel)?.data).toEqual({ target: 'mixer-sum' });
    for (const id of [ids.sequence, ids.channel]) expect(nodes.find(n => n.id === id)?.name).toBeFalsy();
    const next = starterInstrument({ ...doc, nodes: [...doc.nodes, { ...doc.nodes[0], id: ids.group, parent: 'root', name: 'Instrument 1' }] });
    expect(next.operations.find(op => op.op === 'node.create' && op.id === next.ids.group)).toMatchObject({ name: 'Instrument 2' });
    const nodeIds = new Set(nodes.map(n => n.id));
    for (const n of nodes) expect(n.parent === 'root' || nodeIds.has(n.parent!)).toBe(true);
    for (const e of operations.filter(op => op.op === 'connect')) { expect(nodeIds.has(e.from)).toBe(true); expect(nodeIds.has(e.to)).toBe(true); }
  });
  it('treats the complete suitcase as an instrument and keeps its effects outside the voices', () => {
    const p = builtins.find(p => p.id === 'sqrctl.amber-suitcase')!;
    expect(presetCategory(p)).toBe('Instruments');
    expect(p.requirements.context).toBe('outside-instrument');
    const voice = p.graph.nodes.find(n => n.type === 'instrument')!;
    const rack = p.graph.nodes.find(n => n.name === 'Suitcase studio')!;
    expect(voice.parent).toBe(p.graph.root);
    expect(rack.parent).toBe(p.graph.root);
    expect(p.graph.nodes.filter(n => ['delay', 'reverb', 'compressor'].includes(n.type)).every(n => n.parent === rack.id)).toBe(true);
    const registry = new Map(Object.keys(p.requirements.nodeTypes).map(type => [type, { type, version: 1 } as NodeTypeDescriptor]));
    expect(presetError(p, doc, 'root', registry)).toBeNull();
    expect(presetError(p, doc, 'synth', registry)).toMatch(/nested/);
  });
  it('accepts built-ins and returns independent copies', () => {
    for (const preset of builtins) expect(readPreset(preset)).toEqual(preset);
    const copy = readPreset(gainPreset); copy.graph.nodes[0].name = 'Edited'; expect(gainPreset.graph.nodes[0].name).toBe('Level control');
  });
  it('rejects runtime identities, external references and malformed packages', () => {
    const bad = structuredClone(gainPreset); (bad.graph.nodes[0] as unknown as { incarnation: string }).incarnation = '3';
    expect(() => readPreset(bad)).toThrow(/runtime/);
    const external = structuredClone(gainPreset); external.graph.nodes[1].parent = 'elsewhere';
    expect(() => readPreset(external)).toThrow(/external/);
    const cyclic = structuredClone(gainPreset); cyclic.graph.nodes[1].parent = cyclic.graph.nodes[1].id;
    expect(() => readPreset(cyclic)).toThrow(/cycle/);
    expect(() => readPreset({ ...gainPreset, version: 2 })).toThrow(/version/);
  });
  it('explains context and target version requirements', () => {
    expect(presetError(starterSynthPreset, doc, 'root', types)).toBeNull();
    expect(presetError(starterSynthPreset, doc, 'synth', types)).toMatch(/nested/);
    expect(presetError(gainPreset, doc, 'synth', types)).toBeNull();
    expect(presetError({ ...gainPreset, requirements: { ...gainPreset.requirements, context: 'instrument' } }, doc, 'root', types)).toMatch(/Requires an instrument/);
    expect(presetError(gainPreset, doc, 'root', new Map())).toMatch(/version/);
  });
});
