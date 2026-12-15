import type { ArrangementClip } from './sequencing';

export function laneLabelWidth(width: number) {
  return width < 550 ? 104 : 150;
}

export function fitTimeline(beats: number, width: number) {
  return Math.max(1, width - laneLabelWidth(width)) / Math.max(1, beats);
}

// Scale limits follow the song length and viewport, so even the longest legal
// arrangement can fit. The upper limit only protects the browser's layout size.
export function timelineZoom(zoom: number, beats: number, width: number) {
  const fit = fitTimeline(beats, width);
  return Math.max(fit / 16, Math.min(Math.max(192, fit), 8_000_000 / beats, zoom));
}

export function zoomTimelineAt(zoom: number, next: number, scrollLeft: number, cursor: number, labelWidth = 150) {
  const x = Math.max(0, cursor - labelWidth);
  return Math.max(0, (scrollLeft + x) / zoom * next - x);
}

// Find a full, snapped opening without moving or splitting any existing clips.
export function nextClipGap(clips: ArrangementClip[], beat: number, length: number, snap: number) {
  const align = (value: number) => snap ? Math.ceil(value / snap - 1e-9) * snap : value;
  let at = align(Math.max(0, beat));
  for (const clip of [...clips].sort((a, b) => a.beat - b.beat)) {
    if (at + length <= clip.beat + 1e-9) break;
    if (at < clip.beat + clip.length) at = align(clip.beat + clip.length);
  }
  return at;
}
