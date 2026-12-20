import { describe, expect, it } from 'vitest';
import { automationTime } from '../src/editor/automationTime';
import { patternPosition } from '../src/editor/patternPosition';
import type { LanePlayback } from '../src/editor/sequencing';
import { lane } from './lane';

const clip = { id: 'a', beat: 5.25, offset: 1.5, pattern: 'sweep', length: 10 };
const node = { ...lane('filter', 'automation'), data: {
  patterns: [{ id: 'sweep', length: 4, loop: false }, { id: 'rise', length: 4 }],
  clips: [clip, { ...clip, id: 'b', beat: 16, loop: false }],
} };
const position = (beat: number, playback?: LanePlayback, playing = true) => patternPosition(node, 'sweep', {
  beat, playing, sequencing: { lanes: { filter: playback ?? {} }, take: null },
});

describe('pattern playback', () => {
  it('follows placements, including offsets, repeats, non-looping tails and gaps', () => {
    expect(position(5)).toBeNull();
    expect(position(5.25)).toBe(1.5);
    expect(position(7.75)).toBe(0);
    expect(position(12)).toBe(.25);
    expect(position(15.25)).toBeNull();
    expect(position(16)).toBe(1.5);
    expect(position(18.5)).toBeNull();
    expect(position(21)).toBeNull();
    expect(position(6, undefined, false)).toBeNull();
  });
  it('uses the active lane override and ignores pending launches', () => {
    const launch = { mode: 1, start: 8, patternId: 'sweep', loop: true };
    expect(position(6, { mode: 0, queued: launch })).toBe(2.25);
    expect(position(7, launch)).toBeNull();
    expect(position(12.5, launch)).toBe(.5);
    expect(position(12.5, { ...launch, loop: false })).toBeNull();
    expect(position(9, { ...launch, patternId: 'rise' })).toBeNull();
    expect(position(9, { mode: 2 })).toBeNull();
  });
  it('handles single patterns and repeated legacy placements', () => {
    const single = (data: Record<string, unknown>, beat: number, type = 'sequencer') =>
      patternPosition({ ...lane('single', type), data }, null, { beat, playing: true });
    expect(single({ notes: [60, -1, 62, -1] }, 1.25)).toBe(.25);
    expect(single({ length: 4 }, 5, 'automation')).toBeNull();
    const song = { length: 2, clips: [{ beat: 3, repeats: 2 }], loop: true, songLength: 8 };
    expect(single(song, 7.5)).toBeNull();
    expect(single(song, 13.25)).toBe(.25);
  });
});

describe('inline curve grid', () => {
  it('snaps in arrangement beats before applying the placement offset', () => {
    expect(automationTime(.9, 1, 4, clip)).toEqual({ elapsed: .75, cycle: 0, beat: 2.25 });
    expect(automationTime(5, 1, 4, clip)).toEqual({ elapsed: 4.75, cycle: 1, beat: 2.25 });
    expect(automationTime(5, 0, 4, clip)).toEqual({ elapsed: 5, cycle: 1, beat: 2.5 });
    expect(automationTime(2.7, 4, 4, clip)).toEqual({ elapsed: 2.75, cycle: 1, beat: .25 });
  });
  it('keeps dragged points in the original repeat and permits exact endpoints', () => {
    expect(automationTime(2.75, 0, 4, clip, 0).beat).toBe(4);
    expect(automationTime(2, 0, 4, clip, 1).beat).toBe(0);
    expect(automationTime(9, 0, 4, { ...clip, loop: false }).beat).toBe(4);
    expect(automationTime(8, 0, 4, { ...clip, offset: 0, length: 8 }).beat).toBe(4);
    expect(automationTime(4, .25, 4).beat).toBe(4);
  });
});
