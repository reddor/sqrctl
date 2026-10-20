import { describe, expect, it } from 'vitest';
import { pianoGrid, moveNotes, notesInBox, pasteNotes, resizeNotes, changeVelocities, quantizeNotes, repeatPattern } from '../src/editor/pianoRoll';
import { patternError, type PatternNote } from '../src/editor/patterns';

const notes: PatternNote[] = [
  { beat: 1, duration: .5, note: 60, velocity: 90, channel: 2 },
  { beat: 2, duration: 1, note: 64, velocity: 70, channel: 3 },
  { beat: 4, duration: .25, note: 67, velocity: 100, channel: 0 },
];
describe('piano roll grid', () => {
  it('keeps every beat and regular ruler labels when fitting a 64-beat pattern', () => {
    const grid = pianoGrid(0, 64 * 1.06, 1600, .25);
    expect(grid.beats).toEqual(Array.from({ length: 68 }, (_, i) => i));
    expect(grid.labels).toEqual(Array.from({ length: 17 }, (_, i) => i * 4));
    expect(grid.subdivisions.slice(0, 5)).toEqual([0, .5, 1, 1.5, 2]);
  });
  it('anchors triplets and ruler labels independently during pan and zoom', () => {
    const grid = pianoGrid(.17, 8.7, 1000, 1 / 3);
    expect(grid.beats).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(grid.labels).toEqual(grid.beats);
    expect(grid.subdivisions[0]).toBeCloseTo(1 / 3);
    expect(pianoGrid(0, 64 * 1.06, 700, 1 / 3).labels).toEqual([0, 8, 16, 24, 32, 40, 48, 56, 64]);
  });
  it('bounds drawing density at maximum extent and labels fractional beats when zoomed in', () => {
    const wide = pianoGrid(0, 65536, 1600, 1 / 64);
    expect(wide.beats.length).toBeLessThanOrEqual(161);
    expect(wide.subdivisions).toEqual([]);
    const close = pianoGrid(0, .25, 700, 1 / 64);
    expect(close.labels).toContain(.125);
    expect(close.labels).toContain(.25);
  });
});
describe('piano roll selection editing', () => {
  it('moves chords with one bounded delta, preserving timing, intervals and expression', () => {
    const moved = moveNotes(notes, [0, 1], 100, 100, 8);
    expect(moved).toEqual([{ ...notes[0], beat: 101, note: 123 }, { ...notes[1], beat: 102, note: 127 }, notes[2]]);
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
    expect(longer.slice(0, 2).map(n => n.duration)).toEqual([100.5, 101]);
    const shorter = resizeNotes(notes, [0, 1], -100, 8);
    expect(shorter[0].duration).toBeCloseTo(.000001);
    expect(shorter[1].duration - shorter[0].duration).toBeCloseTo(.5);
    expect(patternError('sequencer', { length: 8, notes: shorter })).toBeNull();
  });
  it('edits group velocity without flattening dynamics or exceeding MIDI bounds', () => {
    expect(changeVelocities(notes, [0, 1], 100).map(n => n.velocity)).toEqual([127, 107, 100]);
    expect(changeVelocities(notes, [0, 1], -100).map(n => n.velocity)).toEqual([21, 1, 100]);
    expect(notes[0].velocity).toBe(90);
  });
  it('quantizes selected starts and optionally durations, preserving expression and overflow notes', () => {
    const loose = notes.map(n => ({ ...n, beat: n.beat + .14, duration: .3 }));
    expect(quantizeNotes(loose, [0, 2], .25)).toEqual([{ ...loose[0], beat: 1.25 }, loose[1], { ...loose[2], beat: 4.25 }]);
    expect(quantizeNotes(loose, [0], .5, true)[0]).toEqual({ ...loose[0], beat: 1, duration: .5 });
    expect(quantizeNotes(loose, [0], 0)).toBe(loose);
  });
  it('repeats active notes while retaining notes outside the original loop', () => {
    const repeated = repeatPattern(notes, 4);
    expect(repeated.slice(0, 3)).toEqual(notes);
    expect(repeated.slice(3)).toEqual([{ ...notes[0], beat: 5 }, { ...notes[1], beat: 6 }]);
    expect(() => repeatPattern(notes, 65536)).toThrow(/65,536/);
  });
  it('box-selects intersecting note bodies in either drag direction', () => {
    expect(notesInBox(notes, 1.2, 2.4, 59, 65)).toEqual([0, 1]);
    expect(notesInBox(notes, 2.4, 1.2, 65, 59)).toEqual([0, 1]);
    expect(notesInBox(notes, 1.5, 1.9, 59, 65)).toEqual([]);
  });
  it('pastes beyond the loop with relative timing and rejects timing overflow or capacity atomically', () => {
    expect(pasteNotes([], notes.slice(0, 2), 4, 8)).toEqual([{ ...notes[0], beat: 4 }, { ...notes[1], beat: 5 }]);
    expect(pasteNotes(notes, notes, 7, 8).at(-1)?.beat).toBe(10);
    expect(() => pasteNotes(notes, notes, 65535, 8)).toThrow(/65,536/);
    const full = Array.from({ length: 1024 }, () => ({ ...notes[0] }));
    expect(() => pasteNotes(full, [notes[0]], 0, 8)).toThrow(/1024/);
    expect(() => moveNotes(full, [0], 1, 0, 8, true)).toThrow(/1024/);
    expect(full).toHaveLength(1024);
  });
});
