import { useEditor } from '../editor/store';

// Subscribe just the marker to the transport clock. The blue edit cursor
// stays at the paste position while a preview loops, including when paused.
export function PreviewMarker({ start, length, x, top, bottom }: {
  start?: number;
  length: number;
  x: (beat: number) => number;
  top: number;
  bottom: number;
}) {
  const beat = useEditor(s => start === undefined ? undefined : s.engineStatus?.beat);
  if (start === undefined || beat == null || beat < start || length <= 0) return null;
  const at = x((beat - start) % length);
  return <path className="preview-marker" d={`M${at} ${top}V${bottom}`} aria-hidden="true" vectorEffect="non-scaling-stroke" />;
}
