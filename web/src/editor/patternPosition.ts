import { patternLoops, sequenceLength } from './patterns';
import { bankFor } from './sequencing';
import type { EngineNode, StatusResult } from './types';

type Clock = Pick<StatusResult, 'beat' | 'playing' | 'sequencing'>;

// Use the committed pattern, so unsynced edits to the length don't move the playhead.
export function patternPosition(node: EngineNode, patternId: string | null | undefined, clock: Clock | null) {
  if (!clock?.playing || clock.beat == null || clock.beat < 0) return null;
  const { beat } = clock;
  const lane = clock.sequencing?.lanes[node.id];
  if (lane?.mode === 2) return null;
  if (Array.isArray(node.data.patterns)) {
    const bank = bankFor(node), pattern = bank.patterns.find(p => p.id === patternId);
    if (!pattern) return null;
    let local: number, loop: boolean;
    if (lane?.mode === 1) {
      if (lane.patternId !== patternId || lane.start == null || beat < lane.start) return null;
      local = beat - lane.start;
      loop = lane.loop ?? pattern.loop ?? true;
    } else {
      const clip = bank.clips.find(c => c.pattern === patternId && beat >= c.beat && beat < c.beat + c.length);
      if (!clip) return null;
      local = beat - clip.beat + (clip.offset ?? 0);
      loop = clip.loop !== false;
    }
    if (loop) return local % pattern.length;
    return local < pattern.length ? local : null;
  }

  // Original single-pattern nodes can repeat their entire list of placements.
  const data = node.data, length = node.type === 'sequencer' ? sequenceLength(data) : Number(data.length);
  const loop = patternLoops(node.type, data);
  const clips = data.clips as { beat: number; repeats?: number }[] | undefined;
  if (!clips && data.songLength == null) return loop ? beat % length : beat < length ? beat : null;
  const placements = clips ?? [{ beat: 0 }];
  const end = (c: { beat: number; repeats?: number }) => c.beat + (c.repeats ?? 1) * length;
  const songLength = Number(data.songLength ?? Math.max(...placements.map(end)));
  const at = loop ? beat % songLength : beat;
  const placement = placements.find(c => at >= c.beat && at < end(c));
  return placement ? (at - placement.beat) % length : null;
}
