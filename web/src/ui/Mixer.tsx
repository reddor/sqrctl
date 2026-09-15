import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AuxSend } from './AuxSend';
import { useEditor } from '../editor/store';
import { useConnectionMonitor, type ConnectionReading } from '../editor/monitor';
import { isAuxBus, mixerAuxBuses, mixerChannels, mixerName, mixerPath, mixerProbe, mixerTarget } from '../editor/mixer';
import type { EngineDocument, EngineNode } from '../editor/types';
import './mixer.css';

const db = (value: number) => value > 0 ? 20 * Math.log10(value) : -Infinity;
const dbText = (value: number) => value > 0 ? `${db(value).toFixed(1)} dB` : '−∞ dB';
const meterHeight = (value: number) => Math.max(0, Math.min(100, (db(value) + 60) / 60 * 100));

export function MixerRouting({ node }: { node: EngineNode }) {
  const doc = useEditor((s) => s.document), connected = useEditor((s) => s.connected);
  if (!doc || node.type !== 'mixer.channel') return null;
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
        <div className="mixer-meter-rms" style={{ height: `${meterHeight(rms[c])}%`, backgroundColor: rms[c] >= .89 ? '#e56767' : rms[c] >= .5 ? '#d5bb64' : '#66bc8a' }} />
        <div className="mixer-meter-hold" style={{ bottom: `${Math.min(99, meterHeight(holds.current[c].value))}%` }} />
        <span>{c ? 'R' : 'L'}</span>
      </div>)}
    </div>
    <output className="mixer-peak-value" title={ready ? `Peak ${dbText(Math.max(...peaks))}` : 'Meter unavailable'}>{ready ? Math.max(...peaks) > 0 ? db(Math.max(...peaks)).toFixed(1) : '−∞' : '—'}</output>
  </div>;
}

function MixerStrip({ node, doc, index, count }: { node: EngineNode; doc: EngineDocument; index: number; count: number }) {
  const name = mixerName(doc, node), sum = node.type === 'mixer.sum', aux = isAuxBus(node);
  const connected = useEditor((s) => s.connected), selected = useEditor((s) => s.selected === node.id);
  const output = useConnectionMonitor((s) => s.readings[mixerProbe(node.id, 'out')]);
  const input = useConnectionMonitor((s) => s.readings[mixerProbe(node.id, 'in')]);
  const running = useConnectionMonitor((s) => s.running);
  const wired = (port: string) => doc.connections.some((e) => e.to === node.id && e.input === port);
  const auxBuses = mixerAuxBuses(doc);
  return <section className={`mixer-strip${sum ? ' mixer-sum' : ''}${selected ? ' selected' : ''}`} aria-label={`${name} mixer channel`} data-mixer-id={node.id}>
    <header className="mixer-strip-header">
    <div className="mixer-strip-number"><span>{sum ? 'MAIN' : aux ? `AUX ${index + 1}` : String(index + 1).padStart(2, '0')}</span><span className={`mixer-input-light ${running && input?.active ? 'active' : ''}`} title="Input activity before channel controls" /></div>
    <div className="mixer-strip-heading">
      <button className="mixer-reveal" title={`Reveal ${name} in ${mixerPath(doc, node)} (${node.id})`} onClick={() => { useEditor.getState().navigateToGroup(node.parent); useEditor.getState().select(node.id); }}>{name}</button>
      {!sum && !aux && <div className="mixer-order"><button aria-label="Move channel left" disabled={!connected || index === 0} onClick={() => void useEditor.getState().reorderMixer(node.id, -1)}>‹</button><button aria-label="Move channel right" disabled={!connected || index === count - 1} onClick={() => void useEditor.getState().reorderMixer(node.id, 1)}>›</button></div>}
    </div>
    <div className="mixer-path" title={`${mixerPath(doc, node)} · ${node.id}`}>{sum ? 'Stereo out' : mixerPath(doc, node)}</div>
    </header>
    {auxBuses.length > 0 && <div className="mixer-sends" aria-hidden={sum || aux ? true : undefined}>{!sum && !aux && auxBuses.map((bus) => <AuxSend key={bus.id} channel={node} bus={bus} doc={doc} />)}</div>}
    <div className="mixer-strip-controls">
    {sum || aux ? <div className="mixer-sum-routing" title={doc.connections.some((e) => e.from === node.id) ? 'Output follows graph cables' : 'Output disconnected'}>Graph output</div> : <MixerRouting node={node} />}
    {!sum && !aux ? <MixerSlider node={node} port="pan" /> : <div className="mixer-pan-spacer">STEREO</div>}
    <div className="mixer-buttons">{(aux ? [] : ['mute', ...(!sum ? ['solo'] : [])]).map((port) => {
      const active = (node.parameters[port]?.[0] ?? 0) >= .5;
      return <button key={port} className={active ? `is-${port}` : ''} aria-label={port === 'mute' ? 'Mute channel' : 'Solo channel'} aria-pressed={active} disabled={!connected || wired(port)}
        title={wired(port) ? 'Driven by a signal connection' : port === 'mute' ? 'Mute main output and pre/post-fader sends' : 'Solo this channel and its routing paths'}
        onClick={() => void useEditor.getState().setParameter(node.id, port, [active ? 0 : 1])}>{port === 'mute' ? 'M' : 'S'}</button>;
    })}</div>
    <div className="mixer-levels"><MixerSlider node={node} port="gain" vertical /><StereoMeter reading={output} running={running} /></div>
    </div>
  </section>;
}

export function Mixer({ open }: { open: boolean }) {
  const doc = useEditor((s) => s.document);
  const [extraHeight, setExtraHeight] = useState(0);
  const [minHeight, setMinHeight] = useState(315), [fullHeight, setFullHeight] = useState(315), [windowHeight, setWindowHeight] = useState(window.innerHeight);
  const viewport = useRef<HTMLDivElement>(null), tracks = useRef<HTMLDivElement>(null);
  const distanceFromBottom = useRef(0);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const channels = doc ? mixerChannels(doc) : [], auxBuses = doc ? mixerAuxBuses(doc) : [], sum = doc?.nodes.find((n) => n.type === 'mixer.sum');
  const maxHeight = Math.max(minHeight, Math.min(fullHeight, windowHeight - 200));
  const height = Math.min(minHeight + extraHeight, maxHeight);
  const metered = [...channels, ...auxBuses];
  const probeIds = open && sum ? [mixerProbe(sum.id, 'out'), ...metered.map((n) => mixerProbe(n.id, 'out')), mixerProbe(sum.id, 'in'), ...metered.map((n) => mixerProbe(n.id, 'in'))] : [];
  const probeKey = probeIds.join('\n');
  useEffect(() => {
    useConnectionMonitor.setState({ mixerIds: probeKey ? probeKey.split('\n') : [] });
    return () => { useConnectionMonitor.setState({ mixerIds: [] }); };
  }, [probeKey]);
  const hasSum = !!sum;
  useLayoutEffect(() => {
    const scroller = viewport.current, content = tracks.current;
    if (!open || !scroller || !content) return;
    distanceFromBottom.current = 0;
    const measure = () => {
      const controls = content.querySelector<HTMLElement>('.mixer-strip-controls');
      const header = content.querySelector<HTMLElement>('.mixer-strip-header');
      const panel = scroller.closest<HTMLElement>('.mixer-panel');
      if (controls && header && panel) {
        const chrome = panel.offsetHeight - scroller.clientHeight;
        setMinHeight(header.offsetHeight + controls.offsetHeight + chrome);
        setFullHeight(content.offsetHeight + chrome);
      }
      scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight - distanceFromBottom.current;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(scroller); observer.observe(content);
    measure();
    return () => observer.disconnect();
  }, [open, hasSum]);
  useLayoutEffect(() => {
    const scroller = viewport.current;
    if (scroller) scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight - distanceFromBottom.current;
  }, [height, open, auxBuses.length, channels.length]);
  useEffect(() => {
    const resize = () => setWindowHeight(window.innerHeight);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const setSize = (value: number) => setExtraHeight(Math.max(0, Math.min(maxHeight, value) - minHeight));
  if (!sum || !doc || !open) return null;
  return <section id="global-mixer" className="mixer-panel is-open" aria-label="Global mixer" style={{ height, minHeight }}>
    <div className="mixer-console" ref={viewport} onScroll={(e) => {
      const scroller = e.currentTarget;
      distanceFromBottom.current = Math.max(0, scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
    }}><div className="mixer-tracks" ref={tracks}>
      {channels.map((node, index) => <MixerStrip key={`${node.id}:${node.incarnation}`} node={node} doc={doc} index={index} count={channels.length} />)}
      <div className="mixer-spacer">
      {!channels.length && <div className="mixer-empty"><strong>Your patch, mixed in one place</strong><p>Add a mixer channel from the node palette and connect an instrument’s audio output.</p></div>}
      </div>
      {auxBuses.map((node, index) => <MixerStrip key={`${node.id}:${node.incarnation}`} node={node} doc={doc} index={index} count={auxBuses.length} />)}
      <MixerStrip key={`${sum.id}:${sum.incarnation}`} node={sum} doc={doc} index={0} count={1} />
    </div></div>
    <div className="mixer-resize" role="separator" aria-label="Resize mixer" aria-orientation="horizontal" aria-valuemin={minHeight} aria-valuemax={maxHeight} aria-valuenow={height} tabIndex={0}
      onPointerDown={(e) => { drag.current = { y: e.clientY, height: e.currentTarget.parentElement!.getBoundingClientRect().height }; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { if (drag.current) setSize(drag.current.height + e.clientY - drag.current.y); }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
      onKeyDown={(e) => {
        if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
          e.preventDefault();
          setSize(e.key === 'Home' ? minHeight : e.key === 'End' ? maxHeight : height + (e.key === 'ArrowDown' ? 20 : -20));
        }
      }} />
  </section>;
}
