import { describe, expect, it } from 'vitest';
import { emptyMidiHistory, updateMidiHistory, type MidiCapture, type MonitoredMidiEvent } from '../src/editor/midiWaterfall';
const event = (sequence: number, time: number, status: number, a: number, b = 0, source = '1'): MonitoredMidiEvent => ({ sequence, time, message: status | (a << 8) | (b << 16), source, origin: '0' });
const capture = (events: MonitoredMidiEvent[], time = 2, generation = 'one'): MidiCapture => ({ id: 'wire', generation, time, total: events.at(-1)?.sequence ?? 0, events });

describe('MIDI waterfall history', () => {
  it('retains complete chords and notes shorter than a refresh, deduplicating overlapping polls', () => {
    const events = [event(1, 1, 0x90, 60, 100), event(2, 1, 0x90, 64, 80), event(3, 1, 0x90, 67, 60), event(4, 1.01, 0x80, 60), event(5, 1.02, 0x90, 64, 0)];
    const state = updateMidiHistory(emptyMidiHistory(), capture(events));
    expect(state.notes.map((n) => [n.note, n.start, n.end])).toEqual([[60, 1, 1.01], [64, 1, 1.02], [67, 1, null]]);
    expect(updateMidiHistory(state, capture(events)).notes).toEqual(state.notes);
  });
  it('tracks sustain, overlapping same-pitch notes, channels, sources and cleanup', () => {
    const events = [event(1, 0, 0x90, 60, 100), event(2, .1, 0x90, 60, 90), event(3, .1, 0x91, 60, 80), event(4, .1, 0x90, 60, 70, '2'), event(5, .2, 0xb0, 64, 127), event(6, .3, 0x80, 60), event(7, .4, 0xb0, 64, 0), event(8, .5, 0, 0)];
    const state = updateMidiHistory(emptyMidiHistory(), capture(events));
    expect(state.notes.map((n) => n.end)).toEqual([.4, .5, .5, null]);
    const stopped = updateMidiHistory(state, capture([...events, event(9, 1, 0, 0, 0, '0')]));
    expect(stopped.notes.every((n) => n.end !== null)).toBe(true);
  });
  it('recovers from lost events and capture resets without leaving held notes', () => {
    const state = updateMidiHistory(emptyMidiHistory(), capture([event(1, 0, 0x90, 60, 100)]));
    const gap = updateMidiHistory(state, capture([event(600, 3, 0x90, 72, 100)], 4));
    expect(gap.dropped).toBe(true); expect(gap.notes[0].end).toBe(3);
    const reset = updateMidiHistory(gap, capture([event(1, 4, 0x90, 80, 100)], 5, 'two'));
    expect(reset.notes.map((n) => n.note)).toEqual([80]);
    const pruned = updateMidiHistory(gap, capture([event(601, 4, 0x80, 72)], 30));
    expect(pruned.notes.length).toBeLessThanOrEqual(1);
  });
});
