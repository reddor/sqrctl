import { legacyNotes, speechError, type SpeechSyllable } from './speech';

export interface CurvePoint { beat: number; values: number[] }
export interface PatternNote { beat: number; duration: number; note: number; velocity: number; channel: number }
export const MAX_NOTE_BEAT = 65536;
export const isPattern = (type: string) => type === 'automation' || type === 'sequencer' || type === 'sequencer.speech';
export const patternLoops = (type: string, data: Record<string, unknown>) => Boolean(data.loop ?? (type === 'sequencer' && data.clips === undefined));
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const snapBeat = (beat: number, snap: number) => snap > 0 ? Math.round(beat / snap) * snap : beat;
export const noteName = (note: number) => `${['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][((note % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`;
export function sequenceLength(data: Record<string, unknown>): number {
  const notes = data.notes as (number | PatternNote)[];
  return notes?.length && typeof notes[0] === 'number' ? notes.length * Number(data.beatsPerStep ?? .25) : Number(data.length ?? 4);
}
export function sequenceNotes(data: Record<string, unknown>): PatternNote[] {
  if (data.notes === undefined && Array.isArray(data.syllables)) return legacyNotes(data.syllables);
  const notes = (data.notes ?? []) as (number | Partial<PatternNote>)[];
  const step = Number(data.beatsPerStep ?? .25), gate = Number(data.gate ?? .5);
  return notes.flatMap((n, i) => typeof n === 'number'
    ? n < 0 ? [] : [{ beat: i * step, duration: step * gate, note: n, velocity: Number(data.velocity ?? 100), channel: Number(data.channel ?? 0) }]
    : [{ beat: Number(n.beat), duration: Number(n.duration), note: Number(n.note), velocity: Number(n.velocity ?? data.velocity ?? 100), channel: Number(n.channel ?? data.channel ?? 0) }]);
}
export function patternDraft(type: string, data: Record<string, unknown>): Record<string, unknown> {
  if (type === 'sequencer.speech') {
    const syllables = (data.syllables as SpeechSyllable[]).map(({ note: _note, velocity: _velocity, ...s }) => s);
    return { ...structuredClone(data), syllables, notes: sequenceNotes(data) };
  }
  return type === 'sequencer' ? { ...structuredClone(data), length: sequenceLength(data), notes: sequenceNotes(data) } : structuredClone(data);
}
export function curveValue(points: CurvePoint[], beat: number, linear: boolean): number[] {
  let before = 0;
  for (let i = 1; i < points.length && points[i].beat <= beat; i++) before = i;
  const a = points[before], b = points[Math.min(points.length - 1, before + 1)];
  const t = linear && b.beat > a.beat ? clamp((beat - a.beat) / (b.beat - a.beat), 0, 1) : 0;
  return a.values.map((v, c) => v + (b.values[c] - v) * t);
}
export function moveCurvePoint(points: CurvePoint[], index: number, beat: number, value: number, channel: number, length: number): CurvePoint[] {
  return points.map((p, i) => i !== index ? p : { beat: i === 0 ? 0 : clamp(beat, points[i - 1].beat + 1e-6, (points[i + 1]?.beat ?? length + 1e-6) - 1e-6), values: p.values.map((v, c) => c === channel ? value : v) });
}
export function movePatternNote(note: PatternNote, beat: number, pitch: number, _length: number): PatternNote {
  return { ...note, beat: clamp(beat, 0, MAX_NOTE_BEAT - note.duration), note: clamp(Math.round(pitch), 0, 127) };
}
export function patternError(type: string, data: Record<string, unknown>): string | null {
  const length = Number(data.length);
  if (!Number.isFinite(length) || length < (type === 'automation' ? .001 : .015625) || length > (type === 'automation' ? 1e6 : 65536)) return 'Enter a valid pattern length.';
  if (type === 'sequencer.speech') {
    if (data.mode !== undefined && data.mode !== 'speak' && data.mode !== 'sing') return 'Choose Speak or Sing.';
    if (data.vibrato !== undefined && (typeof data.vibrato !== 'number' || !Number.isFinite(data.vibrato) || data.vibrato < 0 || data.vibrato > 1)) return 'Vibrato must be between 0 and 1.';
    const error = speechError(data.syllables as SpeechSyllable[], length);
    if (error || data.notes === undefined) return error;
    if (!Array.isArray(data.notes) || data.notes.some(n => !n || typeof n !== 'object')) return 'Speech needs piano roll notes.';
  }
  if (type === 'automation') {
    const points = data.points as CurvePoint[];
    if (!points.length || points.length > 4096 || points[0].beat !== 0) return 'The curve needs 1–4096 points, beginning at beat zero.';
    const width = points[0].values.length;
    if (!width || width > 32) return 'Choose 1–32 output channels.';
    if (points.some((p, i) => !Number.isFinite(p.beat) || p.beat < 0 || p.beat > length || (i > 0 && p.beat <= points[i - 1].beat) || p.values.length !== width || p.values.some((v) => !Number.isFinite(v) || Math.abs(v) > 1e9))) return 'Points must be in order, within the length, with finite values for every channel.';
  } else {
    const notes = type === 'sequencer.speech' ? sequenceNotes(data) : data.notes as PatternNote[];
    if (notes.length > 1024) return 'Patterns support up to 1024 notes.';
    if (notes.some((n) => !Number.isFinite(n.beat) || !Number.isFinite(n.duration) || n.beat < 0 || n.duration <= 0 || n.beat + n.duration > MAX_NOTE_BEAT + 1e-10 || !Number.isInteger(n.note) || n.note < 0 || n.note > 127 || !Number.isInteger(n.velocity) || n.velocity < 1 || n.velocity > 127 || !Number.isInteger(n.channel) || n.channel < 0 || n.channel > 15)) return 'Notes need valid pitch, velocity and channel, and timing within 65,536 beats.';
  }
  return null;
}
