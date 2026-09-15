import { describe, expect, it } from 'vitest';
import { bankFor, dropSlotOperations, initialBank, placeClipOperations, type PatternBank } from '../src/editor/sequencing';
import type { EngineDocument, EngineNode } from '../src/editor/types';
import { starterInstrument } from '../src/editor/presets';
import { layoutDocument } from '../src/editor/layout';
import { EDITOR_METADATA_KEY } from '../src/editor/types';

const lane = (id: string, type = 'sequencer'): EngineNode => ({ id, type, parent: 'root', name: id, incarnation: '1', data: initialBank(type), metadata: {}, parameters: {} });
function fixture() {
  const a = lane('a'), b = lane('b'), auto = lane('motion', 'automation');
  const bank = bankFor(a); bank.patterns.push({ ...structuredClone(bank.patterns[0]), id: 'second', name: 'Second' }); bank.slots.push('second'); a.data = bank;
  const doc: EngineDocument = { format: 1, revision: '1', nextId: '1', data: {}, nodes: [a, b, auto], connections: [] };
  return { a, b, auto, doc, patternId: bank.patterns[0].id };
}
const data = (operations: ReturnType<typeof dropSlotOperations>, index = 0) => {
  const operation = operations[index]; if (operation.op !== 'node.data') throw Error('Expected node data');
  return operation.data as PatternBank;
};
describe('sequencing drag and drop', () => {
  it('places a playable starter keyboard below existing cards and routes it through the sequencer once', () => {
    const { doc } = fixture();
    const existing = layoutDocument(doc);
    const { operations, ids } = starterInstrument(doc);
    const keyboard = operations.find(op => op.op === 'node.create' && op.id === ids.keys);
    if (!keyboard || keyboard.op !== 'node.create') throw Error('Missing keyboard');
    const position = (keyboard.metadata![EDITOR_METADATA_KEY] as { position: number[] }).position;
    expect(position[1]).toBeGreaterThan(Math.max(...[...existing.values()].map(rect => rect.y + rect.height)));
    for (const n of doc.nodes) expect(operations.some(op => op.op === 'node.metadata.set' && op.id === n.id)).toBe(true);
    expect(operations.filter(op => op.op === 'connect' && op.from === ids.keys)).toEqual([{ op: 'connect', from: ids.keys, output: 'out', to: ids.sequence, input: 'in' }]);
  });
  it('moves by swapping occupied slots and Ctrl-copies linked uses without mutating the source', () => {
    const { a, doc, patternId } = fixture();
    const moved = data(dropSlotOperations(doc, { nodeId: 'a', patternId, slot: 0 }, 'a', 1));
    expect(moved.slots).toEqual(['second', patternId]);
    expect(bankFor(a).slots).toEqual([patternId, 'second']);
    const copied = data(dropSlotOperations(doc, { nodeId: 'a', patternId, slot: 0 }, 'a', 3, true));
    expect(copied.slots).toEqual([patternId, 'second', null, patternId]);
    expect(copied.patterns).toHaveLength(2);
  });
  it('copies content independently across lanes while preserving source arrangement references', () => {
    const { doc, patternId } = fixture();
    const result = dropSlotOperations(doc, { nodeId: 'a', patternId, slot: 0 }, 'b', 0);
    expect(data(result).slots[0]).toBeNull();
    const target = data(result, 1);
    expect(target.slots[0]).not.toBe(patternId);
    expect(target.patterns[1].notes).toEqual(data(result).patterns[0].notes);
    expect(target.slots[0]).toBe(target.patterns[1].id);
  });
  it('preserves clip length offset loop and transposition during moves and copies', () => {
    const { a, doc, patternId } = fixture();
    a.data = { ...bankFor(a), clips: [{ id: 'clip', pattern: patternId, beat: 0, length: 8, offset: 1, loop: true, transpose: 12 }] };
    const moved = data(placeClipOperations(doc, { nodeId: 'a', patternId, clipId: 'clip' }, 'a', 4));
    expect(moved.clips).toEqual([{ id: 'clip', pattern: patternId, beat: 4, length: 8, offset: 1, loop: true, transpose: 12 }]);
    const copied = data(placeClipOperations(doc, { nodeId: 'a', patternId, clipId: 'clip' }, 'a', 8, true));
    expect(copied.clips).toHaveLength(2); expect(copied.clips[1].id).not.toBe('clip');
    expect(() => placeClipOperations(doc, { nodeId: 'a', patternId }, 'a', 2)).toThrow(/overlap/);
    expect(bankFor(a).clips).toHaveLength(1);
  });
  it('rejects mismatched note and curve lanes and incompatible automation widths', () => {
    const { doc, auto, patternId } = fixture();
    expect(() => dropSlotOperations(doc, { nodeId: 'a', patternId }, 'motion', 0)).toThrow(/same type/);
    const stereo = lane('stereo', 'automation');
    bankFor(stereo).patterns[0].points![0].values = [0, 0]; doc.nodes.push(stereo);
    expect(() => dropSlotOperations(doc, { nodeId: auto.id, patternId: bankFor(auto).patterns[0].id }, stereo.id, 0)).toThrow(/width/);
    expect(() => dropSlotOperations(doc, { nodeId: 'a', patternId }, 'a', 128)).toThrow(/128/);
  });
});
