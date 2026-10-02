import { describe, it, expect } from 'vitest';
import { builtins, gainPreset, starterSynthPreset } from '../src/presets/builtins';
import { readPreset, presetError, presetCategory } from '../src/presets/model';
import { editorMetadata, validRange, sliderPosition, sliderValue } from '../src/editor/parameters';
import { starterInstrument } from '../src/editor/presets';
import type { EngineDocument, NodeTypeDescriptor } from '../src/editor/types';
const types = new Map(Object.keys({ ...gainPreset.requirements.nodeTypes, ...starterSynthPreset.requirements.nodeTypes }).map((type) => [type, { type, version: 1, inputs: [], outputs: [] } as NodeTypeDescriptor]));
const doc: EngineDocument = { format: 1, revision: '0', nextId: '2', data: {}, connections: [], nodes: [{ id: 'root', type: 'group', parent: '', incarnation: '0', name: 'Root', parameters: {}, data: {}, metadata: {} }, { id: 'synth', type: 'instrument', parent: 'root', incarnation: '1', name: 'Synth', parameters: {}, data: {}, metadata: {} }] };
describe('portable presets', () => {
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
