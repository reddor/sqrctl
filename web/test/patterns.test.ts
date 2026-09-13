import { describe, expect, it } from 'vitest';
import { curveValue, moveCurvePoint, movePatternNote, noteName, patternDraft, patternError, patternLoops, sequenceLength, sequenceNotes, snapBeat } from '../src/editor/patterns';

describe('pattern editing', () => {
  it('shows the same default loop behavior as the engine', () => {
    expect(patternLoops('automation', {})).toBe(false);
    expect(patternLoops('sequencer', {})).toBe(true);
    expect(patternLoops('sequencer', { clips: [{ beat: 0 }] })).toBe(false);
    expect(patternLoops('automation', { loop: true })).toBe(true);
    expect(patternLoops('sequencer', { loop: false })).toBe(false);
  });
  it('opens step patterns without losing rests, timing, velocity, channel or placements', () => {
    const source = { notes: [60, -1, 67, -1], beatsPerStep: .5, gate: .75, velocity: 82, channel: 3, clips: [{ beat: 8, repeats: 4 }], songLength: 32 };
    const draft = patternDraft('sequencer', source);
    expect(sequenceLength(source)).toBe(2);
    expect(draft.notes).toEqual([{ beat: 0, duration: .375, note: 60, velocity: 82, channel: 3 }, { beat: 1, duration: .375, note: 67, velocity: 82, channel: 3 }]);
    expect(draft.clips).toEqual(source.clips); expect(draft.songLength).toBe(32); expect(source.notes[1]).toBe(-1);
    expect(sequenceNotes({ notes: [-1, -1] })).toEqual([]);
    expect(patternError('sequencer', { length: 4, notes: [] })).toBeNull();
  });
  it('keeps polyphonic events and channel defaults intact', () => {
    const data = { length: 16, channel: 2, velocity: 70, notes: [{ beat: 2, duration: 3, note: 60 }, { beat: 2, duration: 1, note: 67, channel: 7, velocity: 90 }] };
    expect(sequenceNotes(data)).toEqual([{ beat: 2, duration: 3, note: 60, channel: 2, velocity: 70 }, { beat: 2, duration: 1, note: 67, channel: 7, velocity: 90 }]);
    expect(noteName(60)).toBe('C4'); expect(noteName(0)).toBe('C-1'); expect(noteName(127)).toBe('G9');
  });
  it('interpolates inactive channels when inserting points and keeps hold behavior', () => {
    const points = [{ beat: 0, values: [0, 8] }, { beat: 4, values: [4, 0] }];
    expect(curveValue(points, 1, true)).toEqual([1, 6]);
    expect(curveValue(points, 1, false)).toEqual([0, 8]);
    const moved = moveCurvePoint(points, 0, 2, 3, 1, 4);
    expect(moved[0]).toEqual({ beat: 0, values: [0, 3] }); expect(points[0].values[1]).toBe(8);
    expect(moveCurvePoint(points, 1, -4, .5, 0, 4)[1].beat).toBeGreaterThan(0);
    expect(moveCurvePoint(points, 1, 99, .5, 0, 4)[1].beat).toBe(4);
  });
  it('snaps and bounds dragged notes while preserving duration and expression', () => {
    const note = { beat: 1, duration: .5, note: 60, velocity: 96, channel: 2 };
    expect(snapBeat(.37, .25)).toBe(.25); expect(snapBeat(.37, 0)).toBe(.37);
    expect(movePatternNote(note, 9, 140, 4)).toEqual({ ...note, beat: 3.5, note: 127 });
    expect(movePatternNote(note, -1, -4, 4)).toEqual({ ...note, beat: 0, note: 0 });
    expect(patternError('sequencer', { length: 1, notes: [note] })).toMatch(/fit inside/);
  });
});
