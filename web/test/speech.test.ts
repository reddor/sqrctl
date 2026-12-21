import { describe, expect, it } from 'vitest';
import { lane } from './lane';
import { patternDraft, patternError, sequenceNotes } from '../src/editor/patterns';
import { starterInstrument } from '../src/editor/presets';
import { bankFor, dropSlotOperations, newPattern, placeClipOperations, sceneActions, sequencingLanes } from '../src/editor/sequencing';
import { lyricOnsets, lyricText, moveLyricEdge, syllablesFromText, type SpeechSyllable } from '../src/editor/speech';
import daisy from '../src/presets/daisy-bell.json';
import type { EngineDocument } from '../src/editor/types';

const speech = 'sequencer.speech';
const doc = (...nodes: EngineDocument['nodes']): EngineDocument =>
  ({ format: 1, revision: '1', nextId: '1', data: {}, nodes, connections: [] });
describe('Speech patterns', () => {
  it('creates a fully wired voice from the factory instrument and a private copy of the demo', () => {
    const { operations, ids } = starterInstrument(doc(), new Map(), 'speech');
    const ports = operations.flatMap(op => op.op === 'connect' && op.from === ids.sequence && op.to === ids.instrument && op.output === op.input ? [op.output] : []);
    expect(ports).toEqual(['midi', 'formants', 'voicing', 'breath', 'hiss', 'accent']);
    expect(operations.some(op => op.op === 'node.create' && op.type === 'midi.input')).toBe(false);
    const phrase = bankFor(lane('a', speech)).patterns[0];
    expect(patternError(speech, phrase)).toBeNull();
    expect(patternError(speech, newPattern(speech))).toBeNull();
    phrase.syllables![0].text = 'Changed';
    expect(bankFor(lane('b', speech)).patterns[0].syllables![0].text).toBe('Stro');
  });
  it('keeps timing and expression for replacements and redistributes a different count', () => {
    const items = bankFor(lane('a', speech)).patterns[0].syllables!;
    const changed = syllablesFromText('Stro-bo-ho-hits', items, 4);
    expect(changed[0]).toEqual(items[0]);
    expect(changed[3]).toEqual({ ...items[3], text: 'hits', phonemes: '' });
    const next = syllablesFromText('Go go-live', items, 4);
    expect(next).toHaveLength(3);
    expect(next[2].beat + next[2].duration).toBe(4);
    expect(patternError(speech, { length: 4, syllables: next })).toBeNull();
  });
  it('validates phoneme overrides and prevents overlapping controls', () => {
    const item = { beat: 0, duration: 1, text: 'ö', phonemes: 'er' };
    const error = (changes: Partial<typeof item>) => patternError(speech, { length: 2, syllables: [item, { ...item, beat: 1, ...changes }] });
    expect(error({})).toBeNull();
    expect(error({ phonemes: '' })).toMatch(/spelling/);
    expect(error({ phonemes: 'S QU' })).toMatch(/unknown phoneme/);
    expect(error({ beat: .5 })).toMatch(/own time/);
    expect(error({ duration: 1.1 })).toMatch(/own time/);
  });
  it('separates old pitches on first edit and respects an explicitly empty roll', () => {
    const syllables = [{ beat: 0, duration: 1, text: 'sing', note: 50, velocity: 82 }, { beat: 1, duration: 1, text: 'it' }];
    const pattern = { length: 2, syllables };
    const draft = patternDraft(speech, pattern);
    expect(draft.notes).toEqual([
      { beat: 0, duration: 1, note: 50, velocity: 82, channel: 0 },
      { beat: 1, duration: 1, note: 48, velocity: 106, channel: 0 },
    ]);
    expect(draft.syllables).toEqual([{ beat: 0, duration: 1, text: 'sing' }, syllables[1]]);
    expect(syllables[0].note).toBe(50);
    expect(sequenceNotes({ ...pattern, notes: [] })).toEqual([]);
    expect(patternError(speech, { ...draft, notes: [55] })).toMatch(/piano roll/);
    expect(patternError(speech, { ...draft, notes: [{ beat: 0, duration: 1, note: 128 }] })).toMatch(/pitch/);
    expect(patternError(speech, { ...draft, mode: 'other' })).toMatch(/Sing/);
    expect(patternError(speech, { ...draft, vibrato: -1 })).toMatch(/Vibrato/);
  });
  it('shares each syllable across simultaneous notes and keeps rests on a lyric edge drag', () => {
    const notes = sequenceNotes({ notes: [
      { beat: 1, duration: .5, note: 55 }, { beat: 0, duration: 3, note: 48 },
      { beat: 0, duration: 1, note: 52 }, { beat: 4, duration: 1, note: 60 },
    ] });
    expect(lyricOnsets(notes, 4)).toEqual([{ beat: 0, duration: 1 }, { beat: 1, duration: 2 }]);
    const items = syllablesFromText('Daisy', [], 4);
    const moved = moveLyricEdge(items, 0, 3.25, 4);
    expect(moved.map(s => [s.beat, s.duration])).toEqual([[0, 3.25], [3.25, .75]]);
    const clipped = moveLyricEdge(moved, 0, 8, 4);
    expect(patternError(speech, { length: 4, syllables: clipped, notes })).toBeNull();
    const gap = moveLyricEdge([{ ...items[0], duration: 1 }, items[1]], 0, 1.25, 4);
    expect(gap[1]).toEqual(items[1]);
  });
  it('accepts natural English phrases, apostrophes, punctuation and manual boundaries', () => {
    const items = syllablesFromText("Daisy, I’m sing-ing! A bicycle.", [], 12);
    expect(lyricText(items)).toBe("Dai-sy I'm sing-ing A bi-cy-cle");
    expect(items.map(s => s.phonemes)).toEqual(['D EY', 'Z IY', '', 'S IH NG', 'IH NG', '', 'B AY', 'S IH', 'K AH L']);
    expect(syllablesFromText(lyricText(items), items, 12)).toEqual(items);
    expect(patternError(speech, { length: 12, syllables: items })).toBeNull();
  });
  it('plays the whole chorus with a two-note vowel and a three-voice ending', () => {
    const draft = patternDraft(speech, daisy);
    expect(patternError(speech, draft)).toBeNull();
    expect(draft.length).toBe(32 * 3);
    const lyrics = draft.syllables as SpeechSyllable[];
    expect(lyricText(lyrics)).toContain('bi-cy-cle built for two');
    const love = lyrics.find(s => s.text === 'love')!;
    const notes = sequenceNotes(draft);
    expect(notes.filter(n => n.beat >= love.beat && n.beat < love.beat + love.duration)).toHaveLength(2);
    expect(notes.filter(n => n.beat === lyrics.at(-1)!.beat)).toHaveLength(3);
    expect(lyrics.every(s => notes.some(n => n.beat <= s.beat && n.beat + n.duration > s.beat))).toBe(true);
  });
  it('launches, places, and copies speech only to compatible lanes', () => {
    const node = lane('a', speech), other = lane('b', speech), midi = lane('c');
    const song = doc(node, other, midi);
    const drag = { nodeId: 'a', patternId: 'name', slot: 0 };
    expect(sequencingLanes(song)).toHaveLength(3);
    expect(sceneActions([node], 0)).toEqual([{ nodeId: 'a', patternId: 'name', loop: true }]);
    expect(placeClipOperations(song, drag, 'a', 8)[0]).toMatchObject({ data: { clips: [{ beat: 8, length: 4 }] } });
    expect(dropSlotOperations(song, drag, 'b', 1, true)[1]).toMatchObject({ data: { slots: ['name', expect.any(String)] } });
    expect(() => dropSlotOperations(song, drag, 'c', 1, true)).toThrow();
  });
});
