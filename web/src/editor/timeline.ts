// Scale limits follow the song length and viewport, so even the longest legal
// arrangement can fit. The upper limit only protects the browser's layout size.
export function timelineZoom(zoom: number, beats: number, width: number) {
  const fit = Math.max(1, width - 150) / Math.max(1, beats);
  return Math.max(fit / 16, Math.min(Math.max(192, fit), 8_000_000 / beats, zoom));
}

export function zoomTimelineAt(zoom: number, next: number, scrollLeft: number, cursor: number) {
  const x = Math.max(0, cursor - 150);
  return Math.max(0, (scrollLeft + x) / zoom * next - x);
}
