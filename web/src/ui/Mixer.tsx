import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditor } from '../editor/store';
import { useConnectionMonitor, type ConnectionReading } from '../editor/monitor';
import { channelSends, inInstrument, mixerChannels, mixerName, mixerPath, mixerProbe, mixerTarget } from '../editor/mixer';
import { defaultAddPosition } from '../editor/graph';
import type { EngineDocument, EngineNode } from '../editor/types';
import './mixer.css';

const db = (value: number) => value > 0 ? 20 * Math.log10(value) : -Infinity;
const dbText = (value: number) => value > 0 ? `${db(value).toFixed(1)} dB` : '−∞ dB';
const meterHeight = (value: number) => Math.max(0, Math.min(100, (db(value) + 60) / 60 * 100));

export function MixerRouting({ node }: { node: EngineNode }) {
  const doc = useEditor((s) => s.document), connected = useEditor((s) => s.connected);
  if (!doc || !['mixer.channel', 'mixer.sendto'].includes(node.type)) return null;
  const target = mixerTarget(node);
  return <label className="mixer-routing"><span className="mixer-routing-label">{node.type === 'mixer.channel' ? 'Main output' : 'Send to'}</span>
    <select aria-label={`${node.type === 'mixer.channel' ? 'Main output' : 'Send destination'} for ${mixerName(doc, node)}`} value={target} disabled={!connected}
      title={`${node.type === 'mixer.channel' ? 'Output' : 'Send'}: ${target ? mixerName(doc, doc.nodes.find((n) => n.id === target) ?? node) : 'None'}`}
      onChange={(e) => void useEditor.getState().setMixerTarget(node.id, e.target.value)}>
      <option value="">{node.type === 'mixer.channel' ? 'None · cables only' : 'Unassigned'}</option>
      {node.type === 'mixer.channel' && <option value="mixer-sum">Mixer Sum</option>}
      {mixerChannels(doc).filter((n) => n.id !== node.id).map((n) => <option key={n.id} value={n.id}>{mixerName(doc, n)} · {mixerPath(doc, n)} · {n.id.slice(-6)}</option>)}
    </select>
  </label>;
}

function MixerSlider({ node, port, vertical = false }: { node: EngineNode; port: 'gain' | 'pan'; vertical?: boolean }) {
  const connected = useEditor((s) => s.connected);
  const wired = useEditor((s) => !!s.document?.connections.some((e) => e.to === node.id && e.input === port));
  const [draft, setDraft] = useState<number | null>(null), version = useRef(0);
  const value = draft ?? node.parameters[port]?.[0] ?? (port === 'gain' ? 1 : 0);
  const shown = port === 'gain' ? Math.max(-60, db(value)) : value;
  const label = port === 'gain' ? dbText(value) : value === 0 ? 'Center' : `${Math.round(Math.abs(value) * 100)}% ${value < 0 ? 'L' : 'R'}`;
  const change = (next: number) => {
    setDraft(next); const current = ++version.current;
    void useEditor.getState().setParameter(node.id, port, [next]).then(() => { if (current === version.current) setDraft(null); });
  };
  const end = () => useEditor.getState().endGesture();
  return <div className={`mixer-control ${vertical ? 'mixer-fader' : ''}`}>
    <input type="range" aria-label={port === 'gain' ? 'Channel level' : 'Pan or balance'} title={wired ? 'Driven by a signal connection' : `${label} · Double-click to reset`}
      min={port === 'gain' ? -60 : -1} max={port === 'gain' ? 12 : 1} step={port === 'gain' ? .1 : .01} value={shown} disabled={!connected || wired}
      onPointerDown={() => useEditor.getState().beginGesture()} onPointerUp={end} onPointerCancel={end} onBlur={end}
      onKeyDown={(e) => { if (!e.repeat) useEditor.getState().beginGesture(); }} onKeyUp={end}
      onDoubleClick={() => { if (!wired && connected) change(port === 'gain' ? 1 : 0); }}
      onChange={(e) => { const v = Number(e.target.value); change(port === 'gain' ? v <= -60 ? 0 : Math.pow(10, v / 20) : v); }} />
    <output title={label}>{wired ? 'Linked' : port === 'gain' ? value > 0 ? db(value).toFixed(1) : '−∞' : value === 0 ? 'C' : `${value < 0 ? 'L' : 'R'} ${Math.round(Math.abs(value) * 100)}`}</output>
  </div>;
}

function StereoMeter({ reading, running }: { reading?: ConnectionReading; running: boolean }) {
  const [clipped, setClipped] = useState(false), clipCount = useRef(0);
  const holds = useRef([{ value: 0, until: 0 }, { value: 0, until: 0 }]);
  useEffect(() => {
    if (!reading?.ready) return;
    if ((reading.clips ?? 0) !== clipCount.current && (reading.clips ?? 0) > 0) setClipped(true);
    clipCount.current = reading.clips ?? 0;
  }, [reading?.clips, reading?.ready]);
  const ready = !!reading?.available && !!reading.ready && running;
  const peaks = [0, 1].map((c) => ready ? reading!.peaks?.[c] ?? reading!.peak : 0);
  const rms = [0, 1].map((c) => ready ? reading!.rmsChannels?.[c] ?? reading!.rms : 0);
  const now = performance.now();
  peaks.forEach((peak, c) => {
    const hold = holds.current[c];
    if (!ready) { hold.value = 0; hold.until = 0; }
    else if (peak >= hold.value || now >= hold.until) { hold.value = peak; hold.until = now + 1200; }
  });
  return <div className="mixer-meter-block">
    <button className={`mixer-clip ${clipped ? 'is-clipping' : ''}`} aria-label="Clear clipping indicator" aria-pressed={clipped}
      title="Samples reaching 0 dBFS · Click to clear" onClick={() => setClipped(false)}>{clipped ? 'CLIP' : 'PEAK'}</button>
    <div className="mixer-meters">
      <div className="mixer-meter-scale"><span>0</span><span>−12</span><span>−24</span><span>−48</span></div>
      {[0, 1].map((c) => <div className="mixer-meter" key={c} role="meter" aria-label={`${c ? 'Right' : 'Left'} output level`}
        aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.max(-60, Math.min(0, db(rms[c])))}
        aria-valuetext={ready ? `RMS ${dbText(rms[c])}, peak ${dbText(peaks[c])}` : 'Meter unavailable'}>
        <div className="mixer-meter-peak" style={{ height: `${meterHeight(peaks[c])}%` }} />
        <div className="mixer-meter-rms" style={{ height: `${meterHeight(rms[c])}%` }} />
        <div className="mixer-meter-hold" style={{ bottom: `${Math.min(99, meterHeight(holds.current[c].value))}%` }} />
        <span>{c ? 'R' : 'L'}</span>
      </div>)}
    </div>
    <output className="mixer-peak-value" title={ready ? `Peak ${dbText(Math.max(...peaks))}` : 'Meter unavailable'}>{ready ? Math.max(...peaks) > 0 ? db(Math.max(...peaks)).toFixed(1) : '−∞' : '—'}</output>
  </div>;
}

function MixerSends({ node, doc }: { node: EngineNode; doc: EngineDocument }) {
  const connected = useEditor((s) => s.connected), sends = channelSends(doc, node.id);
  const [open, setOpen] = useState(false), anchor = useRef<HTMLElement>(null), popup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!anchor.current?.contains(e.target as Node) && !popup.current?.contains(e.target as Node)) setOpen(false); };
    const keyboard = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); anchor.current?.focus(); } };
    const resize = () => setOpen(false);
    globalThis.document.addEventListener('pointerdown', outside);
    globalThis.document.addEventListener('keydown', keyboard);
    window.addEventListener('resize', resize);
    return () => { globalThis.document.removeEventListener('pointerdown', outside); globalThis.document.removeEventListener('keydown', keyboard); window.removeEventListener('resize', resize); };
  }, [open]);
  const rect = anchor.current?.getBoundingClientRect();
  return <details className="mixer-sends" open={open}><summary ref={anchor} aria-expanded={open} onClick={(e) => { e.preventDefault(); setOpen(!open); }}>Sends <span>{sends.length || '+'}</span></summary>
    {open && rect && createPortal(<div className="mixer-send-popup" ref={popup} role="dialog" aria-label={`${mixerName(doc, node)} sends`}
      style={{ left: Math.max(8, Math.min(window.innerWidth - 252, rect.left)), bottom: Math.max(8, window.innerHeight - rect.top + 6), maxHeight: Math.max(130, rect.top - 65) }}>
    <div className="mixer-send-heading"><strong>{mixerName(doc, node)} <span>/ Sends</span></strong><button className="tiny" aria-label="Close sends" onClick={() => setOpen(false)}>×</button></div>
    {sends.map(({ node: send, edge }) => <div className="mixer-send" key={send.id}>
      <MixerRouting node={send} />
      <div className="mixer-send-actions">
        <select aria-label="Send tap" value={edge.output} disabled={!connected} onChange={(e) => void useEditor.getState().reconnectEdge(edge.id, node.id, e.target.value, send.id, 'in')}>
          <option value="out">Post-fader</option><option value="pre">Pre-fader</option>
        </select>
        <button className="tiny" aria-label="Delete send" title="Delete send" disabled={!connected} onClick={() => void useEditor.getState().deleteNode(send.id)}>×</button>
      </div>
      <MixerSlider node={send} port="gain" />
    </div>)}
    <select aria-label="Add send" value="" disabled={!connected} onChange={(e) => { if (e.target.value) void useEditor.getState().addMixerSend(node.id, e.target.value); }}>
      <option value="">+ Send to channel…</option>
      {mixerChannels(doc).filter((n) => n.id !== node.id).map((n) => <option key={n.id} value={n.id}>{mixerName(doc, n)} · {mixerPath(doc, n)} · {n.id.slice(-6)}</option>)}
    </select>
    <small>New sends start silent.</small>
    </div>, globalThis.document.body)}
  </details>;
}

function MixerStrip({ node, doc, index, count }: { node: EngineNode; doc: EngineDocument; index: number; count: number }) {
  const name = mixerName(doc, node), sum = node.type === 'mixer.sum';
  const connected = useEditor((s) => s.connected), selected = useEditor((s) => s.selected === node.id);
  const output = useConnectionMonitor((s) => s.readings[mixerProbe(node.id, 'out')]);
  const input = useConnectionMonitor((s) => s.readings[mixerProbe(node.id, 'in')]);
  const running = useConnectionMonitor((s) => s.running);
  const wired = (port: string) => doc.connections.some((e) => e.to === node.id && e.input === port);
  return <section className={`mixer-strip${sum ? ' mixer-sum' : ''}${selected ? ' selected' : ''}`} aria-label={`${name} mixer channel`} data-mixer-id={node.id}>
    <div className="mixer-strip-number"><span>{sum ? 'MAIN' : String(index + 1).padStart(2, '0')}</span><span className={`mixer-input-light ${running && input?.active ? 'active' : ''}`} title="Input activity before channel controls" /></div>
    <div className="mixer-strip-heading">
      <button className="mixer-reveal" title={`Reveal ${name} in ${mixerPath(doc, node)} (${node.id})`} onClick={() => { useEditor.getState().navigateToGroup(node.parent); useEditor.getState().select(node.id); }}>{name}</button>
      {!sum && <div className="mixer-order"><button aria-label="Move channel left" disabled={!connected || index === 0} onClick={() => void useEditor.getState().reorderMixer(node.id, -1)}>‹</button><button aria-label="Move channel right" disabled={!connected || index === count - 1} onClick={() => void useEditor.getState().reorderMixer(node.id, 1)}>›</button></div>}
    </div>
    <div className="mixer-path" title={`${mixerPath(doc, node)} · ${node.id}`}>{sum ? 'Stereo out' : mixerPath(doc, node)}</div>
    {sum ? <div className="mixer-sum-routing" title={doc.connections.some((e) => e.from === node.id) ? 'Output follows graph cables' : 'Output disconnected'}>Graph output</div> : <MixerRouting node={node} />}
    {!sum ? <MixerSlider node={node} port="pan" /> : <div className="mixer-pan-spacer">STEREO</div>}
    <div className="mixer-buttons">{(['mute', ...(!sum ? ['solo'] : [])] as const).map((port) => {
      const active = (node.parameters[port]?.[0] ?? 0) >= .5;
      return <button key={port} className={active ? `is-${port}` : ''} aria-label={port === 'mute' ? 'Mute channel' : 'Solo channel'} aria-pressed={active} disabled={!connected || wired(port)}
        title={wired(port) ? 'Driven by a signal connection' : port === 'mute' ? 'Mute main output and pre/post-fader sends' : 'Solo this channel and its routing paths'}
        onClick={() => void useEditor.getState().setParameter(node.id, port, [active ? 0 : 1])}>{port === 'mute' ? 'M' : 'S'}</button>;
    })}</div>
    <div className="mixer-levels"><MixerSlider node={node} port="gain" vertical /><StereoMeter reading={output} running={running} /></div>
    {sum ? <div className="mixer-sum-hint">MIXER SUM</div> : <MixerSends node={node} doc={doc} />}
  </section>;
}

export function Mixer() {
  const doc = useEditor((s) => s.document), connected = useEditor((s) => s.connected), currentGroup = useEditor((s) => s.currentGroup);
  const [open, setOpen] = useState(true), [height, setHeight] = useState(380), [search, setSearch] = useState('');
  const drag = useRef<{ y: number; height: number } | null>(null);
  const reason = useConnectionMonitor((s) => s.reason), limited = useConnectionMonitor((s) => s.limited);
  const channels = doc ? mixerChannels(doc) : [], sum = doc?.nodes.find((n) => n.type === 'mixer.sum');
  const visible = channels.filter((n) => `${mixerName(doc!, n)} ${mixerPath(doc!, n)}`.toLowerCase().includes(search.toLowerCase()));
  const probeIds = open && sum ? [mixerProbe(sum.id, 'out'), ...visible.map((n) => mixerProbe(n.id, 'out')), mixerProbe(sum.id, 'in'), ...visible.map((n) => mixerProbe(n.id, 'in'))] : [];
  const probeKey = probeIds.join('\n');
  useEffect(() => {
    useConnectionMonitor.setState({ mixerIds: probeKey ? probeKey.split('\n') : [] });
    return () => { useConnectionMonitor.setState({ mixerIds: [] }); };
  }, [probeKey]);
  const setSize = (value: number) => setHeight(Math.max(240, Math.min(window.innerHeight - 200, value)));
  if (!sum || !doc) return null;
  return <section className={`mixer-panel${open ? ' is-open' : ''}`} aria-label="Global mixer" style={open ? { height, maxHeight: '65vh' } : undefined}>
    {open && <div className="mixer-resize" role="separator" aria-label="Resize mixer" aria-orientation="horizontal" aria-valuenow={height} tabIndex={0}
      onPointerDown={(e) => { drag.current = { y: e.clientY, height }; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { if (drag.current) setSize(drag.current.height + drag.current.y - e.clientY); }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
      onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setSize(height + (e.key === 'ArrowUp' ? 20 : -20)); } }} />}
    <div className="mixer-toolbar"><button className="mixer-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '▾' : '▸'} Mixer <span>{channels.length}</span></button>
      {open && <><input type="search" aria-label="Find mixer channel" placeholder="Find channel or group…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="tiny" disabled={!connected} onClick={() => { const parent = inInstrument(doc, currentGroup) ? 'root' : currentGroup; void useEditor.getState().createNode('mixer.channel', defaultAddPosition(doc, parent, useEditor.getState().types), parent); }}>+ Channel</button>
        <span className="mixer-status">{reason || (limited ? 'Meter capacity reached · filter channels to inspect more' : 'RMS / PEAK · dBFS')}</span></>}
    </div>
    {open && <div className="mixer-console"><div className="mixer-tracks">
      {visible.map((node) => <MixerStrip key={`${node.id}:${node.incarnation}`} node={node} doc={doc} index={channels.findIndex((n) => n.id === node.id)} count={channels.length} />)}
      {!visible.length && <div className="mixer-empty"><strong>{channels.length ? 'No matching channels' : 'Your patch, mixed in one place'}</strong><p>{channels.length ? 'Try a channel or parent group name.' : 'Add a mixer channel beside an instrument and connect its audio output. It will appear here and feed Mixer Sum.'}</p></div>}
    </div><MixerStrip key={`${sum.id}:${sum.incarnation}`} node={sum} doc={doc} index={0} count={1} /></div>}
  </section>;
}
