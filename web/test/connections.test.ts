import { describe, expect, it } from 'vitest';
import { insertOnConnectionOperations } from '../src/editor/connections';
import { insertPresetOnConnectionOperations } from '../src/editor/presets';
import { gainPreset } from '../src/presets/builtins';
import { EDITOR_METADATA_KEY, type EngineDocument, type EngineNode, type NodeTypeDescriptor, type Operation, type PortDescriptor } from '../src/editor/types';

const port = (id: string, kind: 'signal' | 'midi' = 'signal'): PortDescriptor => ({ id, kind });
const node = (id: string, type: string, parent = 'root'): EngineNode => ({ id, type, parent, incarnation: id, name: id, parameters: {}, data: {}, metadata: {} });
const fixture = (kind: 'signal' | 'midi' = 'signal') => {
  const doc: EngineDocument = { format: 1, revision: '1', nextId: '4', data: {},
    nodes: [node('root', 'group', ''), node('source', 'source'), node('target', 'target')],
    connections: [{ id: 'wire', from: 'source', output: 'out', to: 'target', input: 'in' }],
  };
  const types = new Map<string, NodeTypeDescriptor>([
    ['source', { type: 'source', version: 1, inputs: [], outputs: [port('out', kind)] }],
    ['target', { type: 'target', version: 1, inputs: [port('in', kind)], outputs: [] }],
    ['inserted', { type: 'inserted', version: 1, inputs: [port('control', kind), port('in', kind)], outputs: [port('other', kind), port('out', kind)] }],
  ]);
  const creation: Operation[] = [{ op: 'node.create', id: 'new', type: 'inserted', parent: 'root', metadata: { [EDITOR_METADATA_KEY]: { position: [600, 300] } } }];
  const insert = () => insertOnConnectionOperations(doc, types, creation, 'new', 'wire');
  return { doc, types, creation, insert };
};

describe('inserting into a connection', () => {
  it('prefers matching input/output IDs over earlier compatible ports and centers the card', () => {
    const { doc, creation, insert } = fixture(), before = structuredClone({ doc, creation });
    const operations = insert();
    expect(operations.slice(1)).toEqual([
      { op: 'disconnect', id: 'wire' },
      { op: 'connect', from: 'source', output: 'out', to: 'new', input: 'in' },
      { op: 'connect', id: 'wire', from: 'new', output: 'out', to: 'target', input: 'in' },
    ]);
    expect(operations[0]).toMatchObject({ metadata: { [EDITOR_METADATA_KEY]: { position: [440, 247] } } });
    expect({ doc, creation }).toEqual(before);
  });

  it('also matches IDs at the opposite endpoint when same-direction IDs are absent', () => {
    const { types, insert } = fixture();
    types.get('inserted')!.inputs = [port('control'), port('out')];
    types.get('inserted')!.outputs = [port('other'), port('in')];
    expect(insert().slice(-2)).toMatchObject([{ input: 'out' }, { output: 'in' }]);
  });

  it.each(['signal', 'midi'] as const)('falls back to the first suitable %s ports, skipping wrong-kind ID matches', kind => {
    const { types, insert } = fixture(kind), other = kind === 'signal' ? 'midi' : 'signal';
    types.get('inserted')!.inputs = [port('in', other), port('first-input', kind), port('second-input', kind)];
    types.get('inserted')!.outputs = [port('out', other), port('first-output', kind), port('second-output', kind)];
    expect(insert().slice(-2)).toMatchObject([{ input: 'first-input' }, { output: 'first-output' }]);
  });

  it.each(['inputs', 'outputs'] as const)('requires suitable %s before changing anything', direction => {
    const { doc, types, insert } = fixture(), before = structuredClone(doc);
    types.get('inserted')![direction] = [port('wrong-kind', 'midi')];
    expect(insert).toThrow(/compatible input and output/);
    expect(doc).toEqual(before);
    types.get('inserted')![direction] = [];
    expect(insert).toThrow(/compatible input and output/);
  });

  it('rejects stale connections and cross-group insertions', () => {
    const { doc, creation, insert } = fixture();
    creation[0] = { ...creation[0] as Extract<Operation, { op: 'node.create' }>, parent: 'another-group' };
    expect(insert).toThrow(/group boundaries/);
    doc.connections = [];
    expect(insert).toThrow(/connection no longer exists/);
  });

  it('allows insertion inside the current nested group', () => {
    const { doc, creation, insert } = fixture();
    doc.nodes.push(node('nested', 'group'));
    doc.nodes.filter(n => n.id === 'source' || n.id === 'target').forEach(n => { n.parent = 'nested'; });
    (creation[0] as Extract<Operation, { op: 'node.create' }>).parent = 'nested';
    expect(insert().filter(op => op.op === 'connect')).toHaveLength(2);
  });

  it('allows insertion across the former 2048-wire boundary', () => {
    const { doc, insert } = fixture();
    doc.connections.push(...Array.from({ length: 2047 }, (_, i) => ({ ...doc.connections[0], id: `extra-${i}` })));
    expect(insert().filter(op => op.op === 'connect')).toHaveLength(2);
  });

  it('inserts a full preset with remapped internal wires, public ports and metadata', () => {
    const { doc, types } = fixture();
    for (const [type, version] of Object.entries(gainPreset.requirements.nodeTypes)) types.set(type, { type, version, inputs: [], outputs: [] });
    const before = structuredClone({ doc, preset: gainPreset });
    const { operations, rootId } = insertPresetOnConnectionOperations(doc, gainPreset, [600, 300], 'root', 'wire', types);
    const created = operations.filter(op => op.op === 'node.create');
    const root = created.find(op => op.id === rootId)!;
    expect(root).toMatchObject({ name: gainPreset.title, parent: 'root', metadata: { 'org.sqrctl.preset': { id: gainPreset.id, revision: gainPreset.revision } } });
    expect(created).toHaveLength(gainPreset.graph.nodes.length);
    expect(created.every(op => !gainPreset.graph.nodes.some(n => n.id === op.id))).toBe(true);
    expect(operations.filter(op => op.op === 'connect')).toHaveLength(gainPreset.graph.connections.length + 2);
    expect(operations.slice(-3)).toEqual([
      { op: 'disconnect', id: 'wire' },
      { op: 'connect', from: 'source', output: 'out', to: rootId, input: 'in' },
      { op: 'connect', id: 'wire', from: rootId, output: 'out', to: 'target', input: 'in' },
    ]);
    expect({ doc, preset: gainPreset }).toEqual(before);
  });
});
