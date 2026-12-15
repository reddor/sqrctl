import { useId, useMemo } from 'react';
import { clamp, MAX_NOTE_BEAT, noteName, type PatternNote } from '../editor/patterns';
import { PreviewMarker } from './PreviewMarker';

type Props = {
  notes: PatternNote[];
  length: number;
  start: number;
  span: number;
  low: number;
  high: number;
  pan: (beat: number) => void;
  octave: (delta: number) => void;
  zoom: (factor: number) => void;
  previewStart?: number;
};

// Keep the full phrase visible while editing a small part of it. The native
// slider's thumb is the visible time window, so keyboard and touch share a range.
export function PianoOverview({ notes, length, start, span, low, high, pan, octave, zoom, previewStart }: Props) {
  const id = useId();
  const end = Math.max(length, ...notes.map(n => n.beat + n.duration));
  const range = Math.max(end, start + span);
  const bars = useMemo(() => {
    const pitches = notes.map(n => n.note);
    const min = Math.min(...pitches), height = Math.max(12, Math.max(...pitches) - min);
    return notes.map((n, i) => <rect key={i} x={n.beat} width={Math.max(n.duration, range / 600)}
      y={28 - (n.note - min) * 24 / height} height={2.5} />);
  }, [notes, range]);
  const display = (beat: number) => Number(beat.toFixed(3));
  return <div className="piano-overview" role="group" aria-label="Piano roll navigation">
    <button type="button" aria-label="View lower octave" title="View lower octave" disabled={!low} onClick={() => octave(-12)}>↓</button>
    <span className="overview-pitch">{noteName(low)} – {noteName(high)}</span>
    <button type="button" aria-label="View higher octave" title="View higher octave" disabled={high >= 127} onClick={() => octave(12)}>↑</button>
    <div className="overview-track">
      <svg viewBox={`0 0 ${range} 34`} preserveAspectRatio="none" aria-hidden="true">
        <defs><clipPath id={id}><rect width={length} height="34" /></clipPath></defs>
        <g fill="var(--text-dim)" opacity=".55">{bars}</g>
        <g fill="var(--midi)" clipPath={`url(#${id})`}>{bars}</g>
        <PreviewMarker start={previewStart} length={length} x={beat => beat} top={0} bottom={34} />
      </svg>
      <input type="range" min={0} max={Math.max(0, range - span)} step="any" value={start}
        aria-label="Scroll pattern" aria-valuetext={`Beats ${display(start)} to ${display(start + span)}`}
        title="Drag to scroll through the pattern" disabled={span >= range}
        style={{ '--window-width': `${100 * span / range}%` } as React.CSSProperties}
        onChange={e => pan(clamp(e.target.valueAsNumber, 0, MAX_NOTE_BEAT - span))} />
    </div>
    <span className="overview-time">{display(start)} – {display(start + span)} beats</span>
    <button type="button" aria-label="Zoom out in time" title="Zoom out" disabled={span >= MAX_NOTE_BEAT} onClick={() => zoom(2)}>−</button>
    <button type="button" aria-label="Zoom in on time" title="Zoom in" disabled={span <= .25} onClick={() => zoom(.5)}>＋</button>
  </div>;
}
