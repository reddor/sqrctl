import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';
import { bankFor, type MusicalPattern } from '../editor/sequencing';
import { movePoint, regionOf, type Region, type SampleFile } from '../editor/samples';
import { editWave, waveTempo } from '../editor/waves';
import { ParameterNumber } from './ParameterControl';
import { SampleWaveform } from './SampleWaveform';
import { useSamplePreview } from './useSamplePreview';
import { droppedSound } from '../editor/sampleDrag';
import { WavePreview } from './WavePreview';
import './sampler.css';

export function WaveBadge({ node }: { node: EngineNode }) {
  const bank = bankFor(node);
  const pattern = bank.patterns.find(p => p.id === bank.clips[0]?.pattern) ?? bank.patterns[0];
  return <button className="sample-badge nodrag nopan" title="Open Wave pattern or drop a WAV here"
    onDoubleClick={e => e.stopPropagation()} onClick={e => {
      e.stopPropagation();
      if (pattern) useEditor.getState().openPattern(node.id, pattern.id);
      else useEditor.getState().setWorkspace('arrange');
    }}>
    {pattern ? <WavePreview pattern={pattern} /> : <span>Drop a WAV</span>}
    <small>Wave · {bank.patterns.length} ↗</small>
  </button>;
}

export function WaveProperties({ node }: { node: EngineNode }) {
  const importing = useEditor(s => s.importingSample);
  const input = useRef<HTMLInputElement>(null);
  const load = (file?: File) => {
    if (file) void useEditor.getState().importWave(file, { nodeId: node.id });
  };
  return <section className="prop-section wave-properties" onDragOver={e => e.preventDefault()} onDrop={e => {
    e.preventDefault(); e.stopPropagation();
    void droppedSound(e.dataTransfer).then(load).catch(useEditor.getState().reportError);
  }}>
    <input hidden ref={input} type="file" accept=".wav,audio/wav" onChange={e => { load(e.target.files?.[0]); e.target.value = ''; }} />
    <button className="sample-file" disabled={importing} onClick={() => input.current?.click()}>{importing ? 'Loading…' : 'Drop a WAV or choose a file'}</button>
    {bankFor(node).patterns.map(p => <button key={p.id} onClick={() => useEditor.getState().openPattern(node.id, p.id)}>
      {p.name}<WavePreview pattern={p} />
    </button>)}
    <p className="muted">Place a pattern in Arrange or launch it in Live. Connect the stereo output to a mixer channel.</p>
    <button onClick={() => useEditor.getState().setWorkspace('arrange')}>Open Arrange ↗</button>
  </section>;
}

function WaveSource({ node, pattern, sample }: { node: EngineNode; pattern: MusicalPattern; sample: SampleFile }) {
  const cursor = useRef<HTMLDivElement>(null);
  const preview = useSamplePreview(sample, cursor);
  const [draft, setDraft] = useState<Region | null>(null);
  const [error, setError] = useState('');
  const tempo = useEditor(s => s.document ? waveTempo(s.document, s.engineStatus?.tempo) : 120);
  const muted = useEditor(s => !s.connected || (s.localAudio && !s.audible));
  const bank = bankFor(node), region = draft ?? regionOf(pattern, sample.frames);
  const loop = pattern.loop !== false;
  const seconds = (region.endFrame - region.startFrame) / sample.rate;
  const natural = seconds * tempo / 60;
  const speed = natural / pattern.length;
  const audition = () => preview.audition(region, loop, speed, .8);
  const source = JSON.stringify(pattern);
  useEffect(() => {
    setDraft(null);
    if (preview.playing && !muted) audition();
    else preview.stop();
  }, [source, muted, tempo]);
  const commit = async (changes: Partial<MusicalPattern>) => {
    setError('');
    try {
      const data = editWave(bank, { ...pattern, ...changes });
      if (!await useEditor.getState().setNodeData(node.id, data, JSON.stringify(node.data)))
        setError('Could not apply the change. Check the current pattern and try again.');
    } catch (reason) { setError(String(reason)); }
  };
  const trim = ({ startFrame, endFrame }: Region) => void commit({ startFrame, endFrame });
  return <>
    <div className="sample-row">
      <span>{sample.channels === 1 ? 'Mono' : 'Stereo'} · {sample.rate} Hz · {seconds.toFixed(3)} s selected</span>
      <span>{Number(speed.toPrecision(4))}× at {Number(tempo.toFixed(2))} BPM</span>
    </div>
    {!sample.cached && <span className="warning">WAV available for this session only. Keep the original file.</span>}
    {(error || preview.error) && <div role="alert" className="prop-error">{error || preview.error}</div>}
    {preview.buffer ? <SampleWaveform buffer={preview.buffer} region={region} loop={false} cursor={cursor}
      onDraft={setDraft} onCommit={trim} /> : !preview.error && <p className="muted">Preparing waveform…</p>}
    <div className="sample-fields tuning">
      {(['startFrame', 'endFrame'] as const).map(key => {
        const label = key === 'startFrame' ? 'Start' : 'End';
        return <label className="trim" key={key}>{label} <small>frames</small>
          <ParameterNumber label={label + ' frame'} value={region[key]} onCommit={n => {
            if (n !== region[key]) trim(movePoint(region, key, n, sample.frames));
          }} />
        </label>;
      })}
      <label>Pattern length <small>beats</small>
        <ParameterNumber label="Pattern length in beats" value={Number(pattern.length.toPrecision(9))}
          onCommit={n => { if (n !== Number(pattern.length.toPrecision(9))) void commit({ length: n }); }} />
      </label>
    </div>
    <div className="sample-actions">
      <button className="primary" disabled={!preview.buffer || muted} title={muted ? 'Unmute to audition' : 'Preview the selected source at project tempo'}
        onClick={() => preview.playing ? preview.stop() : audition()}>{preview.playing ? '■ Stop preview' : '▶ Audition'}</button>
      <label><input type="checkbox" checked={loop} onChange={e => void commit({ loop: e.target.checked })} /> Loop in Live</label>
      <button onClick={() => trim(regionOf({}, sample.frames))}>Reset trim</button>
      <button title="Set the pattern length to play at the original rate at this tempo" onClick={() => void commit({ length: natural })}>Use natural length</button>
    </div>
    <div className="sample-hint">The selected audio fits the pattern length. Changing tempo or length changes pitch.
      Linked clips keep their timeline edges. Set Loop on each clip in Arrange.</div>
  </>;
}

export function WaveEditor() {
  const selection = useEditor(s => s.waveDialog);
  const node = useEditor(s => s.document?.nodes.find(n => n.id === selection?.nodeId && n.type === 'sequencer.wave'));
  const pattern = node && bankFor(node).patterns.find(p => p.id === selection?.patternId);
  const sample = useEditor(s => s.samples.get(pattern?.asset ?? ''));
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => useEditor.setState({ waveDialog: null });
  useEffect(() => {
    if (selection && !pattern) close();
    else if (selection) dialog.current?.showModal();
  }, [selection, !!pattern]);
  if (!node || !pattern) return null;
  return <dialog className="sampler-dialog" aria-label="Wave editor" ref={dialog} onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <section className="sample-editor">
      <div className="sample-row"><strong>{pattern.name} <span>· Wave pattern</span></strong><button onClick={close}>Done</button></div>
      {sample ? <WaveSource key={pattern.id + sample.id} node={node} pattern={pattern} sample={sample} /> :
        <p>Source unavailable in this browser. Import the original WAV in Patch to preview and edit it. Sample ID {pattern.asset}</p>}
    </section>
  </dialog>;
}
