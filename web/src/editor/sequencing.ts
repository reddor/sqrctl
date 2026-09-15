import type { EngineDocument, EngineNode, Operation } from './types';
import { patternDraft, type CurvePoint, type PatternNote } from './patterns';

export interface MusicalPattern extends Record<string, unknown> { id: string; name: string; length: number; loop?: boolean; notes?: PatternNote[]; points?: CurvePoint[]; interpolation?: string }
export interface ArrangementClip { id: string; pattern: string; beat: number; length: number; offset?: number; loop?: boolean; transpose?: number }
export interface PatternBank extends Record<string, unknown> { patterns: MusicalPattern[]; slots: (string | null)[]; clips: ArrangementClip[]; idle?: number[] }
export interface LaneAction { nodeId: string; action?: 'launch' | 'stop' | 'return'; patternId?: string; loop?: boolean }
export interface LanePlayback { mode?: number; patternId?: string | null; start?: number; loop?: boolean; queued?: LanePlayback }
export interface SequencingStatus { lanes: Record<string, LanePlayback>; take: { id: string; state: 'pending' | 'recording' | 'finishing' | 'ready'; mode: 'notes' | 'arrangement'; incomplete: boolean } | null }
export interface RecordedTake { id?: string; state?: string; incomplete?: boolean; operations?: Operation[] }
export interface PatternDrag { nodeId: string; patternId: string; slot?: number; clipId?: string }
export const PATTERN_MIME = 'application/x-sqrctl-pattern';
export const musicalId = () => crypto.randomUUID();
export const isSequencingNode = (node: EngineNode) => node.type === 'sequencer' || node.type === 'automation';
export function bankFor(node: EngineNode): PatternBank {
  if (Array.isArray(node.data.patterns)) return { ...node.data, patterns: node.data.patterns as MusicalPattern[], slots: (node.data.slots ?? []) as (string | null)[], clips: (node.data.clips ?? []) as ArrangementClip[] };
  const pattern = { ...patternDraft(node.type, node.data), id: 'pattern-1', name: 'Pattern 1' } as MusicalPattern;
  delete pattern.clips; delete pattern.songLength;
  return { patterns: [pattern], slots: [pattern.id], clips: [], ...(node.type === 'automation' ? { idle: pattern.points?.[0]?.values ?? [0] } : {}) };
}
export function newPattern(type: string, number = 1, width = 1): MusicalPattern {
  return type === 'automation'
    ? { id: musicalId(), name: `Motion ${number}`, length: 4, loop: true, interpolation: 'linear', points: [{ beat: 0, values: Array(width).fill(0) }, { beat: 4, values: Array(width).fill(1) }] }
    : { id: musicalId(), name: `Pattern ${number}`, length: 4, loop: true, notes: [] };
}
export function initialBank(type: string): PatternBank {
  const pattern = newPattern(type);
  if (type === 'sequencer') pattern.notes = [60, 64, 67, 72].map((note, i) => ({ beat: i, duration: .7, note, velocity: 100, channel: 0 }));
  return { patterns: [pattern], slots: [pattern.id], clips: [], ...(type === 'automation' ? { idle: [0] } : {}) };
}
const put = (node: EngineNode, data: PatternBank): Operation => ({ op: 'node.data', id: node.id, data });
function sources(doc: EngineDocument, drag: PatternDrag, targetId: string) {
  const source = doc.nodes.find(n => n.id === drag.nodeId), target = doc.nodes.find(n => n.id === targetId);
  if (!source || !target || !isSequencingNode(source) || source.type !== target.type) throw new Error('Drop onto a lane of the same type.');
  const from = structuredClone(bankFor(source)), to = source.id === target.id ? from : structuredClone(bankFor(target));
  const pattern = from.patterns.find(p => p.id === drag.patternId);
  if (!pattern) throw new Error('The dragged pattern no longer exists.');
  if (source.type === 'automation' && pattern.points?.[0]?.values.length !== to.patterns[0].points?.[0]?.values.length) throw new Error('Automation lanes must have matching channel widths.');
  return { source, target, from, to, pattern };
}
export function dropSlotOperations(doc: EngineDocument, drag: PatternDrag, targetId: string, slot: number, copy = false): Operation[] {
  const { source, target, from, to, pattern } = sources(doc, drag, targetId);
  if (slot < 0 || slot >= 128) throw new Error('Live supports up to 128 scenes.');
  let id = pattern.id;
  if (source.id !== target.id) { id = musicalId(); to.patterns.push({ ...structuredClone(pattern), id }); }
  while (to.slots.length <= slot) to.slots.push(null);
  const replaced = to.slots[slot];
  to.slots[slot] = id;
  if (!copy && drag.slot !== undefined && !(source.id === target.id && drag.slot === slot)) from.slots[drag.slot] = source.id === target.id ? replaced : null;
  return source.id === target.id ? [put(target, to)] : [put(source, from), put(target, to)];
}
export function placeClipOperations(doc: EngineDocument, drag: PatternDrag, targetId: string, beat: number, copy = false): Operation[] {
  const { source, target, from, to, pattern } = sources(doc, drag, targetId);
  const original = drag.clipId ? from.clips.find(c => c.id === drag.clipId) : undefined;
  if (drag.clipId && !original) throw new Error('The dragged clip no longer exists.');
  let id = pattern.id;
  if (source.id !== target.id) { id = musicalId(); to.patterns.push({ ...structuredClone(pattern), id }); }
  if (original && !copy) from.clips = from.clips.filter(c => c.id !== original.id);
  if (source.id === target.id) to.clips = from.clips;
  const clip: ArrangementClip = { ...(original ?? { length: pattern.length, offset: 0, loop: pattern.loop ?? true }), id: original && !copy ? original.id : musicalId(), pattern: id, beat: Math.max(0, beat) };
  if (to.clips.some(c => clip.beat < c.beat + c.length - 1e-9 && clip.beat + clip.length > c.beat + 1e-9)) throw new Error('Clips cannot overlap in one lane. Drop into an empty interval.');
  to.clips.push(clip); to.clips.sort((a, b) => a.beat - b.beat);
  return source.id === target.id ? [put(target, to)] : [put(source, from), put(target, to)];
}
