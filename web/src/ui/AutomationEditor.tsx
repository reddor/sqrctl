import { svgPoint, useSvgSize } from './svgPoint';
import { useId, useRef, useState } from 'react';
import { clamp, curveValue, moveCurvePoint, snapBeat, type CurvePoint } from '../editor/patterns';
import { PatternField } from './PatternField';
import { PreviewMarker } from './PreviewMarker';
const left = 64, top = 20;
export function AutomationEditor({ data, change, snap, previewStart }: { data: Record<string, unknown>; change: (data: Record<string, unknown>) => void; snap: number; previewStart?: number }) {
  const { ref, width: W, height: H } = useSvgSize(320), right = W - 20, bottom = H - 40;
  const clipId = useId();
  const points = data.points as CurvePoint[], length = Math.max(.001, Number(data.length));
  const [channel, setChannel] = useState(0), [selected, setSelected] = useState(0);
  const fit = () => { const values = points.flatMap((p) => p.values); const min = values.reduce((a, b) => Math.min(a, b), Infinity), max = values.reduce((a, b) => Math.max(a, b), -Infinity); const pad = (max - min || Math.max(1, Math.abs(max) * .2)) * .1; return [Number((min - pad).toPrecision(12)), Number((max + pad).toPrecision(12))]; };
  const [range, setRange] = useState(fit);
  const low = range[0], high = Math.max(low + 1e-9, range[1]), active = Math.min(channel, points[0].values.length - 1);
  const point = points[selected];
  const drag = useRef<number | null>(null);
  const x = (beat: number) => left + beat / length * (right - left), y = (value: number) => bottom - (value - low) / (high - low) * (bottom - top);
  const locate = (event: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>) => { const p = svgPoint(event.currentTarget, event.clientX, event.clientY); return { beat: clamp(snapBeat((p.x - left) / (right - left) * length, snap), 0, length), value: clamp(low + (bottom - p.y) / (bottom - top) * (high - low), low, high) }; };
  const putPoints = (next: CurvePoint[]) => change({ ...data, points: next });
  const move = (beat: number, value: number) => putPoints(moveCurvePoint(points, selected, beat, value, active, length));
  const remove = () => { if (selected > 0) { putPoints(points.filter((_, i) => i !== selected)); setSelected(selected - 1); } };
  const add = (beat: number, value: number) => {
    const existing = points.findIndex((p) => Math.abs(p.beat - beat) < 1e-6);
    if (existing >= 0) { setSelected(existing); return; }
    if (points.length >= 4096) return;
    const values = curveValue(points, beat, data.interpolation !== 'hold'); values[active] = value;
    const next = [...points, { beat, values }].sort((a, b) => a.beat - b.beat); putPoints(next); setSelected(next.findIndex((p) => p.beat === beat));
  };
  const divisions = Math.min(16, Math.max(1, Math.floor((right - left) / 50)), Math.max(1, Math.ceil(length)));
  return <>
    <div className="pattern-tools">
      <label>Output channels<select aria-label="Automation output channels" value={points[0].values.length} onChange={(e) => { const width = Number(e.target.value); putPoints(points.map((p) => ({ ...p, values: Array.from({ length: width }, (_, c) => p.values[c % p.values.length]) }))); setChannel(Math.min(active, width - 1)); }}>{Array.from({ length: 32 }, (_, c) => <option key={c} value={c + 1}>{c === 0 ? 'Mono' : c === 1 ? 'Stereo' : `${c + 1} channels`}</option>)}</select></label>
      <label>Interpolation<select aria-label="Interpolation" value={String(data.interpolation ?? 'linear')} onChange={(e) => change({ ...data, interpolation: e.target.value })}><option value="linear">Linear</option><option value="hold">Hold</option></select></label>
      <PatternField label="View minimum" value={range[0]} onChange={(v) => setRange([v, range[1]])} max={range[1] - 1e-9} />
      <PatternField label="View maximum" value={range[1]} onChange={(v) => setRange([range[0], v])} min={range[0] + 1e-9} />
      <button type="button" onClick={() => setRange(fit())}>Fit values</button>
    </div>
    <div className="channel-tabs" aria-label="Curve channels">{points[0].values.map((_, c) => <button type="button" key={c} aria-pressed={active === c} onClick={() => setChannel(c)}>{points[0].values.length === 2 ? c === 0 ? 'Left' : 'Right' : `Channel ${c + 1}`}</button>)}</div>
    <svg ref={ref} className="pattern-canvas automation-canvas" style={{ color: active % 2 ? 'var(--midi)' : 'var(--signal)' }} viewBox={`0 0 ${W} ${H}`} role="application" aria-label="Automation curve editor" tabIndex={0}
      onPointerDown={(e) => { if (e.button !== 0) return; const index = (e.target as SVGElement).getAttribute('data-point'); e.currentTarget.focus({ preventScroll: true }); if (index !== null) { setSelected(Number(index)); drag.current = Number(index); e.currentTarget.setPointerCapture(e.pointerId); } }}
      onPointerMove={(e) => { if (drag.current !== null) { const at = locate(e); putPoints(moveCurvePoint(points, drag.current, at.beat, at.value, active, length)); } }}
      onPointerUp={(e) => { drag.current = null; if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }} onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }}
      onDoubleClick={(e) => { if (!(e.target as SVGElement).hasAttribute('data-point')) { const at = locate(e); add(at.beat, at.value); } }}
      onKeyDown={(e) => { if (e.key === 'Escape') { drag.current = null; return; } if (!point) return; const step = snap || .01; if (e.key === 'Delete' || e.key === 'Backspace') remove(); else if (e.key === 'ArrowLeft') move(point.beat - step, point.values[active]); else if (e.key === 'ArrowRight') move(point.beat + step, point.values[active]); else if (e.key === 'ArrowUp') move(point.beat, point.values[active] + (high - low) / 100); else if (e.key === 'ArrowDown') move(point.beat, point.values[active] - (high - low) / 100); else return; e.preventDefault(); }}>
      {Array.from({ length: divisions + 1 }, (_, i) => { const beat = i * length / divisions; return <g key={i}><path className="curve-grid" d={`M${x(beat)} ${top}V${bottom}`} /><text x={x(beat)} y={H - 15} textAnchor="middle">{Number(beat.toPrecision(3))}</text></g>; })}
      {[0, 1, 2, 3, 4].map((i) => { const v = low + (high - low) * i / 4; return <g key={i}><path className="curve-grid" d={`M${left} ${y(v)}H${right}`} /><text x={left - 10} y={y(v) + 4} textAnchor="end">{Number(v.toPrecision(3))}</text></g>; })}
      <defs><clipPath id={clipId}><rect x={left - 9} y={top - 9} width={right - left + 18} height={bottom - top + 18} /></clipPath></defs>
      <g clipPath={`url(#${clipId})`}>
        {points[0].values.map((_, c) => { let path = `M${x(points[0].beat)} ${y(points[0].values[c])}`; for (const p of points.slice(1)) path += data.interpolation === 'hold' ? ` H${x(p.beat)} V${y(p.values[c])}` : ` L${x(p.beat)} ${y(p.values[c])}`; path += ` H${right}`; return <path key={c} d={path} className="curve-line" opacity={c === active ? 1 : .25} style={{ stroke: c % 2 ? 'var(--midi)' : 'var(--signal)' }} />; })}
        {points.map((p, i) => <circle key={i} data-point={i} cx={x(p.beat)} cy={y(p.values[active])} r={selected === i ? 8 : 6} className={`curve-point${selected === i ? ' active' : ''}`}><title>Point {i + 1}: beat {p.beat}, value {p.values[active]}</title></circle>)}
      </g>
      <PreviewMarker start={previewStart} length={length} x={x} top={top} bottom={bottom} />
    </svg>
    <p className="pattern-hint">Double-click to add a point · Drag to move · Arrow keys to fine-tune · Delete removes the selected point · Beat zero stays fixed</p>
    <div className="pattern-selection">
      <label>Selected point<select aria-label="Selected point" value={selected} onChange={(e) => setSelected(Number(e.target.value))}>{points.map((p, i) => <option key={i} value={i}>{i + 1} · Beat {Number(p.beat.toPrecision(5))}</option>)}</select></label>
      {point && <><PatternField label="Point beat" value={point.beat} min={0} max={length} disabled={selected === 0} onChange={(v) => move(v, point.values[active])} />
      {point.values.map((v, c) => <PatternField key={c} label={point.values.length === 2 ? c === 0 ? 'Left value' : 'Right value' : `Channel ${c + 1} value`} value={v} min={-1e9} max={1e9} onChange={(value) => putPoints(points.map((p, i) => i === selected ? { ...p, values: p.values.map((v, ch) => ch === c ? value : v) } : p))} />)}</>}
      <button type="button" disabled={points.length >= 4096} onClick={() => { const start = point?.beat ?? 0, end = points[selected + 1]?.beat ?? length; const beat = start < end ? (start + end) / 2 : (points[selected - 1]?.beat ?? 0) + (start - (points[selected - 1]?.beat ?? 0)) / 2; add(beat, curveValue(points, beat, data.interpolation !== 'hold')[active]); }}>Add point</button>
      <button type="button" disabled={selected === 0} onClick={remove}>Delete point</button>
    </div>
  </>;
}
