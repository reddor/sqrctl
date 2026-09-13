import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { sliderRange, validRange } from '../editor/parameters';
import type { EngineNode, PortDescriptor } from '../editor/types';

export function ParameterSliders({ node, port }: { node: EngineNode; port: PortDescriptor }) {
  const setParameter = useEditor((s) => s.setParameter);
  const values = node.parameters[port.id] ?? port.default ?? [0];
  const [draft, setDraft] = useState<number[] | null>(null);
  const latest = useRef(0);
  const current = draft ?? values;
  const range = sliderRange(node, port);
  return <span className="parameter-sliders nodrag nopan nowheel">
    {current.map((value, channel) => <span className="slider-wrap" key={channel}>
      {current.length > 1 && <span className="chan">{channel + 1}</span>}
      <input className="slider nodrag nopan" type="range" min={range.min} max={range.max} step={range.step}
        aria-label={`${port.id}${current.length > 1 ? ` channel ${channel + 1}` : ''}`} title={`${port.id}: ${value} (${range.min} to ${range.max})`}
        value={Math.max(range.min, Math.min(range.max, value))}
        onPointerDown={() => useEditor.getState().beginGesture()}
        onPointerUp={() => useEditor.getState().endGesture()}
        onPointerCancel={() => useEditor.getState().endGesture()}
        onKeyDown={(e) => { if (!e.repeat && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) useEditor.getState().beginGesture(); }}
        onKeyUp={() => useEditor.getState().endGesture()}
        onBlur={() => useEditor.getState().endGesture()}
        onChange={(e) => {
          const next = current.slice();
          next[channel] = Number(e.target.value);
          setDraft(next);
          const version = ++latest.current;
          void setParameter(node.id, port.id, next).then(() => { if (version === latest.current) setDraft(null); });
        }} />
      <span className="value" title={String(value)}>{Number(value.toPrecision(5))}</span>
    </span>)}
  </span>;
}

export function ParameterNumber({ value, label, onCommit }: { value: number; label: string; onCommit: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(String(value)); }, [value, focused]);
  const commit = () => {
    const parsed = Number(text);
    if (text.trim() && Number.isFinite(parsed) && Math.abs(parsed) <= 1e9) onCommit(parsed);
    else setText(String(value));
  };
  return <input type="number" step="any" aria-label={label} value={text}
    onFocus={() => setFocused(true)} onChange={(e) => setText(e.target.value)}
    onBlur={() => { commit(); setFocused(false); }}
    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(String(value)); } }} />;
}

export function SliderSettings({ node, port }: { node: EngineNode; port: PortDescriptor }) {
  const saved = sliderRange(node, port);
  const setRange = useEditor((s) => s.setSliderRange);
  const [min, setMin] = useState(String(saved.min));
  const [max, setMax] = useState(String(saved.max));
  const [step, setStep] = useState(String(saved.step));
  const [error, setError] = useState('');
  useEffect(() => { setMin(String(saved.min)); setMax(String(saved.max)); setStep(String(saved.step)); setError(''); }, [node.id, port.id, saved.min, saved.max, saved.step]);
  const range = { min: Number(min), max: Number(max), step: step === 'any' || !step.trim() ? 'any' as const : Number(step) };
  return <form className="slider-settings" aria-label={`${port.id} slider range`} onSubmit={(e) => {
    e.preventDefault();
    if (!min.trim() || !max.trim() || !validRange(range)) { setError('Enter a minimum below the maximum and a positive step within that range.'); return; }
    setError('');
    void setRange(node.id, port.id, range);
  }}>
    <div className="range-fields">
      <label>Min<input aria-label={`${port.id} minimum`} type="number" step="any" value={min} onChange={(e) => setMin(e.target.value)} /></label>
      <label>Max<input aria-label={`${port.id} maximum`} type="number" step="any" value={max} onChange={(e) => setMax(e.target.value)} /></label>
      <label>Step<input aria-label={`${port.id} step`} placeholder="any" value={step} onChange={(e) => setStep(e.target.value)} /></label>
    </div>
    <div className="range-summary"><span>Range: {min.trim() && max.trim() && Number.isFinite(range.max - range.min) ? Number((range.max - range.min).toPrecision(6)) : '—'}</span><button className="tiny" type="submit">Apply range</button></div>
    {error && <div role="alert" className="prop-error">{error}</div>}
  </form>;
}
