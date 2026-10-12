import { useEffect, useMemo, useRef, useState } from 'react';
import type { EngineDocument } from '../editor/types';
import { useConnectionMonitor, type ConnectionScope } from '../editor/monitor';
import { MAX_SCOPE_AMPLITUDE, MIN_SCOPE_AMPLITUDE, scopeView, waveformPath, zoomScopeAmplitude } from '../editor/scope';
import { frequencySpectrum, spectrumPath, spectrumX } from '../editor/spectrum';
import { MidiWaterfall } from './MidiWaterfall';
import { noteName } from '../editor/patterns';
import { useEditor } from '../editor/store';
import { descriptorFor } from '../editor/ports';

const number = (v: number) => Number(v.toPrecision(5)).toString();
function midiMessage(data: number) {
  const type = data & 0xf0, a = (data >> 8) & 127, b = (data >> 16) & 127, channel = (data & 15) + 1;
  if (type === 0x90 || type === 0x80) return `${type === 0x80 || b === 0 ? 'Note off' : 'Note on'} · ${noteName(a)} · velocity ${b} · ch ${channel}`;
  if (type === 0xb0) return `CC ${a} · ${b} · ch ${channel}`;
  if (type === 0xe0) return `Pitch bend ${a + b * 128 - 8192} · ch ${channel}`;
  return `MIDI ${data.toString(16).toUpperCase()} · ch ${channel}`;
}
export function ConnectionInspector({ id, document }: { id: string; document: EngineDocument }) {
  const types = useEditor((s) => s.types);
  const connection = document.connections.find((c) => c.id === id);
  const live = useConnectionMonitor((s) => s.scope), reading = useConnectionMonitor((s) => s.readings[id]);
  const reason = useConnectionMonitor((s) => s.reason), running = useConnectionMonitor((s) => s.running), limited = useConnectionMonitor((s) => s.limited);
  const [stabilize, setStabilize] = useState(true), [milliseconds, setMilliseconds] = useState(50);
  const [frozen, setFrozen] = useState<ConnectionScope | null>(null);
  const [mode, setMode] = useState<'waveform' | 'spectrum'>('waveform');
  const [amplitude, setAmplitude] = useState(1);
  const waveform = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = waveform.current;
    if (!svg) return;
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      event.preventDefault();
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? svg.clientHeight : 1);
      setAmplitude(value => zoomScopeAmplitude(value, pixels));
    };
    svg.addEventListener('wheel', wheel, { passive: false });
    return () => svg.removeEventListener('wheel', wheel);
  }, [mode]);
  const capture = frozen ?? (live?.id === id ? live : null);
  const view = useMemo(() => scopeView(mode === 'waveform' ? capture?.samples ?? [] : [], capture?.sampleRate ?? 48000, stabilize, milliseconds), [capture, stabilize, milliseconds, mode]);
  const spectrum = useMemo(() => frequencySpectrum(mode === 'spectrum' ? capture?.samples ?? [] : [], capture?.sampleRate ?? 48000), [capture, mode]);
  if (!connection) return null;
  const source = document.nodes.find((n) => n.id === connection.from), target = document.nodes.find((n) => n.id === connection.to);
  const clipped = view.channels.some((channel) => channel.some((v) => Math.abs(v) > amplitude));
  const midi = source && descriptorFor(document, source, types)?.outputs.find((p) => p.id === connection.output)?.kind === 'midi';
  return <div className="connection-inspector" aria-label="Connection inspector">
    <div className="prop-title">Connection</div>
    <p className="connection-endpoints"><strong>{source?.name || source?.type}</strong> · {connection.output}<span>↓</span><strong>{target?.name || target?.type}</strong> · {connection.input}</p>
    <div className="section-heading"><h4>{midi ? 'MIDI activity' : 'Signal scope'}</h4><span className={`connection-status${reading?.active ? ' active' : ''}`}>{reading?.active ? 'Active' : 'Idle'}</span></div>
    {reason ? <p className="muted">{reason}</p> : reading && !reading.available ? <p className="muted">This connection is outside the rendered signal path.</p> : !running && !frozen ? <p className="muted">Waiting for the renderer. Press Play to start the local engine, or run the native server with live audio.</p> : null}
    {midi ? <><MidiWaterfall /><div className="midi-peek"><strong>{reading?.events ? midiMessage(reading.message) : 'Waiting for MIDI'}</strong><p className="muted">{reading?.events ?? 0} events since monitoring began</p></div></> : <>
      <div className="scope-mode" role="group" aria-label="Signal view"><button aria-pressed={mode === 'waveform'} onClick={() => setMode('waveform')}>Waveform</button><button aria-pressed={mode === 'spectrum'} onClick={() => setMode('spectrum')}>Spectrum</button></div>
      {mode === 'waveform' ? <svg ref={waveform} className="connection-scope connection-waveform" viewBox="0 0 600 240" role="img" aria-label="Live connection waveform" onDoubleClick={() => setAmplitude(1)}>
        <title>Scroll up to zoom in vertically, down to zoom out. Double-click to reset to ±1.</title>
        {[1, .5, 0, -.5, -1].map((value) => <g key={value}><path d={`M80 ${110 - value * 90}H576`} className={value ? 'curve-grid' : 'scope-zero'} />{Number.isInteger(value) && <text className="scope-amplitude-label" x="71" y={116 - value * 90} textAnchor="end">{value === 0 ? '0' : `${value > 0 ? '+' : '−'}${Number(amplitude.toPrecision(3))}`}</text>}</g>)}
        {[0, .25, .5, .75, 1].map((t) => <g key={t}><path d={`M${80 + t * 496} 20V200`} className="curve-grid" /><text x={80 + t * 496} y="227" textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}>{t * milliseconds}{t === 1 ? ' ms' : ''}</text></g>)}
        {view.channels.map((samples, c) => <path key={c} className="curve-line" style={{ stroke: c ? 'var(--midi)' : 'var(--signal)' }} d={waveformPath(samples, amplitude)} />)}
        {!view.channels.length && <text className="scope-empty" x="312" y="105" textAnchor="middle">Waiting for samples</text>}
      </svg> : <svg className="connection-scope connection-spectrum" viewBox="0 0 600 240" role="img" aria-label="Connection frequency spectrum">
        {[0, -24, -48, -72, -96].map((db) => <g key={db}><path className="curve-grid" d={`M48 ${20 - db / 96 * 180}H576`} /><text x="39" y={26 - db / 96 * 180} textAnchor="end">{db}</text></g>)}
        {[...new Set([20, 100, 1000, 10000, spectrum.maxHz])].filter((hz) => hz >= 20 && hz <= spectrum.maxHz).map((hz) => <g key={hz}><path className="curve-grid" d={`M${spectrumX(hz, spectrum.maxHz)} 20V200`} /><text x={spectrumX(hz, spectrum.maxHz)} y="227" textAnchor={hz === 20 ? 'start' : hz === spectrum.maxHz ? 'end' : 'middle'}>{hz >= 1000 ? `${hz / 1000}k` : hz}</text></g>)}
        {spectrum.channels.map((bins, channel) => <path key={channel} className="curve-line" style={{ stroke: channel ? 'var(--midi)' : 'var(--signal)' }} d={spectrumPath(bins, spectrum.binHz, spectrum.maxHz)} />)}
        {!spectrum.channels.length && <text className="scope-empty" x="312" y="105" textAnchor="middle">Waiting for samples</text>}
      </svg>}
      <div className="scope-controls">{mode === 'waveform' && <><label><input type="checkbox" checked={stabilize} onChange={(e) => setStabilize(e.target.checked)} />Stabilize</label>
        <select aria-label="Scope time window" value={milliseconds} onChange={(e) => setMilliseconds(Number(e.target.value))}><option value={5}>5 ms</option><option value={20}>20 ms</option><option value={50}>50 ms</option><option value={100}>100 ms</option></select></>}
        <button disabled={!capture} aria-pressed={!!frozen} onClick={() => setFrozen(frozen ? null : capture)}> {frozen ? 'Resume' : 'Freeze'}</button></div>
      {mode === 'waveform' && <div className="scope-zoom" role="group" aria-label="Waveform amplitude zoom">
        <span aria-label="Waveform amplitude range">Amplitude ±{number(amplitude)}</span>
        <svg className="scope-clipped" viewBox="0 0 16 16" data-clipped={clipped} role="img" aria-hidden={!clipped} aria-label={`Display clipped at ±${number(amplitude)}`}>
          <title>Display clipped at ±{number(amplitude)} · Zoom out to see the full signal</title>
          <path d="M8 2 14 13H2Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M8 6v3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="8" cy="11" r=".8" fill="currentColor" />
        </svg>
        <button aria-label="Zoom out waveform" title="Show louder signals" disabled={amplitude >= MAX_SCOPE_AMPLITUDE} onClick={() => setAmplitude(value => zoomScopeAmplitude(value, 240))}>−</button>
        <button aria-label="Zoom in waveform" title="Magnify quieter signals" disabled={amplitude <= MIN_SCOPE_AMPLITUDE} onClick={() => setAmplitude(value => zoomScopeAmplitude(value, -240))}>+</button>
        <button aria-label="Reset waveform zoom" disabled={amplitude === 1} onClick={() => setAmplitude(1)}>Reset</button>
      </div>}
      <div className="scope-caption"><strong>{mode === 'spectrum' ? 'dBFS · log frequency (Hz)' : view.frequency ? `≈ ${number(view.frequency)} Hz` : view.steady ? 'Steady value / DC' : 'Free running'}</strong><span>{mode === 'spectrum' ? `${number(spectrum.binHz)} Hz / bin` : `${milliseconds} ms`}{frozen ? ' · Frozen' : ''}</span></div>
      {reading?.ready && <dl className="scope-values"><div><dt>Peak</dt><dd>{number(reading.peak)}</dd></div><div><dt>RMS</dt><dd>{number(reading.rms)}</dd></div><div><dt>Value</dt><dd>{number(reading.value)}</dd></div></dl>}
      <p className="muted scope-help">{reading?.channels === 1 ? 'Mono' : `${reading?.channels ?? 0} channels · green L, purple R`}{(reading?.channels ?? 0) > 2 ? ' · showing the first two' : ''}. {reading?.voice ? 'Scope: newest sounding voice. Activity: all voices.' : 'Source signal before the receiving node.'} {mode === 'waveform' ? 'Scroll over the waveform to zoom vertically; double-click to reset to ±1. Zoom changes only the display. Stabilize aligns periodic waves without changing the time window.' : `Hann-windowed FFT · ${spectrum.size} samples. A full-scale sine reads 0 dBFS; display spans −96 to 0 dBFS.`}</p>
    </>}
    {limited && <p className="muted">Monitoring up to 256 connections and four scopes across active sessions.</p>}
    <button className="delete-btn" onClick={() => void useEditor.getState().disconnectEdge(id)}>Disconnect wire</button>
  </div>;
}
