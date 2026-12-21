import { describe, expect, it } from 'vitest';
import { editLiveSlots, liveSelectionActions, occupiedSlots, previewLiveSlots } from '../src/editor/liveSlots';
import { bankFor, newPattern } from '../src/editor/sequencing';
import { lane } from './lane';

const slot = (nodeId: string, row = 0) => ({ nodeId, row });
function fixture() {
  const bass = lane('bass'), keys = lane('keys'), motion = lane('cv', 'automation');
  const bank = bankFor(bass), pattern = bank.patterns[0].id;
  bank.patterns.push({ ...bank.patterns[0], id: 'b', name: 'Variation', loop: false });
  bank.slots = [pattern, pattern, null, 'b'];
  bank.clips.push({ id: 'clip', pattern, beat: 0, length: 4 });
  bass.data = bank;
  return { lanes: [bass, keys, motion], pattern, bank };
}

describe('Live selections', () => {
  it('uses the visible column order and skips empty cells in either direction', () => {
    const { lanes } = fixture();
    const range = [slot('bass'), slot('bass', 1), slot('keys'), slot('cv')];
    expect(occupiedSlots(lanes, slot('cv', 2), slot('bass'))).toEqual(range);
    expect(occupiedSlots(lanes, slot('bass'), slot('cv', 2))).toEqual(range);
    expect(occupiedSlots(lanes)).toEqual([...range.slice(0, 2), slot('bass', 3), ...range.slice(2)]);
  });

  it('launches linked repeats once and detects competing patterns on the same lane', () => {
    const { lanes, pattern } = fixture();
    const linked = [slot('bass'), slot('bass', 1)];
    expect(liveSelectionActions(lanes, linked).launch).toEqual([{ nodeId: 'bass', patternId: pattern, loop: true }]);
    expect(liveSelectionActions(lanes, [slot('bass', 3)]).launch?.[0].loop).toBe(false);
    expect(liveSelectionActions(lanes, occupiedSlots(lanes))).toEqual({ channels: ['bass', 'keys', 'cv'], launch: null });
  });

  it('moves a sparse group relative to the grabbed cell even through its own slots', () => {
    const { lanes, pattern, bank } = fixture();
    const slots = [slot('bass'), slot('bass', 1), slot('keys')];
    const transfer = { anchor: slots[1], target: slot('bass', 2), copy: false };
    const { operations, selection } = editLiveSlots(lanes, slots, transfer);
    expect(selection).toEqual([slot('bass', 1), slot('bass', 2), slot('keys', 1)]);
    expect(operations).toHaveLength(2);
    expect(operations[0].data.slots).toEqual([null, pattern, pattern, 'b']);
    expect(operations[1].data.slots).toEqual([null, bankFor(lanes[1]).slots[0]]);
    expect(bank.slots).toEqual([pattern, pattern, null, 'b']);
  });

  it('copies linked placements independently of their source and preserves spacing across lanes', () => {
    const { lanes, pattern, bank } = fixture();
    const slots = [slot('bass'), slot('bass', 1), slot('bass', 3)];
    const { operations, selection } = editLiveSlots(lanes, slots, { anchor: slots[1], target: slot('keys', 2), copy: true });
    expect(selection).toEqual([slot('keys', 1), slot('keys', 2), slot('keys', 4)]);
    expect(operations).toHaveLength(1);
    const copy = operations[0].data;
    expect(copy.patterns).toHaveLength(3);
    expect(copy.slots.slice(1)).toEqual([copy.patterns[1].id, copy.patterns[1].id, null, copy.patterns[2].id]);
    expect(copy.slots[1]).not.toBe(pattern);
    expect(copy.patterns[1].notes).not.toBe(bank.patterns[0].notes);
    expect(copy.patterns[2].loop).toBe(false);
  });

  it('clears only selected placements and keeps patterns and arrangement clips', () => {
    const { lanes, pattern, bank } = fixture();
    const result = editLiveSlots(lanes, [slot('bass'), slot('bass', 3), slot('cv')]);
    expect(result.selection).toEqual([]);
    expect(result.operations.map(op => op.id)).toEqual(['bass', 'cv']);
    expect(result.operations[0].data).toEqual({ ...bank, slots: [null, pattern, null, null] });
    expect(result.operations[1].data.slots).toEqual([null]);
  });

  it('rejects collisions, out-of-bounds blocks, and incompatible transfers without partial changes', () => {
    const { lanes } = fixture(), before = structuredClone(lanes);
    const slots = [slot('bass'), slot('bass', 1)];
    const move = (target: typeof slots[number], copy = false) => editLiveSlots(lanes, slots, { anchor: slots[0], target, copy });
    expect(() => move(slot('bass', 2))).toThrow(/in the way/);
    expect(() => move(slot('bass', 1), true)).toThrow(/in the way/);
    expect(() => move(slot('cv', 1))).toThrow(/same type/);
    expect(() => move(slot('keys', 127))).toThrow(/within/);
    expect(previewLiveSlots(lanes, [slot('bass'), slot('keys')], { anchor: slot('keys'), target: slot('bass'), copy: false }).error).toMatch(/within/);
    expect(lanes).toEqual(before);
  });

  it('keeps copied names within the UTF-8 limit without splitting a character', () => {
    const { lanes, bank } = fixture();
    bank.patterns[0].name = '🎵'.repeat(32);
    const anchor = slot('bass');
    const { operations } = editLiveSlots(lanes, [anchor], { anchor, target: slot('bass', 2), copy: true });
    expect(operations[0].data.patterns.at(-1)?.name).toBe('🎵'.repeat(30) + ' copy');
  });

  it('checks automation width and the pattern bank limit before submitting any operations', () => {
    const { lanes, bank } = fixture(), stereo = lane('stereo', 'automation');
    stereo.data.patterns = [newPattern('automation', 1, 2)];
    const anchor = slot('cv');
    expect(() => editLiveSlots([...lanes, stereo], [anchor], { anchor, target: slot('stereo', 2), copy: true })).toThrow(/width/);
    while (bank.patterns.length < 63) bank.patterns.push(newPattern('sequencer'));
    expect(() => editLiveSlots(lanes, [slot('bass'), slot('bass', 3)], { anchor: slot('bass'), target: slot('bass', 5), copy: true })).toThrow(/64 patterns/);
    expect(bank.patterns).toHaveLength(63);
  });
});
