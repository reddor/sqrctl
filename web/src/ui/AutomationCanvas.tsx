import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { automationTime } from '../editor/automationTime';
import { patternPosition } from '../editor/patternPosition';
import { clamp, moveCurvePoint, type CurvePoint } from '../editor/patterns';
import { pianoGrid } from '../editor/pianoRoll';
import type { ArrangementClip } from '../editor/sequencing';
import type { EngineNode } from '../editor/types';
import { useEditor } from '../editor/store';
import { PatternPlayhead } from './PatternPlayhead';
import { svgPoint, useSvgSize } from './svgPoint';

export type InlineCurve = {
  clip: ArrangementClip; bounds: { left: number; width: number }; node: EngineNode;
  begin: () => void; finish: () => void;
};

type Props = {
  points: CurvePoint[]; length: number; hold: boolean; active: number; selected: number;
  low: number; high: number; snap: number; disabled: boolean; inline?: InlineCurve;
  select: (index: number) => void; change: (points: CurvePoint[]) => void;
  add: (beat: number, value: number) => void; remove: () => void;
};
type Drag = { index: number; cycle: number; original: CurvePoint[]; pointerId: number; x: number; y: number };

const color = (channel: number) => channel % 2 ? 'var(--midi)' : 'var(--signal)';
const display = (n: number) => Number(n.toFixed(4));

function InlinePlayhead({ inline, length }: { inline: InlineCurve; length: number }) {
  const { clip, bounds, node } = inline;
  const clock = useEditor(s => s.engineStatus);
  const local = patternPosition(node, clip.pattern, clock);
  if (clock?.beat == null || local == null) return null;
  let at = clock.beat - clip.beat;
  if (clock.sequencing?.lanes[node.id]?.mode === 1) {
    at = local - (clip.offset ?? 0);
    if (at < 0 && clip.loop !== false) at += length;
  }
  if (at < 0 || at >= clip.length) return null;
  return <span className="arrangement-playhead playing" style={{ left: bounds.left + at / clip.length * bounds.width }} />;
}

export function AutomationCanvas({ points, length, hold, active, selected, low, high, snap, disabled, inline, select, change, add, remove }: Props) {
  const { ref, width, height: H } = useSvgSize(320);
  const clip = inline?.clip, offset = clip?.offset ?? 0, span = clip?.length ?? length;
  const W = inline?.bounds.width ?? width;
  const left = inline ? 0 : 64, right = inline ? W : W - 20, top = inline ? 14 : 20, bottom = H - (inline ? 14 : 40);
  const scale = (right - left) / span;
  const x = (beat: number) => left + beat * scale;
  const y = useMemo(() => (value: number) => bottom - (value - low) / (high - low) * (bottom - top), [bottom, low, high, top]);
  const ticks = [0, 1, 2, 3, 4].map(i => low + (high - low) * i / 4);
  const id = useId(), point = points[selected];
  const drag = useRef<Drag | null>(null);
  const [cursor, setCursor] = useState<{ beat: number; elapsed: number; value: number } | null>(null);
  const locate = (event: React.MouseEvent<SVGSVGElement>, cycle?: number) => {
    const p = svgPoint(event.currentTarget, event.clientX, event.clientY);
    const time = automationTime((p.x - left) / scale, snap, length, clip, cycle);
    return { ...time, value: clamp(low + (bottom - p.y) / (bottom - top) * (high - low), low, high),
      inside: p.x >= left && p.x <= right && p.y >= top && p.y <= bottom && (clip?.loop !== false || (p.x - left) / scale + offset <= length) };
  };
  const finish = (cancel: boolean) => {
    const g = drag.current;
    if (!g) return;
    drag.current = null;
    setCursor(null);
    if (cancel) change(g.original);
    inline?.finish();
    if (ref.current?.hasPointerCapture(g.pointerId)) ref.current.releasePointerCapture(g.pointerId);
  };

  // Only instantiate repeats near the viewport. A long clip can span millions of beats.
  const [viewport, setViewport] = useState([0, 4096]);
  const loop = clip && clip.loop !== false;
  const virtual = loop && W > 4096;
  useLayoutEffect(() => {
    if (!virtual) return;
    const canvas = ref.current!, scroll = canvas.closest('.timeline-scroll')!;
    const update = () => {
      const start = scroll.getBoundingClientRect().left - canvas.getBoundingClientRect().left;
      setViewport([start - 64, start + scroll.clientWidth + 64]);
    };
    const observer = new ResizeObserver(update);
    observer.observe(scroll); observer.observe(canvas);
    scroll.addEventListener('scroll', update);
    update();
    return () => { observer.disconnect(); scroll.removeEventListener('scroll', update); };
  }, [virtual, ref, inline?.bounds.left, W]);
  const count = loop ? Math.ceil((span + offset) / length) : 1;
  const first = virtual ? Math.max(0, Math.floor((viewport[0] / scale + offset) / length)) : 0;
  const end = virtual ? Math.min(count, Math.ceil((viewport[1] / scale + offset) / length)) : count;
  const dense = count > 1 && scale * length < 4;
  // Keep the paths exact. At a distant zoom, avoid thousands of overlapping
  // handles for the same points across repeated cycles.
  const marks = useMemo(() => {
    const stride = Math.max(1, Math.ceil(points.length * (end - first) / 8192));
    return points.flatMap((p, index) => index % stride === 0 || index === selected || index === points.length - 1 ? [{ p, index }] : []);
  }, [points, selected, first, end]);
  const lines = useMemo(() => points[0].values.map((_, c) => {
    let path = `M0 ${y(points[0].values[c])}`;
    for (const p of points.slice(1)) path += hold ? `H${p.beat * scale}V${y(p.values[c])}` : `L${p.beat * scale} ${y(p.values[c])}`;
    return <path key={c} d={`${path}H${(loop ? length : Math.max(length, span + offset)) * scale}`} className="curve-line" opacity={c === active ? 1 : .25} stroke={color(c)} />;
  }), [points, y, hold, scale, loop, length, span, offset, active]);
  const grid = !inline && pianoGrid(0, length, right - left, snap);
  const canvas = <svg ref={ref} className="pattern-canvas automation-canvas"
    style={{ color: color(active), ...inline?.bounds }}
    viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="application" aria-label="Automation curve editor" aria-disabled={disabled} tabIndex={0}
    onPointerDown={e => {
      if (disabled || e.button !== 0 || drag.current) return;
      e.currentTarget.focus({ preventScroll: true });
      const { point, cycle } = (e.target as SVGElement).dataset;
      if (point === undefined) return;
      select(Number(point));
      drag.current = { index: Number(point), cycle: Number(cycle), original: points, pointerId: e.pointerId, x: e.clientX, y: e.clientY };
      inline?.begin();
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      const g = drag.current;
      if (disabled || (g && g.pointerId !== e.pointerId)) return;
      const at = locate(e, g?.cycle);
      if (!g) { setCursor(at.inside ? at : null); return; }
      const original = g.original[g.index];
      const beat = Math.abs(e.clientX - g.x) < 2 ? original.beat : at.beat;
      const value = Math.abs(e.clientY - g.y) < 2 ? original.values[active] : at.value;
      const next = moveCurvePoint(g.original, g.index, beat, value, active, length);
      change(next);
      setCursor({ beat: next[g.index].beat, elapsed: g.cycle * length + next[g.index].beat - offset, value });
    }}
    onPointerLeave={() => { if (!drag.current) setCursor(null); }}
    onPointerUp={e => { if (drag.current?.pointerId === e.pointerId) finish(false); }}
    onPointerCancel={() => finish(true)} onLostPointerCapture={() => finish(true)}
    onDoubleClick={e => {
      if (disabled || (e.target as SVGElement).hasAttribute('data-point')) return;
      const at = locate(e);
      if (at.inside) add(at.beat, at.value);
    }}
    onKeyDown={e => {
      if (drag.current) {
        if (e.key === 'Escape') finish(true);
        e.preventDefault(); e.stopPropagation(); return;
      }
      if (disabled) return;
      const step = snap || .01, value = point.values[active];
      if (e.key === 'Delete' || e.key === 'Backspace') remove();
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') change(moveCurvePoint(points, selected, point.beat + (e.key === 'ArrowLeft' ? -step : step), value, active, length));
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') change(moveCurvePoint(points, selected, point.beat, value + (high - low) / 100 * (e.key === 'ArrowUp' ? 1 : -1), active, length));
      else return;
      e.preventDefault(); e.stopPropagation();
    }}>
    {grid && <>
      {grid.subdivisions.filter(b => !Number.isInteger(b)).map(b => <path key={b} className="curve-grid" d={`M${x(b)} ${top}V${bottom}`} />)}
      {grid.beats.map(b => <path key={b} className="beat-line" data-beat={b} d={`M${x(b)} ${top}V${bottom}`} />)}
      {grid.labels.map(b => <text key={b} x={x(b)} y={H - 15} textAnchor={x(b) > W - 36 ? 'end' : 'middle'}>{Number(b.toPrecision(8))}</text>)}
    </>}
    {ticks.map((v, i) => <g key={i}><path className="curve-grid" d={`M${left} ${y(v)}H${right}`} />
      {!inline && <text x={left - 10} y={y(v) + 4} textAnchor="end">{Number(v.toPrecision(3))}</text>}</g>)}
    <defs>
      <clipPath id={id}><rect x={left - 10} y={top - 10} width={right - left + 20} height={bottom - top + 20} /></clipPath>
      <g id={`${id}-lines`}>{lines}</g>
    </defs>
    <g clipPath={`url(#${id})`}>
      {dense ? <>
        <pattern id={`${id}-tile`} patternUnits="userSpaceOnUse" x={-offset * scale} width={length * scale} height={H}><use href={`#${id}-lines`} /></pattern>
        <rect width={W} height={H} fill={`url(#${id}-tile)`} />
      </> : Array.from({ length: end - first }, (_, i) => {
        const cycle = first + i, origin = cycle * length - offset;
        return <g key={cycle} transform={`translate(${x(origin)} 0)`}>
          {cycle > 0 && <path className="automation-repeat" d={`M0 0V${H}`} />}
          <use href={`#${id}-lines`} />
          {marks.map(({ p, index }) => {
            if (origin + p.beat < -1e-9 || origin + p.beat > span + 1e-9) return null;
            return <circle key={index} data-point={index} data-cycle={cycle} cx={p.beat * scale} cy={y(p.values[active])}
              r={(selected === index ? 8 : 6) - (inline ? 1 : 0)} className={`curve-point${selected === index ? ' active' : ''}`}>
              <title>Point {index + 1}: beat {p.beat}, value {p.values[active]}</title>
            </circle>;
          })}
        </g>;
      })}
    </g>
    {cursor && <path className="automation-guide" d={`M${x(cursor.elapsed)} ${top}V${bottom} M${left} ${y(cursor.value)}H${right}`} />}
    {!inline && <PatternPlayhead x={x} top={top} bottom={bottom} />}
  </svg>;
  const readout = cursor && <span className="automation-readout">
    {clip && <span>Song {display(clip.beat + cursor.elapsed)}</span>}
    <span>Beat {display(cursor.beat)}</span><span>Value {display(cursor.value)}</span>
  </span>;
  if (!inline) return <>{canvas}<p className="pattern-hint automation-hint">
    Double-click to add · Drag to move · Arrows to fine-tune · Delete to remove · Esc to cancel a drag{readout}
  </p></>;
  return <div className="automation-plot">
    <div className="automation-scale">{readout}
      {ticks.map((v, i) => <span className="automation-tick" key={i} style={{ top: y(v) }}>{Number(v.toPrecision(3))}</span>)}
    </div>
    <div className="timeline-grid automation-track">{canvas}<InlinePlayhead inline={inline} length={length} /></div>
  </div>;
}
