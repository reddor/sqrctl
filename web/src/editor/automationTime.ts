import { clamp, snapBeat } from './patterns';
import type { ArrangementClip } from './sequencing';

// Canvas coordinates count from the left edge of the clip. Snap in song time
// before converting back to a source point, even when the offset is off-grid.
export function automationTime(at: number, snap: number, length: number, clip?: ArrangementClip, dragCycle?: number) {
  const start = clip?.beat ?? 0, offset = clip?.offset ?? 0, span = clip?.length ?? length;
  const elapsed = clamp(snapBeat(start + at, snap) - start, 0, span);
  const source = elapsed + offset;
  const cycles = clip && clip.loop !== false ? Math.ceil((span + offset) / length) : 1;
  const cycle = dragCycle ?? Math.min(cycles - 1, Math.floor(source / length));
  const beat = clamp(source - cycle * length, 0, length);
  return { beat, cycle, elapsed: cycle * length + beat - offset };
}
