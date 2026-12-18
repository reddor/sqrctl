import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { editSliderValues, sliderKeyValue, sliderPosition, sliderRange, sliderValue, validRange } from '../editor/parameters';
import type { EngineNode, PortDescriptor, SliderRange } from '../editor/types';
import { mixerControlIsMono } from '../editor/mixer';

export function ParameterSliders({ node, port, vertical = false }: { node: EngineNode; port: PortDescriptor; vertical?: boolean }) {
  const setParameter = useEditor((s) => s.setParameter);
  const values = node.parameters[port.id] ?? port.default ?? [0];
  const [draft, setDraft] = useState<number[] | null>(null);
  const latest = useRef(0);
  const immediate = useRef<number[] | null>(null);
  const modifiers = useRef({ ctrl: false, alt: false, collapse: false });
  const current = draft ?? values;
  const range = sliderRange(node, port);
  const curved = !!range.scale && range.scale !== 'linear';
  const osc = node.type === 'osc.output';
  const mono = node.type === 'sample' || (node.type === 'master' && port.id === 'bpm') || mixerControlIsMono(node, port.id) || (node.type === 'vst3' && port.id !== 'in') || (node.type === 'osc.output' && port.id === 'trigger');
  const change = (next: number[]) => {
    immediate.current = next; setDraft(next);
    const version = ++latest.current;
    void setParameter(node.id, port.id, next).then(() => { if (version === latest.current) { immediate.current = null; setDraft(null); } });
  };
  const hint = node.type === 'sample'
    ? port.id === 'pitch' ? 'Frequency in Hz · 0 plays the root note' : port.id === 'rate' ? 'Speed multiplier' : 'Raise to trigger, lower to release'
    : osc ? port.id === 'trigger' ? 'A rising edge above zero sends an OSC message' : 'Each channel is one OSC argument' : mono ? node.type === 'master' ? 'Master tempo in beats per minute' : 'Shared channel control' : 'Ctrl: left · Alt: right · Drag: both · Ctrl+Alt-click: mono (keep left)';
  return <span className="parameter-sliders nodrag nopan nowheel" title={hint} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
    {current.map((value, channel) => <span className="slider-wrap" key={channel}>
      {current.length > 1 && <span className="chan">{!osc && current.length === 2 ? channel === 0 ? 'L' : 'R' : channel + 1}</span>}
      <input className="slider nodrag nopan" type="range" min={curved ? 0 : range.min} max={curved ? 1 : range.max} step={curved ? 'any' : range.step}
        aria-orientation={vertical ? 'vertical' : undefined}
        style={vertical ? { backgroundSize: `100% ${sliderPosition(value, range) * 100}%` } : undefined}
        aria-label={`${port.label ?? port.id}${current.length > 1 ? ` channel ${channel + 1}` : ''}`} aria-valuetext={String(Number(value.toPrecision(6)))} title={`${port.label ?? port.id}: ${value} (${range.min} to ${range.max}, ${range.scale ?? 'linear'}) · ${hint}`}
        value={curved ? sliderPosition(value, range) : Math.max(range.min, Math.min(range.max, value))}
        onPointerDown={(e) => {
          useEditor.getState().beginGesture();
          modifiers.current = { ctrl: e.ctrlKey, alt: e.altKey, collapse: !osc && e.ctrlKey && e.altKey && current.length <= 2 };
          if (modifiers.current.collapse) { e.preventDefault(); change([current[0]]); useEditor.getState().endGesture(); }
          else if (!mono && !osc && current.length === 1 && (e.ctrlKey || e.altKey)) change([current[0], current[0]]);
        }}
        onPointerMove={(e) => { if (e.buttons) { modifiers.current.ctrl = e.ctrlKey; modifiers.current.alt = e.altKey; } }}
        onPointerUp={() => { modifiers.current.collapse = false; useEditor.getState().endGesture(); }}
        onPointerCancel={() => useEditor.getState().endGesture()}
        onKeyDown={(e) => {
          modifiers.current = { ctrl: e.ctrlKey, alt: e.altKey, collapse: false };
          if (!e.repeat && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) useEditor.getState().beginGesture();
          if (curved) {
            const values = immediate.current ?? current;
            const next = sliderKeyValue(values[channel], e.key, range);
            if (next !== undefined) { e.preventDefault(); change(osc ? values.map((v, i) => i === channel ? next : v) : editSliderValues(values, next, channel, !mono && e.ctrlKey, !mono && e.altKey, range)); }
          }
        }}
        onKeyUp={() => useEditor.getState().endGesture()}
        onBlur={() => useEditor.getState().endGesture()}
        onChange={(e) => {
          if (modifiers.current.collapse) return;
          const value = curved ? sliderValue(Number(e.target.value), range) : Number(e.target.value);
          const values = immediate.current ?? current;
          change(osc ? values.map((v, i) => i === channel ? value : v) : editSliderValues(values, value, channel,
            !mono && modifiers.current.ctrl, !mono && modifiers.current.alt, range));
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
  const [scale, setScale] = useState<NonNullable<SliderRange['scale']>>(saved.scale ?? 'linear');
  const [error, setError] = useState('');
  useEffect(() => { setMin(String(saved.min)); setMax(String(saved.max)); setStep(String(saved.step)); setScale(saved.scale ?? 'linear'); setError(''); }, [node.id, port.id, saved.min, saved.max, saved.step, saved.scale]);
  const range = { min: Number(min), max: Number(max), step: step === 'any' || !step.trim() ? 'any' as const : Number(step), scale };
  return <form className="slider-settings" aria-label={`${port.id} slider range`} onSubmit={(e) => {
    e.preventDefault();
    if (!min.trim() || !max.trim() || !validRange(range)) { setError(scale === 'logarithmic' && range.min < 0 ? 'Logarithmic sliders need a minimum of zero or greater.' : 'Enter a minimum below the maximum and a positive step within that range.'); return; }
    setError('');
    void setRange(node.id, port.id, range);
  }}>
    <div className="range-fields">
      <label>Min<input aria-label={`${port.id} minimum`} type="number" step="any" value={min} onChange={(e) => setMin(e.target.value)} /></label>
      <label>Max<input aria-label={`${port.id} maximum`} type="number" step="any" value={max} onChange={(e) => setMax(e.target.value)} /></label>
      <label>Step<input aria-label={`${port.id} step`} placeholder="any" value={step} onChange={(e) => setStep(e.target.value)} /></label>
    </div>
    <label className="range-scale">Scale<select aria-label={`${port.id} slider scale`} value={scale} onChange={e => setScale(e.target.value as NonNullable<SliderRange['scale']>)}><option value="linear">Linear</option><option value="logarithmic">Logarithmic · frequency</option><option value="power">Power · volume</option></select></label>
    <div className="range-summary"><span>Range: {min.trim() && max.trim() && Number.isFinite(range.max - range.min) ? Number((range.max - range.min).toPrecision(6)) : '—'}</span><button className="tiny" type="submit">Apply range</button></div>
    {error && <div role="alert" className="prop-error">{error}</div>}
  </form>;
}
