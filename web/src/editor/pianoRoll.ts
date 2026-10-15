import { clamp, MAX_NOTE_BEAT, snapBeat, type PatternNote } from './patterns';

export const MAX_PATTERN_NOTES = 1024;
export const selectedNotes = (notes: PatternNote[], indices: number[]) => indices.filter(i => !!notes[i]).map(i => notes[i]);

// Clamp one shared delta so chords keep their intervals and timing at edges.
export function moveNotes(notes: PatternNote[], indices: number[], beats: number, semitones: number, _length: number, copy = false): PatternNote[] {
  const selected = selectedNotes(notes, indices);
  if (!selected.length) return notes;
  if (copy && notes.length + selected.length > MAX_PATTERN_NOTES) throw new Error('Patterns support up to 1024 notes.');
  const delta = clamp(beats, -Math.min(...selected.map(n => n.beat)), Math.max(0, MAX_NOTE_BEAT - Math.max(...selected.map(n => n.beat + n.duration))));
  const pitch = clamp(Math.round(semitones), -Math.min(...selected.map(n => n.note)), 127 - Math.max(...selected.map(n => n.note)));
  const moved = selected.map(n => ({ ...n, beat: n.beat + delta, note: n.note + pitch }));
  if (copy) return [...notes, ...moved];
  const replacements = new Map(indices.filter(i => !!notes[i]).map((i, j) => [i, moved[j]]));
  return notes.map((n, i) => replacements.get(i) ?? n);
}

export function resizeNotes(notes: PatternNote[], indices: number[], beats: number, _length: number): PatternNote[] {
  const selected = selectedNotes(notes, indices);
  if (!selected.length) return notes;
  const delta = clamp(beats, .000001 - Math.min(...selected.map(n => n.duration)), Math.max(0, Math.min(...selected.map(n => MAX_NOTE_BEAT - n.beat - n.duration))));
  const targets = new Set(indices);
  return notes.map((n, i) => targets.has(i) ? { ...n, duration: n.duration + delta } : n);
}

export function notesInBox(notes: PatternNote[], beatA: number, beatB: number, pitchA: number, pitchB: number): number[] {
  const lowBeat = Math.min(beatA, beatB), highBeat = Math.max(beatA, beatB);
  const lowPitch = Math.min(pitchA, pitchB), highPitch = Math.max(pitchA, pitchB);
  return notes.flatMap((n, i) => n.beat < highBeat && n.beat + n.duration > lowBeat && n.note + .5 > lowPitch && n.note - .5 < highPitch ? [i] : []);
}

export function pasteNotes(notes: PatternNote[], copied: PatternNote[], beat: number, _length: number): PatternNote[] {
  if (!copied.length) return notes;
  if (notes.length + copied.length > MAX_PATTERN_NOTES) throw new Error('Patterns support up to 1024 notes.');
  const first = Math.min(...copied.map(n => n.beat)), end = Math.max(...copied.map(n => n.beat + n.duration));
  if (!Number.isFinite(beat) || beat < 0 || beat + end - first > MAX_NOTE_BEAT + 1e-10) throw new Error('Notes must stay within 65,536 beats.');
  return [...notes, ...copied.map(n => ({ ...n, beat: beat + n.beat - first }))];
}

export function changeVelocities(notes: PatternNote[], indices: number[], delta: number): PatternNote[] {
  const selected = selectedNotes(notes, indices);
  if (!selected.length) return notes;
  const bounded = clamp(Math.round(delta), 1 - Math.min(...selected.map(n => n.velocity)), 127 - Math.max(...selected.map(n => n.velocity)));
  const targets = new Set(indices);
  return notes.map((n, i) => targets.has(i) ? { ...n, velocity: n.velocity + bounded } : n);
}

export function quantizeNotes(notes: PatternNote[], indices: number[], grid: number, durations = false): PatternNote[] {
  if (!Number.isFinite(grid) || grid <= 0) return notes;
  const targets = new Set(indices);
  return notes.map((n, i) => {
    if (!targets.has(i)) return n;
    const duration = durations ? Math.max(grid, snapBeat(n.duration, grid)) : n.duration;
    return { ...n, beat: clamp(snapBeat(n.beat, grid), 0, MAX_NOTE_BEAT - duration), duration };
  });
}

export function repeatPattern(notes: PatternNote[], length: number): PatternNote[] {
  if (length * 2 > MAX_NOTE_BEAT) throw new Error('Pattern length cannot exceed 65,536 beats.');
  const active = notes.filter(n => n.beat < length);
  if (notes.length + active.length > MAX_PATTERN_NOTES) throw new Error('Patterns support up to 1024 notes.');
  return [...notes, ...active.map(n => ({ ...n, beat: n.beat + length, duration: Math.min(n.duration, length - n.beat) }))];
}
