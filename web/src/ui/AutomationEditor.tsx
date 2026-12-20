import { useState } from 'react';
import { curveValue, moveCurvePoint, type CurvePoint } from '../editor/patterns';
import { AutomationCanvas, type InlineCurve } from './AutomationCanvas';
import { PatternField } from './PatternField';

export function AutomationEditor({ data, change, snap, disabled, inline }: {
  data: Record<string, unknown>; change: (data: Record<string, unknown>) => void;
  snap: number; disabled: boolean; inline?: InlineCurve;
}) {
  const points = data.points as CurvePoint[], length = Math.max(.001, Number(data.length));
  const [channel, setChannel] = useState(0), [selectionIndex, setSelected] = useState(0);
  const fit = () => { const values = points.flatMap((p) => p.values); const min = values.reduce((a, b) => Math.min(a, b), Infinity), max = values.reduce((a, b) => Math.max(a, b), -Infinity); const pad = (max - min || Math.max(1, Math.abs(max) * .2)) * .1; return [Number((min - pad).toPrecision(12)), Number((max + pad).toPrecision(12))]; };
  const [range, setRange] = useState(fit);
  const low = range[0], high = Math.max(low + 1e-9, range[1]), active = Math.min(channel, points[0].values.length - 1);
  const selected = Math.min(points.length - 1, selectionIndex), point = points[selected];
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
  const canvas = <AutomationCanvas points={points} length={length} hold={data.interpolation === 'hold'} active={active} selected={selected}
    low={low} high={high} snap={snap} disabled={disabled} inline={inline} select={setSelected} change={putPoints} add={add} remove={remove} />;
  const tools = <>
    <div className="pattern-tools">
      <label>Output channels<select aria-label="Automation output channels" value={points[0].values.length} onChange={(e) => { const width = Number(e.target.value); putPoints(points.map((p) => ({ ...p, values: Array.from({ length: width }, (_, c) => p.values[c % p.values.length]) }))); setChannel(Math.min(active, width - 1)); }}>{Array.from({ length: 32 }, (_, c) => <option key={c} value={c + 1}>{c === 0 ? 'Mono' : c === 1 ? 'Stereo' : `${c + 1} channels`}</option>)}</select></label>
      <label>Interpolation<select aria-label="Interpolation" value={String(data.interpolation ?? 'linear')} onChange={(e) => change({ ...data, interpolation: e.target.value })}><option value="linear">Linear</option><option value="hold">Hold</option></select></label>
      <PatternField label="View minimum" value={range[0]} onChange={(v) => setRange([v, range[1]])} max={range[1] - 1e-9} />
      <PatternField label="View maximum" value={range[1]} onChange={(v) => setRange([range[0], v])} min={range[0] + 1e-9} />
      <button type="button" onClick={() => setRange(fit())}>Fit values</button>
    </div>
    {points[0].values.length > 1 && <div className="channel-tabs" aria-label="Curve channels">{points[0].values.map((_, c) => <button type="button" key={c} aria-pressed={active === c} onClick={() => setChannel(c)}>{points[0].values.length === 2 ? c === 0 ? 'Left' : 'Right' : `Channel ${c + 1}`}</button>)}</div>}
  </>;
  const selection = <div className="pattern-selection">
      <label>Selected point<select aria-label="Selected point" value={selected} onChange={(e) => setSelected(Number(e.target.value))}>{points.map((p, i) => <option key={i} value={i}>{i + 1} · Beat {Number(p.beat.toPrecision(5))}</option>)}</select></label>
      {point && <><PatternField commitOnBlur={!!inline} label="Point beat" value={point.beat} min={0} max={length} disabled={selected === 0} onChange={(v) => move(v, point.values[active])} />
      {point.values.map((v, c) => inline && c !== active ? null : <PatternField commitOnBlur={!!inline} key={c} label={point.values.length === 2 ? c === 0 ? 'Left value' : 'Right value' : `Channel ${c + 1} value`} value={v} min={-1e9} max={1e9} onChange={(value) => putPoints(points.map((p, i) => i === selected ? { ...p, values: p.values.map((v, ch) => ch === c ? value : v) } : p))} />)}</>}
      <button type="button" disabled={points.length >= 4096} onClick={() => { const start = point?.beat ?? 0, end = points[selected + 1]?.beat ?? length; const beat = start < end ? (start + end) / 2 : (points[selected - 1]?.beat ?? 0) + (start - (points[selected - 1]?.beat ?? 0)) / 2; add(beat, curveValue(points, beat, data.interpolation !== 'hold')[active]); }}>Add point</button>
      <button type="button" disabled={selected === 0} onClick={remove}>Delete point</button>
    </div>;
  if (inline) return <>{canvas}<div className="automation-controls automation-inspector">{tools}{selection}</div></>;
  return <>{tools}{canvas}{selection}</>;
}
