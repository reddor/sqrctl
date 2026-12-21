import type { EngineDocument, EngineNode, Operation } from './types';
import { channelName } from './mixer';
import initialSpeech from '../presets/speech-pattern.json';
import type { SpeechSyllable } from './speech';
import { isPattern, patternDraft, type CurvePoint, type PatternNote } from './patterns';
import { nextClipGap } from './timeline';

export const BEATS_PER_BAR = 4;

export interface MusicalPattern extends Record<string, unknown> { id: string; name: string; length: number; loop?: boolean; notes?: PatternNote[]; syllables?: SpeechSyllable[]; points?: CurvePoint[]; interpolation?: string; asset?: string; startFrame?: number; endFrame?: number }
export interface ArrangementClip { id: string; pattern: string; beat: number; length: number; offset?: number; loop?: boolean; transpose?: number }
export interface PatternBank extends Record<string, unknown> { patterns: MusicalPattern[]; slots: (string | null)[]; clips: ArrangementClip[]; idle?: number[] }
export interface LaneAction { nodeId: string; action?: 'launch' | 'stop' | 'return'; patternId?: string; loop?: boolean }
export interface LanePlayback { mode?: number; patternId?: string | null; start?: number; loop?: boolean; queued?: LanePlayback }
export interface SequencingStatus { lanes: Record<string, LanePlayback>; take: { id: string; state: 'pending' | 'recording' | 'finishing' | 'ready'; mode: 'notes' | 'arrangement'; incomplete: boolean } | null }
export interface RecordedTake { id?: string; state?: string; incomplete?: boolean; operations?: Operation[]; notes?: PatternNote[]; start?: number; end?: number }
export interface RecordingTarget { nodeId: string; incarnation: string; patternId?: string; slot?: number; arrange?: boolean }
export function recordingOperations(document: EngineDocument, take: RecordedTake, target: RecordingTarget | null): Operation[] {
  if (!target) return take.operations ?? [];
  const node = document.nodes.find(n => n.id === target.nodeId && n.incarnation === target.incarnation);
  if (!node) throw new Error('The recorded sequencer was replaced. The take is retained.');
  if (!take.id || !take.notes?.length) return [];
  const data = structuredClone(bankFor(node));
  if (target.patternId) {
    const pattern = data.patterns.find(p => p.id === target.patternId);
    if (!pattern) throw new Error('The recorded pattern was removed. The take is retained.');
    const notes = take.notes.map(note => {
      const beat = note.beat % pattern.length;
      return { ...note, beat, duration: Math.min(note.duration, pattern.length - beat) };
    });
    if ((pattern.notes?.length ?? 0) + notes.length > 1024) throw new Error('This take would exceed 1024 notes. The take is retained; make room before inserting it.');
    pattern.notes = [...(pattern.notes ?? []), ...notes].sort((a, b) => a.beat - b.beat || a.note - b.note);
  } else {
    if (data.patterns.length >= 64) throw new Error('This lane already has 64 patterns. The take is retained.');
    const bars = Math.max(1, Math.ceil(((take.end ?? 0) - (take.start ?? 0) - 1e-9) / BEATS_PER_BAR));
    const length = bars * BEATS_PER_BAR;
    data.patterns.push({ id: take.id, name: `Recorded ${data.patterns.length + 1}`, length, loop: true, notes: take.notes });
    if (target.arrange) {
      // The first sample of a bar can be a fraction of a beat past the grid.
      const start = Math.round((take.start ?? 0) / BEATS_PER_BAR) * BEATS_PER_BAR;
      const beat = nextClipGap(data.clips, start, length, BEATS_PER_BAR);
      const clip = { id: musicalId(), pattern: take.id, beat, length, loop: true };
      validateClip(clip, data.clips, length);
      data.clips.push(clip);
      data.clips.sort((a, b) => a.beat - b.beat);
    } else {
      const slot = target.slot ?? (data.slots.indexOf(null) >= 0 ? data.slots.indexOf(null) : data.slots.length);
      if (slot < 0 || slot >= 128 || data.slots[slot]) throw new Error('The recording slot is no longer empty. The take is retained.');
      while (data.slots.length <= slot) data.slots.push(null);
      data.slots[slot] = take.id;
    }
  }
  return [{ op: 'node.data', id: node.id, data }];
}
export interface ClipSelection { nodeId: string; clipId: string }
export interface PatternDrag { nodeId: string; patternId: string; slot?: number; clipId?: string; grabBeat?: number; clips?: ClipSelection[] }
export const PATTERN_MIME = 'application/x-sqrctl-pattern';
export const musicalId = () => crypto.randomUUID();
export const isSequencingNode = (node: EngineNode) => isPattern(node.type) || node.type === 'sequencer.wave';
export function sequencingLanes(doc: EngineDocument) {
  // Resolve labels once for the lane headers, pattern library and slot controls.
  return doc.nodes.filter(isSequencingNode)
    .map(node => node.name.trim() ? node : { ...node, name: channelName(doc, node) })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id));
}
export function bankFor(node: EngineNode): PatternBank {
  if (Array.isArray(node.data.patterns)) return { ...node.data, patterns: node.data.patterns as MusicalPattern[], slots: (node.data.slots ?? []) as (string | null)[], clips: (node.data.clips ?? []) as ArrangementClip[] };
  if (node.type === 'sequencer.wave' || node.type === 'sequencer.speech') return { patterns: [], slots: [], clips: [] };
  const pattern = { ...patternDraft(node.type, node.data), id: 'pattern-1', name: 'Pattern 1' } as MusicalPattern;
  delete pattern.clips; delete pattern.songLength;
  return { patterns: [pattern], slots: [pattern.id], clips: [], ...(node.type === 'automation' ? { idle: pattern.points?.[0]?.values ?? [0] } : {}) };
}
export function newPattern(type: string, number = 1, width = 1): MusicalPattern {
  if (type === 'sequencer.speech') return { id: musicalId(), name: `Phrase ${number}`, length: 4, loop: true, mode: 'speak', notes: [], syllables: [] };
  return type === 'automation'
    ? { id: musicalId(), name: `Motion ${number}`, length: 4, loop: true, interpolation: 'linear', points: [{ beat: 0, values: Array(width).fill(0) }, { beat: 4, values: Array(width).fill(1) }] }
    : { id: musicalId(), name: `Pattern ${number}`, length: 4, loop: true, notes: [] };
}
export function initialBank(type: string): PatternBank {
  if (type === 'sequencer.speech') return { patterns: [structuredClone(initialSpeech)], slots: [initialSpeech.id], clips: [] };
  if (type !== 'automation') return { patterns: [], slots: [], clips: [] };
  const pattern = newPattern(type);
  return { patterns: [pattern], slots: [pattern.id], clips: [], idle: [0] };
}
const put = (node: EngineNode, data: PatternBank): Operation => ({ op: 'node.data', id: node.id, data });
export function deletePatternOperations(node: EngineNode, patternId: string): Operation[] {
  const bank = bankFor(node);
  if (!bank.patterns.some(p => p.id === patternId)) throw new Error('This pattern no longer exists.');
  return [put(node, { ...bank, patterns: bank.patterns.filter(p => p.id !== patternId),
    slots: bank.slots.map(id => id === patternId ? null : id), clips: bank.clips.filter(c => c.pattern !== patternId),
    ...(node.type === 'automation' ? { idle: bank.idle ?? bank.patterns[0]?.points?.[0]?.values ?? [0] } : {}) })];
}
export function liveSceneRows(nodes: EngineNode[], minimum = 8): number {
  const occupied = Math.max(0, ...nodes.map(n => bankFor(n).slots.reduce((last, id, i) => id ? i + 1 : last, 0)));
  return Math.min(128, Math.max(minimum, occupied + 2));
}
export function sceneActions(nodes: EngineNode[], row: number): LaneAction[] {
  return nodes.map(node => {
    const bank = bankFor(node), pattern = bank.patterns.find(p => p.id === bank.slots[row]);
    return pattern ? { nodeId: node.id, patternId: pattern.id, loop: pattern.loop ?? true }
      : { nodeId: node.id, action: 'stop' };
  });
}
// IDs are local to a bank. Reuse identical content when returning to a lane,
// but keep independently edited versions separate, including ID collisions.
export function importPattern(bank: PatternBank, pattern: MusicalPattern): string {
  const canonical = (value: unknown): string => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
  const content = ({ id: _id, ...rest }: MusicalPattern) => canonical(rest);
  const key = content(pattern);
  const match = bank.patterns.find(p => p.id === pattern.id && content(p) === key)
    ?? bank.patterns.find(p => content(p) === key);
  if (match) return match.id;
  if (bank.patterns.length >= 64) throw new Error('This lane already has 64 patterns. Remove an unused pattern first.');
  const id = bank.patterns.some(p => p.id === pattern.id) ? musicalId() : pattern.id;
  bank.patterns.push({ ...structuredClone(pattern), id });
  return id;
}
export function clipDropBeat(cursorBeat: number, grabBeat = 0, snap = 1): number {
  const beat = cursorBeat - grabBeat;
  return Math.max(0, snap > 0 ? Math.round(beat / snap) * snap : beat);
}
export function validateClip(clip: ArrangementClip, others: ArrangementClip[], patternLength: number) {
  if (![clip.beat, clip.length, clip.offset ?? 0, clip.transpose ?? 0].every(Number.isFinite) || clip.beat < 0 || clip.length <= 0 || clip.beat + clip.length > 1e6) throw new Error('Enter a valid clip position and length (within 1,000,000 beats).');
  if ((clip.offset ?? 0) < 0 || (clip.offset ?? 0) >= patternLength) throw new Error('Offset must be within the source pattern.');
  if (!Number.isInteger(clip.transpose ?? 0) || Math.abs(clip.transpose ?? 0) > 127) throw new Error('Transpose must be a whole number between -127 and 127.');
  if (others.length >= 256) throw new Error('This lane already has 256 clips.');
  if (others.some(c => clip.beat < c.beat + c.length - 1e-9 && clip.beat + clip.length > c.beat + 1e-9)) throw new Error('Clips cannot overlap in one lane. Drop into an empty interval.');
}
export function clipDropPreview(doc: EngineDocument, drag: PatternDrag, targetId: string, beat: number, copy = false): ArrangementClip {
  const { source, target, from, to, pattern } = sources(doc, drag, targetId);
  const original = drag.clipId ? from.clips.find(c => c.id === drag.clipId) : undefined;
  if (drag.clipId && !original) throw new Error('The dragged clip no longer exists.');
  const clip = { ...(original ?? { id: '', pattern: pattern.id, length: pattern.length, offset: 0, loop: pattern.loop ?? true }), beat: Math.max(0, beat) };
  validateClip(clip, to.clips.filter(c => !(source.id === target.id && original && !copy && c.id === original.id)), pattern.length);
  return clip;
}
export function updateClipOperations(node: EngineNode, clipId: string, changes: Partial<ArrangementClip>): Operation[] {
  const data = bankFor(node), clip = data.clips.find(c => c.id === clipId);
  if (!clip) throw new Error('This clip no longer exists.');
  const next = { ...clip, ...changes };
  const pattern = data.patterns.find(p => p.id === next.pattern);
  if (!pattern) throw new Error('The source pattern no longer exists.');
  validateClip(next, data.clips.filter(c => c.id !== clipId), pattern.length);
  return [put(node, { ...data, clips: data.clips.map(c => c.id === clipId ? next : c).sort((a, b) => a.beat - b.beat) })];
}
export function trimClip(clip: ArrangementClip, edge: 'start' | 'end', cursorBeat: number, snap: number, patternLength: number, others: ArrangementClip[]): ArrangementClip {
  const at = clipDropBeat(cursorBeat, 0, snap), end = clip.beat + clip.length, minimumLength = Math.min(.015625, clip.length, patternLength);
  if (edge === 'end') {
    const next = Math.min(1e6, ...others.filter(c => c.id !== clip.id && c.beat >= end - 1e-9).map(c => c.beat));
    return { ...clip, length: Math.max(minimumLength, Math.min(next, at) - clip.beat) };
  }
  const previous = Math.max(0, ...others.filter(c => c.id !== clip.id && c.beat + c.length <= clip.beat + 1e-9).map(c => c.beat + c.length));
  const minimum = clip.loop === false ? Math.max(previous, clip.beat - (clip.offset ?? 0)) : previous;
  const maximum = clip.loop === false ? Math.min(end, clip.beat + patternLength - (clip.offset ?? 0)) : end;
  const beat = Math.max(minimum, Math.min(maximum - minimumLength, at));
  const offset = (clip.offset ?? 0) + beat - clip.beat;
  return { ...clip, beat, length: end - beat, offset: clip.loop === false ? Math.max(0, offset) : ((offset % patternLength) + patternLength) % patternLength };
}
function sources(doc: EngineDocument, drag: PatternDrag, targetId: string, cloneBanks = true) {
  const source = doc.nodes.find(n => n.id === drag.nodeId), target = doc.nodes.find(n => n.id === targetId);
  if (!source || !target || !isSequencingNode(source) || source.type !== target.type) throw new Error('Drop onto a lane of the same type.');
  const read = (node: EngineNode) => cloneBanks ? structuredClone(bankFor(node)) : bankFor(node);
  const from = read(source), to = source.id === target.id ? from : read(target);
  const pattern = from.patterns.find(p => p.id === drag.patternId);
  if (!pattern) throw new Error('The dragged pattern no longer exists.');
  if (source.type === 'automation' && pattern.points?.[0]?.values.length !== (to.patterns[0]?.points?.[0]?.values.length ?? to.idle?.length ?? 1)) throw new Error('Automation lanes must have matching channel widths.');
  return { source, target, from, to, pattern };
}
export function copyPattern(bank: PatternBank, pattern: MusicalPattern) {
  if (bank.patterns.length >= 64) throw new Error('This lane already has 64 patterns. Remove an unused pattern first.');
  const id = musicalId();
  // The engine limits names to 128 UTF-8 bytes, including the suffix.
  const name = pattern.name ?? pattern.id, suffix = ' copy';
  const { read } = new TextEncoder().encodeInto(name, new Uint8Array(128 - suffix.length));
  bank.patterns.push({ ...structuredClone(pattern), id, name: name.slice(0, read) + suffix });
  return id;
}
export function dropSlotOperations(doc: EngineDocument, drag: PatternDrag, targetId: string, slot: number, copy = false): Operation[] {
  const { source, target, from, to, pattern } = sources(doc, drag, targetId);
  if (slot < 0 || slot >= 128) throw new Error('Live supports up to 128 scenes.');
  const id = copy ? copyPattern(to, pattern) : source.id === target.id ? pattern.id : importPattern(to, pattern);
  while (to.slots.length <= slot) to.slots.push(null);
  const replaced = to.slots[slot];
  to.slots[slot] = id;
  if (!copy && drag.slot !== undefined && !(source.id === target.id && drag.slot === slot)) from.slots[drag.slot] = source.id === target.id ? replaced : null;
  return source.id === target.id ? [put(target, to)] : [put(source, from), put(target, to)];
}
export function placeClipOperations(doc: EngineDocument, drag: PatternDrag, targetId: string, beat: number, copy = false): Operation[] {
  clipDropPreview(doc, drag, targetId, beat, copy);
  const { source, target, from, to, pattern } = sources(doc, drag, targetId);
  const original = drag.clipId ? from.clips.find(c => c.id === drag.clipId) : undefined;
  if (drag.clipId && !original) throw new Error('The dragged clip no longer exists.');
  let id = pattern.id;
  if (source.id !== target.id) id = importPattern(to, pattern);
  if (original && !copy) from.clips = from.clips.filter(c => c.id !== original.id);
  if (source.id === target.id) to.clips = from.clips;
  const clip: ArrangementClip = { ...(original ?? { length: pattern.length, offset: 0, loop: pattern.loop ?? true }), id: original && !copy && !to.clips.some(c => c.id === original.id) ? original.id : musicalId(), pattern: id, beat: Math.max(0, beat) };
  to.clips.push(clip); to.clips.sort((a, b) => a.beat - b.beat);
  return source.id === target.id ? [put(target, to)] : [put(source, from), put(target, to)];
}

// Validate the final banks together: adjacent selected clips may move through
// each other's old positions, but a collision rejects the entire gesture.
export function placeClipSelection(doc: EngineDocument, selection: ClipSelection[], anchor: ClipSelection, targetId: string, beat: number, copy = false) {
  const lanes = sequencingLanes(doc);
  const entries = selection.filter((item, i) => selection.findIndex(s => s.nodeId === item.nodeId && s.clipId === item.clipId) === i).map(item => {
    const node = lanes.find(n => n.id === item.nodeId), clip = node && bankFor(node).clips.find(c => c.id === item.clipId);
    if (!node || !clip) throw new Error('A selected clip no longer exists.');
    return { node, clip };
  });
  const origin = entries.find(e => e.node.id === anchor.nodeId && e.clip.id === anchor.clipId);
  const targetIndex = lanes.findIndex(n => n.id === targetId);
  if (!origin || targetIndex < 0) throw new Error('Select an arrangement clip first.');
  const laneDelta = targetIndex - lanes.indexOf(origin.node);
  const delta = Math.max(beat - origin.clip.beat, -Math.min(...entries.map(e => e.clip.beat)));
  const banks = new Map<string, PatternBank>();
  const bank = (node: EngineNode) => {
    if (!banks.has(node.id)) banks.set(node.id, structuredClone(bankFor(node)));
    return banks.get(node.id)!;
  };
  if (!copy) for (const { node, clip } of entries) bank(node).clips = bank(node).clips.filter(c => c.id !== clip.id);
  const placed = entries.map(({ node, clip }) => {
    const target = lanes[lanes.indexOf(node) + laneDelta];
    if (!target) throw new Error('Keep the selected clips within the available lanes.');
    const { pattern } = sources(doc, { nodeId: node.id, patternId: clip.pattern }, target.id, false);
    const to = bank(target), patternId = node.id === target.id ? pattern.id : importPattern(to, pattern);
    const next = { ...clip, id: copy || to.clips.some(c => c.id === clip.id) ? musicalId() : clip.id, pattern: patternId, beat: clip.beat + delta };
    validateClip(next, to.clips, pattern.length);
    to.clips.push(next);
    return { nodeId: target.id, clip: next };
  });
  const operations: Operation[] = [...banks].map(([id, data]) => ({ op: 'node.data', id, data: { ...data, clips: data.clips.sort((a, b) => a.beat - b.beat) } }));
  return { operations, selection: placed.map(({ nodeId, clip }) => ({ nodeId, clipId: clip.id })), placed };
}

export function deleteClipSelection(doc: EngineDocument, selection: ClipSelection[]): Operation[] {
  return doc.nodes.filter(n => selection.some(s => s.nodeId === n.id)).map(node => {
    const bank = bankFor(node);
    return put(node, { ...bank, clips: bank.clips.filter(c => !selection.some(s => s.nodeId === node.id && s.clipId === c.id)) });
  });
}

export function editPatternOperations(node: EngineNode, pattern: MusicalPattern): Operation[] {
  const bank = bankFor(node);
  if (!bank.patterns.some(p => p.id === pattern.id)) throw new Error('This pattern no longer exists.');
  const next = { ...bank, patterns: bank.patterns.map(p => p.id === pattern.id ? pattern : p) };
  if (node.type === 'automation') {
    const width = pattern.points![0].values.length;
    const resize = (values: number[]) => Array.from({ length: width }, (_, i) => values[i % values.length]);
    next.idle = resize(bank.idle ?? [0]);
    next.patterns = next.patterns.map(p => ({ ...p, points: p.points!.map(point => ({ ...point, values: resize(point.values) })) }));
  }
  return [put(node, next)];
}
