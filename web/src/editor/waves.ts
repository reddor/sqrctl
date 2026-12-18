import type { SampleInfo } from '../core/transport';
import { EDITOR_METADATA_KEY, type EngineDocument, type NodeTypeDescriptor, type Operation } from './types';
import { freshId } from './actions';
import { layoutDocument } from './layout';
import { bankFor, initialBank, musicalId, validateClip, type ArrangementClip, type MusicalPattern, type PatternBank } from './sequencing';

export interface WaveTarget { nodeId?: string; beat?: number; slot?: number }
export interface WaveSelection extends WaveTarget { nodeId: string; patternId?: string; clipId?: string }
export function waveTempo(doc: EngineDocument, tempo?: number | null) {
  return doc.connections.some(c => c.to === 'master' && c.input === 'bpm')
    ? tempo ?? 120 : doc.nodes.find(n => n.id === 'master')?.parameters.bpm?.[0] ?? 120;
}

export function waveImport(doc: EngineDocument, types: Map<string, NodeTypeDescriptor>, target: WaveTarget,
  source?: { info: SampleInfo; name: string; tempo: number }) {
  const node = doc.nodes.find(n => n.id === target.nodeId && n.type === 'sequencer.wave');
  if (target.nodeId && !node) throw new Error('Wave lane no longer exists.');
  const id = node?.id ?? freshId();
  const data = node ? structuredClone(bankFor(node)) : initialBank('sequencer.wave');
  const selection: WaveSelection = { nodeId: id };
  if (source) {
    if (data.patterns.length >= 64) throw new Error('This lane already has 64 patterns.');
    const { info, name, tempo } = source;
    const pattern: MusicalPattern = { id: musicalId(), name: Array.from(name.replace(/\.wav$/i, '')).slice(0, 32).join('') || 'Wave',
      asset: info.id, startFrame: 0, endFrame: info.frames, length: info.frames / info.rate * tempo / 60, loop: true };
    data.patterns.push(pattern);
    selection.patternId = pattern.id;
    const empty = data.slots.indexOf(null);
    const slot = target.slot ?? (empty < 0 ? data.slots.length : empty);
    if (slot < 128) {
      while (data.slots.length <= slot) data.slots.push(null);
      data.slots[slot] = pattern.id;
      selection.slot = slot;
    } else if (target.slot !== undefined) throw new Error('This lane already has 128 slots.');
    if (target.beat !== undefined) {
      const clip = { id: musicalId(), pattern: pattern.id, beat: target.beat, length: pattern.length, offset: 0, loop: true };
      validateClip(clip, data.clips, pattern.length);
      data.clips.push(clip);
      data.clips.sort((a, b) => a.beat - b.beat);
      selection.clipId = clip.id;
    }
  }
  const operations: Operation[] = [];
  if (node) operations.push({ op: 'node.data', id, data });
  else {
    const layout = layoutDocument(doc, types);
    const y = Math.max(0, ...doc.nodes.filter(n => n.parent === 'root').map(n => {
      const r = layout.get(n.id)!;
      return r.y + r.height;
    })) + 64;
    const name = data.patterns[0]?.name ?? 'Wave ' + (1 + doc.nodes.filter(n => n.type === 'sequencer.wave').length);
    const channel = freshId();
    operations.push({ op: 'node.create', id, type: 'sequencer.wave', parent: 'root', name, data,
      metadata: { [EDITOR_METADATA_KEY]: { position: [0, y] } } },
      { op: 'node.create', id: channel, type: 'mixer.channel', parent: 'root', name, data: { target: 'mixer-sum' },
        metadata: { [EDITOR_METADATA_KEY]: { position: [400, y] } } },
      { op: 'connect', from: id, output: 'out', to: channel, input: 'in' });
  }
  return { operations, selection };
}

// Linked placements keep their timeline edges and first source frame when retimed.
export function editWave(bank: PatternBank, pattern: MusicalPattern): PatternBank {
  const before = bank.patterns.find(p => p.id === pattern.id);
  if (!before) throw new Error('This Wave pattern no longer exists.');
  if (!(pattern.length > 0 && pattern.length <= 1e6)) throw new Error('Enter a positive length in beats.');
  return { ...bank, patterns: bank.patterns.map(p => p === before ? pattern : p),
    clips: bank.clips.map(c => c.pattern === pattern.id && c.offset && before.length !== pattern.length
      ? { ...c, offset: c.offset / before.length * pattern.length } : c) };
}

export function splitWave(bank: PatternBank, clip: ArrangementClip, at: number): PatternBank {
  const pattern = bank.patterns.find(p => p.id === clip.pattern);
  if (!pattern || !(at > clip.beat && at < clip.beat + clip.length))
    throw new Error('Place the playhead inside the clip to split it.');
  if (bank.clips.length >= 256) throw new Error('This lane already has 256 clips.');
  const left = { ...clip, length: at - clip.beat };
  const phase = (clip.offset ?? 0) + left.length;
  if (clip.loop === false && phase >= pattern.length)
    throw new Error('The one-shot ends before the split point.');
  const right = { ...clip, id: musicalId(), beat: at, length: clip.beat + clip.length - at, offset: phase % pattern.length };
  return { ...bank, clips: bank.clips.flatMap(c => c.id === clip.id ? [left, right] : [c]) };
}
