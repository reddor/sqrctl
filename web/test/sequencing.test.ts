import { describe, expect, it } from 'vitest';
import { bankFor, clipDropBeat, clipDropPreview, deletePatternOperations, dropSlotOperations, liveSceneRows, placeClipOperations, sceneActions, sequencingLanes, trimClip, updateClipOperations, type PatternBank } from '../src/editor/sequencing';
import type { EngineDocument } from '../src/editor/types';
import { lane } from './lane';
import { starterInstrument } from '../src/editor/presets';
import { layoutDocument } from '../src/editor/layout';
import { EDITOR_METADATA_KEY } from '../src/editor/types';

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
  it('deletes the final pattern and all linked uses without losing automation idle width', () => {
    const { auto } = fixture();
    const bank = bankFor(auto), id = bank.patterns[0].id;
    bank.idle = [.2, .7]; bank.slots = [id, null, id]; bank.clips = [{ id: 'clip', pattern: id, beat: 0, length: 4 }]; auto.data = bank;
    const deleted = data(deletePatternOperations(auto, id));
    expect(deleted).toMatchObject({ patterns: [], slots: [null, null, null], clips: [], idle: [.2, .7] });
    expect(bankFor(auto).patterns).toHaveLength(1);
  });
  it('keeps spare scene rows after drops, fills the viewport and caps at 128', () => {
    const { a, doc, patternId } = fixture();
    expect(liveSceneRows(doc.nodes)).toBe(8);
    a.data = data(dropSlotOperations(doc, { nodeId: a.id, patternId, slot: 0 }, a.id, 7));
    expect(liveSceneRows(doc.nodes)).toBe(10);
    expect(liveSceneRows(doc.nodes, 20)).toBe(20);
    a.data = data(dropSlotOperations(doc, { nodeId: a.id, patternId, slot: 7 }, a.id, 127));
    expect(liveSceneRows(doc.nodes)).toBe(128);
    a.data = data(deletePatternOperations(a, patternId));
    expect(liveSceneRows(doc.nodes)).toBe(8);
  });
  it('accepts a drop into an empty automation bank of the same width', () => {
    const { auto, doc } = fixture();
    const empty = { ...lane('empty', 'automation'), data: { patterns: [], slots: [], clips: [], idle: [0] } }; doc.nodes.push(empty);
    const copied = data(dropSlotOperations(doc, { nodeId: auto.id, patternId: bankFor(auto).patterns[0].id }, empty.id, 0), 1);
    expect(copied.patterns).toHaveLength(1);
    empty.data.idle = [0, 0];
    expect(() => dropSlotOperations(doc, { nodeId: auto.id, patternId: bankFor(auto).patterns[0].id }, empty.id, 0)).toThrow(/width/);
  });
  it('uses the nearest group name for unnamed lanes and respects explicit overrides', () => {
    const group = { ...lane('group'), type: 'group', name: 'Keys' };
    const a = { ...lane('a'), parent: group.id, name: '' }, b = { ...lane('b'), parent: group.id, name: 'Bass' };
    const doc = { ...fixture().doc, nodes: [group, a, b] };
    expect(sequencingLanes(doc).map(n => n.name)).toEqual(['Bass', 'Keys']);
    group.name = 'Arp';
    expect(sequencingLanes(doc).map(n => n.name)).toEqual(['Arp', 'Bass']);
    expect(a.name).toBe('');
  });
  it('places the starter group below existing cards and routes the keyboard through the sequencer once', () => {
    const { doc } = fixture();
    const existing = layoutDocument(doc);
    const { operations, ids } = starterInstrument(doc);
    const group = operations.find(op => op.op === 'node.create' && op.id === ids.group);
    if (!group || group.op !== 'node.create') throw Error('Missing group');
    const position = (group.metadata![EDITOR_METADATA_KEY] as { position: number[] }).position;
    expect(position[1]).toBeGreaterThan(Math.max(...[...existing.values()].map(rect => rect.y + rect.height)));
    for (const n of doc.nodes) expect(operations.some(op => op.op === 'node.metadata.set' && op.id === n.id)).toBe(true);
    expect(operations.filter(op => op.op === 'connect' && op.from === ids.keys)).toEqual([{ op: 'connect', from: ids.keys, output: 'out', to: ids.sequence, input: 'in' }]);
  });
  it('moves by swapping occupied slots and Ctrl-copies independent patterns', () => {
    const { a, doc, patternId } = fixture();
    const moved = data(dropSlotOperations(doc, { nodeId: 'a', patternId, slot: 0 }, 'a', 1));
    expect(moved.slots).toEqual(['second', patternId]);
    expect(bankFor(a).slots).toEqual([patternId, 'second']);
    const copied = data(dropSlotOperations(doc, { nodeId: 'a', patternId, slot: 0 }, 'a', 3, true));
    const duplicate = copied.patterns[2];
    expect(duplicate.id).not.toBe(patternId);
    expect(copied.slots).toEqual([patternId, 'second', null, duplicate.id]);
    expect(duplicate.notes).toEqual(bankFor(a).patterns[0].notes);
    duplicate.notes![0].note = 90;
    expect(copied.patterns[0].notes![0].note).toBe(60);
    a.data = copied;
    expect(data(deletePatternOperations(a, duplicate.id)).slots).toEqual([patternId, 'second', null, null]);
    expect(data(deletePatternOperations(a, patternId)).patterns).toContainEqual(duplicate);
  });
  it('Ctrl-copies fresh note and automation patterns across lanes even when identical content exists', () => {
    for (const type of ['sequencer', 'automation']) {
      const a = lane('a', type), b = lane('b', type), doc = { ...fixture().doc, nodes: [a, b] };
      const original = bankFor(a).patterns[0];
      const copied = data(dropSlotOperations(doc, { nodeId: a.id, patternId: original.id, slot: 0 }, b.id, 1, true), 1);
      expect(copied.patterns).toHaveLength(2);
      expect(copied.slots[1]).not.toBe(original.id);
      expect(copied.slots[1]).not.toBe(copied.slots[0]);
      expect(copied.patterns[1]).toEqual({ ...original, id: copied.slots[1], name: `${original.name} copy` });
      expect(bankFor(a).slots).toEqual([original.id]);
      expect(bankFor(b).patterns).toHaveLength(1);
    }
  });
  it('rejects Live duplication at the pattern limit without changing the bank', () => {
    const { a, doc, patternId } = fixture();
    while (bankFor(a).patterns.length < 64) bankFor(a).patterns.push({ ...bankFor(a).patterns[0], id: `p-${bankFor(a).patterns.length}` });
    const before = structuredClone(a.data);
    expect(() => dropSlotOperations(doc, { nodeId: a.id, patternId, slot: 0 }, a.id, 2, true)).toThrow(/64 patterns/);
    expect(a.data).toEqual(before);
  });
  it('launches populated scene slots and stops every empty lane, including wholly empty scenes', () => {
    const { a, b, auto } = fixture();
    expect(sceneActions([a, b, auto], 1)).toEqual([
      { nodeId: a.id, patternId: 'second', loop: true },
      { nodeId: b.id, action: 'stop' }, { nodeId: auto.id, action: 'stop' },
    ]);
    bankFor(auto).patterns[0].loop = false;
    expect(sceneActions([auto], 0)[0].loop).toBe(false);
    expect(sceneActions([a, b, auto], 7)).toEqual([a, b, auto].map(n => ({ nodeId: n.id, action: 'stop' })));
  });
  it('copies content independently across lanes while preserving source arrangement references', () => {
    const { doc, patternId } = fixture();
    const result = dropSlotOperations(doc, { nodeId: 'a', patternId, slot: 0 }, 'b', 0);
    expect(data(result).slots[0]).toBeNull();
    const target = data(result, 1);
    expect(target.slots[0]).not.toBe(patternId);
    expect(target.patterns[0].notes).toEqual(data(result).patterns[0].notes);
    expect(target.slots[0]).toBe(target.patterns[0].id);
    expect(target.patterns).toHaveLength(1);
    expect(target.patterns[0].notes).not.toBe(data(result).patterns[0].notes);
  });
  it('reuses patterns when moving clips back and forth, including existing imported IDs', () => {
    const { a, b, doc, patternId } = fixture();
    bankFor(a).patterns[0].name = 'Lead';
    a.data = { ...bankFor(a), clips: [{ id: 'clip', pattern: patternId, beat: 0, length: 4 }] };
    const apply = (operations: ReturnType<typeof placeClipOperations>) => { for (const op of operations) if (op.op === 'node.data') doc.nodes.find(n => n.id === op.id)!.data = op.data; };
    for (let i = 0; i < 5; i++) {
      apply(placeClipOperations(doc, { nodeId: 'a', patternId: bankFor(a).clips[0].pattern, clipId: 'clip' }, 'b', 4));
      apply(placeClipOperations(doc, { nodeId: 'b', patternId: bankFor(b).clips[0].pattern, clipId: 'clip' }, 'a', 0));
    }
    expect(bankFor(a).patterns).toHaveLength(2);
    expect(bankFor(b).patterns).toHaveLength(2);
    expect(bankFor(a).clips[0].pattern).toBe(patternId);
    expect(bankFor(b).clips).toHaveLength(0);
    // A differently identified copy from an earlier import is reusable, too.
    bankFor(b).patterns[1].id = 'old-import';
    const moved = data(placeClipOperations(doc, { nodeId: 'a', patternId, clipId: 'clip' }, 'b', 0), 1);
    expect(moved.patterns).toHaveLength(2);
    expect(moved.clips[0].pattern).toBe('old-import');
  });
  it('keeps edited variants separate when IDs collide and reuses repeated Live transfers', () => {
    const { a, b, doc, patternId } = fixture();
    bankFor(b).patterns[0].id = patternId; bankFor(b).patterns[0].notes![0].note = 90;
    b.data.slots = [patternId];
    const first = dropSlotOperations(doc, { nodeId: 'a', patternId, slot: 0 }, 'b', 1);
    const imported = data(first, 1);
    expect(imported.patterns).toHaveLength(2);
    expect(imported.slots[1]).not.toBe(patternId);
    expect(imported.patterns[0].notes![0].note).toBe(90);
    b.data = imported;
    const again = data(dropSlotOperations(doc, { nodeId: 'a', patternId }, 'b', 2), 1);
    expect(again.patterns).toHaveLength(2);
    expect(again.slots[1]).toBe(again.slots[2]);
    expect(bankFor(a).patterns[0].notes![0].note).toBe(60);
  });
  it('snaps the start after subtracting the grab offset and rejects overlapping previews', () => {
    expect(clipDropBeat(10.9, 2.2, 1)).toBe(9);
    expect(clipDropBeat(10.9, 2.2, .25)).toBe(8.75);
    expect(clipDropBeat(.5, 2, 1)).toBe(0);
    expect(clipDropBeat(8.125, .125, 0)).toBe(8);
    const { a, doc, patternId } = fixture();
    a.data = { ...bankFor(a), clips: [{ id: 'clip', pattern: patternId, beat: 4, length: 4 }] };
    expect(clipDropPreview(doc, { nodeId: 'a', patternId, clipId: 'clip' }, 'a', 5).beat).toBe(5);
    expect(() => clipDropPreview(doc, { nodeId: 'a', patternId, clipId: 'clip' }, 'a', 5, true)).toThrow(/overlap/);
    expect(() => updateClipOperations(a, 'clip', { length: -1 })).toThrow(/valid/);
    expect(() => updateClipOperations(a, 'clip', { offset: 4 })).toThrow(/Offset/);
    expect(() => updateClipOperations(a, 'clip', { transpose: .5 })).toThrow(/whole number/);
    a.data = { ...bankFor(a), clips: [{ id: 'tiny', pattern: patternId, beat: 0, length: .001 }] };
    expect(clipDropPreview(doc, { nodeId: 'a', patternId, clipId: 'tiny' }, 'a', 1).length).toBe(.001);
  });
  it('trims at adjacent boundaries and preserves the audible phase when trimming the start', () => {
    const clip = { id: 'clip', pattern: 'p', beat: 4, length: 8, offset: 1, loop: true };
    const neighbors = [{ ...clip, id: 'before', beat: 0, length: 2 }, { ...clip, id: 'after', beat: 14, length: 4 }];
    expect(trimClip(clip, 'end', 16, 1, 4, neighbors)).toEqual({ ...clip, length: 10 });
    expect(trimClip(clip, 'start', 7, 1, 4, neighbors)).toEqual({ ...clip, beat: 7, length: 5, offset: 0 });
    expect(trimClip(clip, 'start', 0, 1, 4, neighbors)).toEqual({ ...clip, beat: 2, length: 10, offset: 3 });
    expect(trimClip({ ...clip, loop: false }, 'start', 0, 1, 4, neighbors)).toEqual({ ...clip, loop: false, beat: 3, length: 9, offset: 0 });
    const tail = trimClip({ ...clip, loop: false }, 'start', 11, 1, 4, neighbors);
    expect(tail.offset).toBeLessThan(4);
    expect(tail.beat + tail.length).toBe(12);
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
