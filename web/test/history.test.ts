import { describe, it, expect } from 'vitest';
import { contentKey, documentOperations, EditHistory } from '../src/editor/history';
import { initialNodeData } from '../src/editor/factories';
import type { EngineDocument, EngineNode, NodeTypeDescriptor } from '../src/editor/types';

const node = (id: string, type: string, parent = 'root'): EngineNode => ({ id, type, parent, incarnation: id, name: '', parameters: {}, data: {}, metadata: {} });
const fixture = (): EngineDocument => ({ format: 1, revision: '1', nextId: '10', nodes: [node('root', 'group', ''), node('osc', 'oscillator'), node('out', 'audio.output')], connections: [{ id: 'w', from: 'osc', output: 'out', to: 'out', input: 'in' }], transport: { tempo: 120 }, data: {} });
describe('history', () => {
  it('restores missing parameters and metadata without recreating surviving nodes', () => {
    const before = fixture(), after = structuredClone(before);
    after.nodes[1].parameters.frequency = [220]; after.nodes[1].metadata.bounds = { min: 0, max: 10 };
    expect(documentOperations(after, before)).toEqual([{ op: 'parameter.delete', nodeId: 'osc', portId: 'frequency' }, { op: 'node.metadata.delete', id: 'osc', key: 'bounds' }]);
  });
  it('moves retained children out before cascading group deletes', () => {
    const target = fixture(), current = structuredClone(target);
    current.nodes.push(node('group', 'group')); current.nodes[1].parent = 'group';
    const ops = documentOperations(current, target);
    expect(ops.findIndex((o) => o.op === 'node.move')).toBeLessThan(ops.findIndex((o) => o.op === 'node.delete'));
  });
  it('merges one gesture, separates later gestures and drops redo after an edit', () => {
    const h = new EditHistory(), before = fixture(), middle = structuredClone(before), after = structuredClone(before);
    middle.nodes[1].parameters.frequency = [220]; after.nodes[1].parameters.frequency = [330];
    h.record({ before, after: middle, gesture: 1, label: 'Tune' });
    h.record({ before: middle, after, gesture: 1, label: 'Tune' });
    expect(h.undo).toHaveLength(1); expect(h.undo[0].before).toEqual(before);
    h.redo.push(h.undo[0]); h.record({ before: after, after: middle, gesture: 2, label: 'Tune' });
    expect(h.undo).toHaveLength(2); expect(h.redo).toHaveLength(0);
  });
  it('ignores authority counters and key order while detecting real changes', () => {
    const a = fixture(), b = structuredClone(a); b.revision = '9'; b.nextId = '99'; b.nodes[1].incarnation = '999'; b.nodes.reverse();
    expect(contentKey(a)).toBe(contentKey(b)); b.nodes[1].name = 'changed'; expect(contentKey(a)).not.toBe(contentKey(b));
  });
});
describe('node factories', () => {
  const types = new Map<string, NodeTypeDescriptor>([['oscillator', { type: 'oscillator', version: 1, inputs: [{ id: 'frequency', kind: 'signal', default: [440] }], outputs: [] }]]);
  it('supplies channel maps, sequences and independent automation signals', () => {
    const doc = fixture();
    expect(initialNodeData('channel.map', doc, types, 'root', null)).toEqual({ channels: [0] });
    expect(initialNodeData('sequencer', doc, types, 'root', null)?.notes).toEqual([60, 64, 67, 72]);
    expect(initialNodeData('automation', doc, types, 'root', 'osc')).toEqual({ length: 4, loop: true, points: [{ beat: 0, values: [0] }, { beat: 2, values: [1] }, { beat: 4, values: [0] }] });
    doc.connections.push({ id: 'mod', from: 'out', output: 'out', to: 'osc', input: 'frequency' });
    expect(initialNodeData('automation', doc, types, 'root', 'osc')).not.toHaveProperty('target');
    doc.nodes = [doc.nodes[0]];
    expect(initialNodeData('automation', doc, types, 'root', null)?.points).toHaveLength(3);
  });
});
