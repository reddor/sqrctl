import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditor } from '../editor/store';
import { clamp, movePoint, regionOf, type Point, type Region, type SampleFile } from '../editor/samples';
import type { EngineNode } from '../editor/types';
import { ParameterNumber } from './ParameterControl';
import { SampleWaveform } from './SampleWaveform';
import { useSamplePreview } from './useSamplePreview';
import { droppedSound, isSoundDrag } from '../editor/sampleDrag';
import './sampler.css';

const modes = { oneShot: 'One-shot', gated: 'Gated', loop: 'Sustain loop' };
const modeOf = (node: EngineNode) => (node.data.mode ?? 'oneShot') as keyof typeof modes;
const trim: [Point, string][] = [['startFrame', 'Start'], ['endFrame', 'End']];
const loops: [Point, string][] = [['loopStart', 'Loop start'], ['loopEnd', 'Loop end']];

export function SampleBadge({ node }: { node: EngineNode }) {
  const sample = useEditor(s => s.samples.get(String(node.data.asset)));
  return <button className="sample-badge nodrag nopan" title="Open sampler editor or drop a WAV here"
    onDoubleClick={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); useEditor.getState().openSampler(node.id); }}>
    <svg viewBox="0 0 24 20" aria-hidden="true"><path d="M2 8v4m4-8v12m4-15v18m4-13v8m4-11v14m4-10v6" /></svg>
    <span>{sample?.file.name ?? (node.data.asset ? 'Locate WAV' : 'Drop or choose WAV')}</span>
    <small>{sample ? modes[modeOf(node)] : 'Sampler'} ↗</small>
  </button>;
}

function Playback({ node, sample }: { node: EngineNode; sample: SampleFile }) {
  const { data } = node;
  const [draft, setDraft] = useState<Region | null>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const preview = useSamplePreview(sample, cursor);
  const muted = useEditor(s => !s.connected || (s.localAudio && !s.audible));
  const mode = modeOf(node), loop = mode === 'loop';
  const region = draft ?? regionOf(data, sample.frames);
  const source = JSON.stringify(data);
  const speed = clamp(node.parameters.rate?.[0] ?? 1, 0, 16) * 2 ** (Number(data.tuneCents ?? 0) / 1200);
  const gain = Number(data.gain ?? 1);
  // Audition follows committed edits, never every intermediate pointer move.
  useEffect(() => {
    setDraft(null);
    if (preview.playing && speed && !muted) preview.audition(regionOf(data, sample.frames), loop, speed, gain);
    else preview.stop();
  }, [source, speed, muted]);
  const commit = (changes: Record<string, unknown>) => {
    if (Object.entries(changes).every(([key, value]) => data[key] === value)) return;
    void useEditor.getState().setNodeData(node.id, { ...data, ...changes }, source);
  };
  const seconds = (region.endFrame - region.startFrame) / sample.rate;
  const tuning = (key: string, label: string, initial: number, min: number, max: number) => {
    const value = Number(data[key] ?? initial);
    return <label>{label}<ParameterNumber label={label} value={value}
      onCommit={n => { if (n !== value) commit({ [key]: clamp(key === 'rootNote' ? Math.round(n) : n, min, max) }); }} /></label>;
  };
  return <>
    <div className="sample-actions">
      <button className={'sample-audition' + (preview.playing ? ' playing' : '')} disabled={!preview.buffer || !speed || muted}
        title={muted ? 'Enable audio to audition' : speed ? 'Hear this region at the root note in your browser' : 'Raise Rate above zero to audition'}
        onClick={() => preview.playing ? preview.stop() : preview.audition(region, loop, speed, gain)}>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d={preview.playing ? 'M1 1h10v10H1Z' : 'M2 0L12 6 2 12Z'} /></svg>
        {preview.playing ? 'Stop' : 'Audition'}
      </button>
      <select aria-label="Playback mode" value={mode} onChange={e => commit({ mode: e.target.value })}>
        {Object.entries(modes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </div>
    {preview.error && <div role="alert" className="prop-error">{preview.error}</div>}
    {preview.buffer ? <SampleWaveform buffer={preview.buffer} region={region} loop={loop} cursor={cursor}
      onDraft={setDraft} onCommit={commit} /> : !preview.error && <p className="muted">Preparing waveform…</p>}
    <div className="sample-row">
      <strong>Region <span>· {seconds.toFixed(3)} s</span></strong>
      <button className="tiny" title="Reset trim and loop to the whole WAV" onClick={() => commit(regionOf({}, sample.frames))}>Reset points</button>
    </div>
    <div className="sample-fields">
      {[...trim, ...(loop ? loops : [])].map(([key, label]) =>
        <label key={key} className={key.startsWith('loop') ? 'loop' : 'trim'}>{label} <small>frames</small>
          <ParameterNumber label={label + ' frame'} value={region[key]} onCommit={n => {
            if (n !== region[key]) commit(movePoint(region, key, n, sample.frames));
          }} />
        </label>)}
    </div>
    <div className="sample-fields tuning">
      {tuning('rootNote', 'Root MIDI', 60, 0, 127)}
      {tuning('tuneCents', 'Cents', 0, -1200, 1200)}
      {tuning('gain', 'Gain ×', 1, 0, 4)}
    </div>
    <div className="sample-hint">
      {loop ? 'Hold gate to loop between L1 and L2. Release to play the tail.' :
        mode === 'gated' ? 'Release the gate to fade out over 3 ms.' : 'Each rising gate restarts the region. It plays through note-off.'}
      {' '}Pitch is in Hz. Zero plays the root note.
    </div>
  </>;
}

export function SamplerEditor({ node, onLocate }: { node: EngineNode; onLocate: (id: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [over, setOver] = useState(false);
  const sample = useEditor(s => s.samples.get(String(node.data.asset)));
  const loading = useEditor(s => s.importingSample);
  const expanded = useEditor(s => s.samplerDialog === node.id);
  const error = useEditor(s => s.lastError);
  const unwired = useEditor(s => node.parent === 'root' && !s.document?.connections.some(c => c.from === node.id || c.to === node.id));
  const makeInstrument = async (pitched: boolean) => {
    const keys = await useEditor.getState().wrapSampler(node.id, pitched);
    if (keys) onLocate(keys);
  };
  const close = () => useEditor.getState().openSampler(null);
  const clear = () => {
    const data = { ...node.data };
    for (const key of ['asset', 'startFrame', 'endFrame', 'loopStart', 'loopEnd']) delete data[key];
    void useEditor.getState().setNodeData(node.id, data, JSON.stringify(node.data));
  };
  useEffect(() => { if (expanded) dialog.current?.showModal(); }, [expanded]);
  const choose = (file?: File) => { if (file) void useEditor.getState().importSample(file, { id: node.id }); };
  const content = <section className={'sample-editor' + (over ? ' over' : '')} aria-label="Sampler"
    onDragOver={e => { if (isSoundDrag(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); } }}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
    onDrop={e => {
      e.preventDefault(); e.stopPropagation(); setOver(false);
      void droppedSound(e.dataTransfer).then(choose).catch(useEditor.getState().reportError);
    }}>
    <div className="sample-row">
      <strong>Sampler</strong>
      <div className="sample-actions">
        {!!node.data.asset && <button className="tiny" title="Remove WAV and keep the sampler wired" onClick={clear}>Clear WAV</button>}
        <button className="tiny" onClick={() => expanded ? close() : useEditor.getState().openSampler(node.id)}>{expanded ? 'Done' : 'Expand ↗'}</button>
      </div>
    </div>
    <input hidden ref={input} aria-label="Choose sample WAV" type="file" accept=".wav,audio/wav,audio/x-wav"
      onChange={e => { choose(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
    <button className={'sample-file' + (sample ? '' : ' empty-file')} disabled={loading} onClick={() => input.current?.click()}
      title={sample ? 'Replace WAV and reset trim and loop points' : 'Choose PCM16, PCM24 or float32 WAV'}>
      <span><b>{loading ? 'Preparing WAV…' : sample?.file.name ?? (node.data.asset ? 'Locate or replace WAV' : 'Drop or choose a WAV')}</b>
        <small>{sample ? [sample.channels === 1 ? 'Mono' : 'Stereo', sample.rate / 1000 + ' kHz', (sample.frames / sample.rate).toFixed(3) + ' s'].join(' · ')
          : node.data.asset ? String(node.data.asset).slice(0, 19) + '…' : 'Mono or stereo · PCM16, PCM24 or float32'}</small></span>
      {sample && <span>Replace</span>}
    </button>
    {over && <div className="sample-drop">{sample ? 'Replace WAV and reset points' : 'Load WAV'}</div>}
    {expanded && error && <div role="alert" className="prop-error">{error}</div>}
    {sample && <>
      <Playback key={sample.id} node={node} sample={sample} />
      {unwired && <div className="sample-starter">
        <strong>Make instrument</strong>
        <div className="sample-hint">Move this sampler into an eight-voice instrument with a keyboard, velocity and mixer channel.</div>
        <div className="sample-actions">
          <button onClick={() => void makeInstrument(true)}>Pitched</button>
          <button onClick={() => void makeInstrument(false)}>Fixed pitch</button>
        </div>
      </div>}
      <div className={'sample-hint' + (sample.cached ? '' : ' warning')}>{sample.cached ? 'Cached in this browser.' : 'Cache unavailable. Keep the WAV to reopen this patch.'} Project JSON stores only the sample ID.</div>
    </>}
  </section>;
  return expanded ? createPortal(<dialog className="sampler-dialog" ref={dialog} aria-label="Sample editor"
    onCancel={close} onKeyDown={e => e.stopPropagation()}>{content}</dialog>, document.body) : content;
}
