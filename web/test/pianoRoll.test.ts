import { describe, expect, it } from 'vitest';
import { moveNotes, notesInBox, pasteNotes, resizeNotes } from '../src/editor/pianoRoll';
import { patternError, type PatternNote } from '../src/editor/patterns';

const notes: PatternNote[] = [
  { beat: 1, duration: .5, note: 60, velocity: 90, channel: 2 },
  { beat: 2, duration: 1, note: 64, velocity: 70, channel: 3 },
  { beat: 4, duration: .25, note: 67, velocity: 100, channel: 0 },
];
describe('piano roll selection editing', () => {
  it('moves chords with one bounded delta, preserving timing, intervals and expression', () => {
    const moved = moveNotes(notes, [0, 1], 100, 100, 8);
    expect(moved).toEqual([{ ...notes[0], beat: 6, note: 123 }, { ...notes[1], beat: 7, note: 127 }, notes[2]]);
    const down = moveNotes(notes, [0, 1], -100, -100, 8);
    expect(down.slice(0, 2).map(n => [n.beat, n.note])).toEqual([[0, 0], [1, 4]]);
    expect(notes[0].beat).toBe(1);
  });
  it('copies a selection once and preserves originals', () => {
    const copied = moveNotes(notes, [1, 0], 2, 12, 8, true);
    expect(copied.slice(0, 3)).toEqual(notes);
    expect(copied.slice(3)).toEqual([{ ...notes[1], beat: 4, note: 76 }, { ...notes[0], beat: 3, note: 72 }]);
    expect(patternError('sequencer', { length: 8, notes: copied })).toBeNull();
  });
  it('resizes a group without crossing either duration boundary', () => {
    const longer = resizeNotes(notes, [0, 1], 100, 8);
    expect(longer.slice(0, 2).map(n => n.duration)).toEqual([5.5, 6]);
    const shorter = resizeNotes(notes, [0, 1], -100, 8);
    expect(shorter[0].duration).toBeCloseTo(.000001);
    expect(shorter[1].duration - shorter[0].duration).toBeCloseTo(.5);
    expect(patternError('sequencer', { length: 8, notes: shorter })).toBeNull();
  });
  it('box-selects intersecting note bodies in either drag direction', () => {
    expect(notesInBox(notes, 1.2, 2.4, 59, 65)).toEqual([0, 1]);
    expect(notesInBox(notes, 2.4, 1.2, 65, 59)).toEqual([0, 1]);
    expect(notesInBox(notes, 1.5, 1.9, 59, 65)).toEqual([]);
  });
  it('pastes with relative timing and rejects insufficient room or capacity atomically', () => {
    expect(pasteNotes([], notes.slice(0, 2), 4, 8)).toEqual([{ ...notes[0], beat: 4 }, { ...notes[1], beat: 5 }]);
    expect(() => pasteNotes(notes, notes, 7, 8)).toThrow(/room/);
    const full = Array.from({ length: 1024 }, () => ({ ...notes[0] }));
    expect(() => pasteNotes(full, [notes[0]], 0, 8)).toThrow(/1024/);
    expect(() => moveNotes(full, [0], 1, 0, 8, true)).toThrow(/1024/);
    expect(full).toHaveLength(1024);
  });
});
