import { describe, it, expect } from 'vitest';
import { contentKey, documentOperations, EditHistory } from '../src/editor/history';
import { initialNodeData } from '../src/editor/factories';
import type { EngineDocument, EngineNode } from '../src/editor/types';

const node = (id: string, type: string, parent = 'root'): EngineNode => ({ id, type, parent, incarnation: id, name: '', parameters: {}, data: {}, metadata: {} });
const fixture = (): EngineDocument => ({ format: 1, revision: '1', nextId: '10', nodes: [node('root', 'group', ''), node('osc', 'oscillator'), node('out', 'audio.output')], connections: [{ id: 'w', from: 'osc', output: 'out', to: 'out', input: 'in' }], data: {} });
describe('history', () => {
  it('restores missing parameters and metadata without recreating surviving nodes', () => {
    const before = fixture(), after = structuredClone(before);
    after.nodes[1].parameters.frequency = [220]; after.nodes[1].metadata.bounds = { min: 0, max: 10 };
    expect(documentOperations(after, before)).toEqual([{ op: 'parameter.delete', nodeId: 'osc', portId: 'frequency' }, { op: 'node.metadata.delete', id: 'osc', key: 'bounds' }]);
  });
  it('undoes a large preset with one cascading delete and can redo the whole graph', () => {
    const before = fixture(), after = structuredClone(before);
    after.nodes.push(node('preset', 'group'), node('nested', 'group', 'preset'));
    for (let i = 0; i < 600; i++) {
      after.nodes.push(node('g' + i, 'gain', 'nested'));
      if (i) after.connections.push({ id: 'w' + i, from: 'g' + (i - 1), output: 'out', to: 'g' + i, input: 'in' });
    }
    expect(documentOperations(after, before)).toEqual([{ op: 'node.delete', id: 'preset' }]);
    expect(documentOperations(before, after)).toHaveLength(1201);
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
  it('does not re-read old song data when checking history or recording later edits', () => {
    const h = new EditHistory(), before = fixture(), after = fixture();
    let reads = 0;
    before.data = { get title() { reads++; return 'Original'; } };
    after.data = { title: 'Edited' };
    h.record({ before, after, label: 'Rename' });
    const first = reads;
    expect(first).toBeGreaterThan(0);
    expect(h.key(before)).not.toBe(h.key(after));
    h.record({ before: after, after: fixture(), label: 'Clear title' });
    expect(reads).toBe(first);
  });
  it('bounds history by edit count and song size, retaining an oversized latest edit', () => {
    const h = new EditHistory();
    let before = fixture();
    for (let i = 0; i < 62; i++) {
      const after = { ...before, data: { i } };
      h.record({ before, after, label: String(i) });
      before = after;
    }
    expect(h.undo).toHaveLength(60);
    expect(h.undo[0].label).toBe('2');
    const large = { ...before, data: { sample: 'x'.repeat(4_100_000) } };
    h.record({ before, after: large, label: 'Import' });
    h.record({ before: large, after: { ...large, data: { ...large.data, title: 'New' } }, label: 'Rename' });
    expect(h.undo.map(e => e.label)).toEqual(['Rename']);
  });
  it('removes a gesture that returns to its starting value', () => {
    const h = new EditHistory(), before = fixture(), after = fixture();
    after.nodes[1].parameters.frequency = [330];
    h.record({ before, after, gesture: 1, label: 'Tune' });
    h.record({ before: after, after: fixture(), gesture: 1, label: 'Tune' });
    expect(h.undo).toHaveLength(0);
  });
});
describe('node factories', () => {
  it('supplies channel maps, sequences and independent automation signals', () => {
    const doc = fixture();
    expect(initialNodeData('channel.map', doc, 'root')).toEqual({ channels: [0] });
    expect(initialNodeData('sequencer', doc, 'root')).toEqual({ patterns: [], slots: [], clips: [] });
    expect(initialNodeData('automation', doc, 'root')).toMatchObject({ clips: [], idle: [0], patterns: [{ length: 4, points: [{ beat: 0, values: [0] }, { beat: 4, values: [1] }] }] });
    doc.connections.push({ id: 'mod', from: 'out', output: 'out', to: 'osc', input: 'frequency' });
    expect(initialNodeData('automation', doc, 'root')).not.toHaveProperty('target');
    doc.nodes = [doc.nodes[0]];
    expect((initialNodeData('automation', doc, 'root')?.patterns as unknown[])).toHaveLength(1);
  });
});
