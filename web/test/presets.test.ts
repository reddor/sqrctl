import { describe, it, expect } from 'vitest';
import { builtins, gainPreset, starterSynthPreset } from '../src/presets/builtins';
import { readPreset, presetError } from '../src/presets/model';
import type { EngineDocument, NodeTypeDescriptor } from '../src/editor/types';
const types = new Map(Object.keys({ ...gainPreset.requirements.nodeTypes, ...starterSynthPreset.requirements.nodeTypes }).map((type) => [type, { type, version: 1, inputs: [], outputs: [] } as NodeTypeDescriptor]));
const doc: EngineDocument = { format: 1, revision: '0', nextId: '2', transport: { tempo: 120 }, data: {}, connections: [], nodes: [{ id: 'root', type: 'group', parent: '', incarnation: '0', name: 'Root', parameters: {}, data: {}, metadata: {} }, { id: 'synth', type: 'instrument', parent: 'root', incarnation: '1', name: 'Synth', parameters: {}, data: {}, metadata: {} }] };
describe('portable presets', () => {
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
