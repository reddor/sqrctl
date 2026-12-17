import { describe, it, expect } from 'vitest';
import { builtins, gainPreset, starterSynthPreset } from '../src/presets/builtins';
import { readPreset, presetError, presetCategory } from '../src/presets/model';
import { editorMetadata, validRange, sliderPosition, sliderValue } from '../src/editor/parameters';
import { replacePresetOperations, starterInstrument } from '../src/editor/presets';
import { soundOptions } from '../src/ui/soundOptions';
import { EDITOR_METADATA_KEY, type EngineDocument, type EngineNode, type NodeTypeDescriptor } from '../src/editor/types';
const types = new Map(Object.keys({ ...gainPreset.requirements.nodeTypes, ...starterSynthPreset.requirements.nodeTypes }).map((type) => [type, { type, version: 1, inputs: [], outputs: [] } as NodeTypeDescriptor]));
const doc: EngineDocument = { format: 1, revision: '0', nextId: '2', data: {}, connections: [], nodes: [{ id: 'root', type: 'group', parent: '', incarnation: '0', name: 'Root', parameters: {}, data: {}, metadata: {} }, { id: 'synth', type: 'instrument', parent: 'root', incarnation: '1', name: 'Synth', parameters: {}, data: {}, metadata: {} }] };
describe('portable presets', () => {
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
  it('restricts replacements to the same root type and protects the root canvas', () => {
    expect(() => replacePresetOperations(doc, gainPreset, 'synth', types)).toThrow(/instrument.*instrument/);
    expect(() => replacePresetOperations(doc, gainPreset, 'root', types)).toThrow(/instrument.*instrument/);
    const replacement = replacePresetOperations(doc, starterSynthPreset, 'synth', types);
    expect(replacement.operations.some(op => op.op === 'node.create' && op.type === 'instrument')).toBe(true);
    expect(replacement.parent).toBe('root');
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
  it('creates the complete current starter preset with independent IDs and slider metadata', () => {
    const { operations, ids } = starterInstrument(doc);
    const nodes = operations.filter(op => op.op === 'node.create');
    const instrument = nodes.find(n => n.id === ids.instrument)!;
    expect(editorMetadata({ metadata: instrument.metadata! }).sliders).toEqual(editorMetadata(starterSynthPreset.graph.nodes[0]).sliders);
    expect(nodes.length).toBe(starterSynthPreset.graph.nodes.length + 3);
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
