import { useMemo, useState } from 'react';
import type { EngineDocument } from '../editor/types';
import { useConnectionMonitor, type ConnectionScope } from '../editor/monitor';
import { scopeView } from '../editor/scope';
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
  const capture = frozen ?? (live?.id === id ? live : null);
  const view = useMemo(() => scopeView(capture?.samples ?? [], capture?.sampleRate ?? 12000, stabilize, milliseconds), [capture, stabilize, milliseconds]);
  if (!connection) return null;
  const source = document.nodes.find((n) => n.id === connection.from), target = document.nodes.find((n) => n.id === connection.to);
  const peak = Math.max(1e-4, ...view.channels.flat().map(Math.abs)) * 1.1;
  const midi = source && descriptorFor(document, source, types)?.outputs.find((p) => p.id === connection.output)?.kind === 'midi';
  return <div className="connection-inspector" aria-label="Connection inspector">
    <div className="prop-title">Connection</div>
    <p className="connection-endpoints"><strong>{source?.name || source?.type}</strong> · {connection.output}<span>↓</span><strong>{target?.name || target?.type}</strong> · {connection.input}</p>
    <div className="section-heading"><h4>{midi ? 'MIDI activity' : 'Signal scope'}</h4><span className={`connection-status${reading?.active ? ' active' : ''}`}>{reading?.active ? 'Active' : 'Idle'}</span></div>
    {reason ? <p className="muted">{reason}</p> : reading && !reading.available ? <p className="muted">This connection is outside the rendered signal path.</p> : !running && !frozen ? <p className="muted">Waiting for the renderer. Press Play to start the local engine, or run the native server with live audio.</p> : null}
    {midi ? <div className="midi-peek"><strong>{reading?.events ? midiMessage(reading.message) : 'Waiting for MIDI'}</strong><p className="muted">{reading?.events ?? 0} events since monitoring began</p></div> : <>
      <svg className="connection-scope" viewBox="0 0 600 220" role="img" aria-label="Live connection waveform">
        {[40, 80, 120, 160, 200].map((y) => <path key={y} d={`M12 ${y}H588`} className="curve-grid" />)}
        {[12, 156, 300, 444, 588].map((x) => <path key={x} d={`M${x} 16V204`} className="curve-grid" />)}
        <path d="M12 110H588" className="scope-zero" />
        {view.channels.map((samples, c) => <path key={c} className="curve-line" style={{ stroke: c ? 'var(--midi)' : 'var(--signal)' }} d={samples.map((v, i) => `${i ? 'L' : 'M'}${12 + i / 255 * 576} ${110 - v / peak * 90}`).join(' ')} />)}
        {!view.channels.length && <text x="300" y="105" textAnchor="middle">Waiting for samples</text>}
      </svg>
      <div className="scope-controls"><label><input type="checkbox" checked={stabilize} onChange={(e) => setStabilize(e.target.checked)} />Stabilize</label>
        <select aria-label="Scope time window" disabled={!!view.frequency} value={milliseconds} onChange={(e) => setMilliseconds(Number(e.target.value))}><option value={20}>20 ms</option><option value={50}>50 ms</option><option value={100}>100 ms</option></select>
        <button disabled={!capture} aria-pressed={!!frozen} onClick={() => setFrozen(frozen ? null : capture)}> {frozen ? 'Resume' : 'Freeze'}</button></div>
      <div className="scope-caption"><strong>{view.frequency ? `≈ ${number(view.frequency)} Hz` : view.steady ? 'Steady value / DC' : 'Free running'}</strong><span>{number(view.duration)} ms{frozen ? ' · Frozen' : ''}</span></div>
      {reading?.ready && <dl className="scope-values"><div><dt>Peak</dt><dd>{number(reading.peak)}</dd></div><div><dt>RMS</dt><dd>{number(reading.rms)}</dd></div><div><dt>Value</dt><dd>{number(reading.value)}</dd></div></dl>}
      <p className="muted scope-help">{reading?.channels === 1 ? 'Mono' : `${reading?.channels ?? 0} channels · green L, purple R`}{(reading?.channels ?? 0) > 2 ? ' · showing the first two' : ''}. {reading?.voice ? 'Scope: newest sounding voice. Activity: all voices.' : 'Source signal before the receiving node.'} Periodic signals align to a rising crossing; irregular signals remain free running.</p>
    </>}
    {limited && <p className="muted">Monitoring up to 256 connections and four scopes across active sessions.</p>}
    <button className="delete-btn" onClick={() => void useEditor.getState().disconnectEdge(id)}>Disconnect wire</button>
  </div>;
}
