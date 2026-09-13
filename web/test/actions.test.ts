import { describe, it, expect } from 'vitest';
import { copyGraph, deleteOperations, groupOperations, groupingError, pasteOperations, selectionClosure } from '../src/editor/actions';
import { toGraph, positionOp } from '../src/editor/graph';
import { descriptorFor } from '../src/editor/ports';
import { sliderRange, validRange } from '../src/editor/parameters';
import { EDITOR_METADATA_KEY as KEY, type EngineDocument, type EngineNode, type NodeTypeDescriptor, type Operation } from '../src/editor/types';

const node = (id: string, type: string, parent = 'root', data = {}): EngineNode => ({ id, type, parent, data, parameters: {}, name: id, metadata: {}, incarnation: id });
const types = new Map<string, NodeTypeDescriptor>([
  ['gain', { type: 'gain', version: 1, inputs: [{ id: 'in', kind: 'signal', default: [0] }, { id: 'gain', kind: 'signal', default: [1] }], outputs: [{ id: 'out', kind: 'signal' }] }],
  ['midi.transpose', { type: 'midi.transpose', version: 1, inputs: [{ id: 'in', kind: 'midi' }], outputs: [{ id: 'out', kind: 'midi' }] }],
]);
const fixture = (): EngineDocument => ({ format: 1, revision: '1', nextId: '100', data: {}, transport: { tempo: 120 },
  nodes: [node('root', 'group', ''), node('a', 'gain'), node('b', 'gain'), node('c', 'gain'), node('d', 'gain'), node('e', 'gain')],
  connections: [
    { id: 'ab', from: 'a', output: 'out', to: 'b', input: 'in' },
    { id: 'db', from: 'd', output: 'out', to: 'b', input: 'in' },
    { id: 'bc', from: 'b', output: 'out', to: 'c', input: 'in' },
    { id: 'cd', from: 'c', output: 'out', to: 'd', input: 'gain' },
    { id: 'ce', from: 'c', output: 'out', to: 'e', input: 'in' },
  ],
});

// Apply only the operations used by these transforms, then check graph-level
// invariants independently. The browser suite also submits to the real engine.
function apply(doc: EngineDocument, operations: Operation[]): EngineDocument {
  const next = structuredClone(doc);
  for (const op of operations) {
    if (op.op === 'node.create') next.nodes.push({ ...node(op.id!, op.type, op.parent), ...op, id: op.id!, metadata: op.metadata ?? {}, parameters: op.parameters ?? {}, data: op.data ?? {} });
    if (op.op === 'node.move') next.nodes.find((n) => n.id === op.id)!.parent = op.parent;
    if (op.op === 'node.metadata.set') next.nodes.find((n) => n.id === op.id)!.metadata[op.key] = op.value;
    if (op.op === 'disconnect') next.connections = next.connections.filter((e) => e.id !== op.id);
    if (op.op === 'connect') next.connections.push({ ...op, id: op.id ?? `edge-${next.connections.length}` });
  }
  return next;
}

function expectValidWires(doc: EngineDocument) {
  for (const e of doc.connections) {
    const source = doc.nodes.find((n) => n.id === e.from)!;
    const target = doc.nodes.find((n) => n.id === e.to)!;
    expect(source.parent).toBe(target.parent);
    const out = descriptorFor(doc, source, types)!.outputs.find((p) => p.id === e.output)!;
    const input = descriptorFor(doc, target, types)!.inputs.find((p) => p.id === e.input)!;
    expect(out).toBeDefined(); expect(input).toBeDefined();
    expect(out.kind).toBe(input.kind);
  }
  expect(new Set(doc.connections.map((e) => JSON.stringify([e.from, e.output, e.to, e.input]))).size).toBe(doc.connections.length);
}

describe('group selection', () => {
  it('preserves internal wires and routes fan-in/fan-out through one port per boundary endpoint', () => {
    const doc = fixture();
    doc.nodes.find((n) => n.id === 'b')!.parameters.in = [0.2, 0.3];
    const { operations } = groupOperations(doc, ['b', 'c'], types, 'grouped');
    const next = apply(doc, operations);
    expectValidWires(next);
    expect(next.connections.find((e) => e.id === 'bc')).toEqual(doc.connections.find((e) => e.id === 'bc'));
    expect(next.nodes.filter((n) => n.type === 'group.input')).toHaveLength(1);
    expect(next.nodes.filter((n) => n.type === 'group.output')).toHaveLength(1);
    expect(next.nodes.find((n) => n.type === 'group.input')!.parameters.default).toEqual([0.2, 0.3]);
    expect(next.connections.filter((e) => e.to === 'grouped')).toHaveLength(2);
    expect(next.connections.filter((e) => e.from === 'grouped')).toHaveLength(2);
    const graph = toGraph(next, types);
    const group = graph.nodes.find((n) => n.id === 'grouped')!;
    for (const id of selectionClosure(next, ['grouped'])) {
      if (id === 'grouped') continue;
      const rect = graph.rects.get(id)!;
      expect(rect.x).toBeGreaterThan(group.position.x);
      expect(rect.y).toBeGreaterThan(group.position.y);
      expect(rect.x + rect.width).toBeLessThan(group.position.x + group.width!);
      expect(rect.y + rect.height).toBeLessThan(group.position.y + group.height!);
    }
  });

  it('supports MIDI interfaces and nested groups with descendants selected', () => {
    let doc = fixture();
    doc.nodes.forEach((n) => { if (n.id !== 'root') n.type = 'midi.transpose'; });
    doc.connections = doc.connections.filter((e) => e.id !== 'cd');
    doc = apply(doc, groupOperations(doc, ['b', 'c'], types, 'inner').operations);
    doc = apply(doc, groupOperations(doc, ['inner', 'b'], types, 'outer').operations);
    expectValidWires(doc);
    expect(doc.nodes.find((n) => n.id === 'b')!.parent).toBe('inner');
    expect(doc.nodes.find((n) => n.id === 'inner')!.parent).toBe('outer');
    expect(doc.nodes.filter((n) => n.type === 'group.input' || n.type === 'group.output').every((n) => n.data.kind === 'midi')).toBe(true);
  });

  it('explains invalid selections without changing the document', () => {
    const doc = fixture();
    doc.nodes.push(node('out', 'audio.output'), node('g', 'group'), node('child', 'gain', 'g'));
    expect(groupingError(doc, ['out'])).toMatch(/root/);
    expect(groupingError(doc, ['a', 'child'])).toMatch(/same parent/);
    expect(groupingError(doc, [])).toMatch(/Select/);
  });
});

describe('clipboard and deletion', () => {
  it('copies group descendants, remaps hierarchy, internal connections and automation targets, and retains metadata', () => {
    let doc = fixture();
    doc = apply(doc, groupOperations(doc, ['b', 'c'], types, 'g').operations);
    const target = doc.nodes.find((n) => n.id === 'b')!;
    target.metadata = { custom: { keep: true }, [KEY]: { position: [123, 456], sliders: { gain: { min: -5, max: 5, step: 0.1 } } } };
    doc.nodes.push(node('lane', 'automation', 'g', { target: { nodeId: 'b', portId: 'gain' } }));
    const copied = copyGraph(doc, ['g', 'b'], types)!;
    const pasted = pasteOperations(doc, copied, [40, 40]);
    const next = apply(doc, pasted.operations);
    expectValidWires(next);
    expect(pasted.ids).toHaveLength(1);
    const newGroup = pasted.ids[0];
    const newB = next.nodes.find((n) => n.parent === newGroup && n.name === 'b')!;
    expect(newB.metadata.custom).toEqual({ keep: true });
    expect(sliderRange(newB, types.get('gain')!.inputs[1])).toEqual({ min: -5, max: 5, step: 0.1 });
    expect((next.nodes.find((n) => n.parent === newGroup && n.type === 'automation')!.data.target as { nodeId: string }).nodeId).toBe(newB.id);
    expect(next.connections.filter((e) => e.from === newGroup || e.to === newGroup)).toHaveLength(0);
    expect(copyGraph(doc, [], types)).toBeNull();
  });

  it('keeps sibling pastes inside their original group and never mutates the clipboard', () => {
    let doc = fixture();
    doc = apply(doc, groupOperations(doc, ['b', 'c'], types, 'g').operations);
    const copied = copyGraph(doc, ['b', 'c'], types)!;
    const snapshot = structuredClone(copied);
    const next = apply(doc, pasteOperations(doc, copied, [80, 80]).operations);
    expectValidWires(next);
    expect(next.nodes.filter((n) => n.parent === 'g' && n.type === 'gain')).toHaveLength(4);
    expect(copied).toEqual(snapshot);
  });

  it('deletes selected groups only once and handles selected wires in the same batch', () => {
    let doc = fixture();
    doc = apply(doc, groupOperations(doc, ['b', 'c'], types, 'g').operations);
    expect(deleteOperations(doc, ['g', 'b', 'c'], ['bc'])).toEqual([{ op: 'node.delete', id: 'g' }]);
    expect(deleteOperations(doc, [], ['bc'])).toEqual([{ op: 'disconnect', id: 'bc' }]);
  });
});

describe('slider metadata', () => {
  it('keeps bounds stable while values change and preserves slider settings when moving', () => {
    const n = node('n', 'gain');
    const port = types.get('gain')!.inputs[1];
    const initial = sliderRange(n, port);
    n.parameters.gain = [100];
    expect(sliderRange(n, port)).toEqual(initial);
    n.metadata[KEY] = { sliders: { gain: { min: -12, max: 12, step: 0.5 } }, color: 'red' };
    expect(positionOp(n, [10, 20]).value).toEqual({ position: [10, 20], sliders: { gain: { min: -12, max: 12, step: 0.5 } }, color: 'red' });
  });

  it('rejects invalid bounds and step values', () => {
    expect(validRange({ min: 1, max: 1, step: 'any' })).toBe(false);
    expect(validRange({ min: 0, max: Infinity, step: 1 })).toBe(false);
    expect(validRange({ min: 0, max: 10, step: 0 })).toBe(false);
    expect(validRange({ min: 0, max: 10, step: 11 })).toBe(false);
    expect(validRange({ min: -10, max: 10, step: 0.1 })).toBe(true);
  });
});
