import { useEffect, useState } from 'react';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';
import { harmonicFrames, harmonicRecipe, waveform } from '../editor/wavetable';

export function WavetableEditor({ node }: { node: EngineNode }) {
  const source = JSON.stringify(node.data);
  const [base, setBase] = useState(source);
  const [frames, setFrames] = useState(() => harmonicFrames(node.data));
  const [selected, setSelected] = useState(0);
  const [harmonic, setHarmonic] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (!dirty) { setFrames(harmonicFrames(JSON.parse(source))); setBase(source); } }, [source, dirty]);
  const index = Math.min(selected, frames.length - 1), frame = frames[index];
  const change = (next: number[][]) => { setFrames(next); setDirty(true); setError(''); };
  const replace = (next: number[]) => change(frames.map((f, i) => i === index ? next : f));
  const put = (h: number, n: number) => { if (Number.isFinite(n)) replace(frame.map((v, i) => i === h ? Math.round(Math.max(-32767, Math.min(32767, n))) : v)); };
  const reload = () => { setFrames(harmonicFrames(node.data)); setBase(source); setDirty(false); setError(''); };
  const apply = async () => {
    if (source !== base) { setError('Wavetable changed elsewhere. Reload before applying this draft.'); return; }
    setPending(true);
    try {
      if (await useEditor.getState().setNodeData(node.id, { ...JSON.parse(base), frames }, base)) {
        const saved = useEditor.getState().document?.nodes.find(n => n.id === node.id)?.data ?? { ...JSON.parse(base), frames };
        setFrames(harmonicFrames(saved)); setBase(JSON.stringify(saved)); setDirty(false); setError('');
      } else setError(useEditor.getState().lastError ?? 'Could not apply wavetable.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setPending(false); }
  };
  return <section className="prop-section wavetable-editor" aria-label="Wavetable editor">
    <div className="section-title">Harmonic frames{dirty && ' · unapplied'}</div>
    <p className="muted">Position blends between frames. Negative harmonics invert their phase. Higher notes automatically use fewer harmonics.</p>
    <fieldset disabled={pending}>
      <div className="wave-frame-controls">
        <label>Frame <select aria-label="Wavetable frame" value={index} onChange={e => setSelected(Number(e.target.value))}>{frames.map((_, i) => <option key={i} value={i}>{i + 1} / {frames.length}</option>)}</select></label>
        <button className="tiny" disabled={frames.length === 8} onClick={() => { change([...frames, [...frame]]); setSelected(frames.length); }}>Duplicate frame</button>
        <button className="tiny" disabled={frames.length === 1} onClick={() => { change(frames.filter((_, i) => i !== index)); setSelected(Math.max(0, index - 1)); }}>Remove frame</button>
      </div>
      <svg className="wave-preview" viewBox="0 0 256 100" role="img" aria-label={`Waveform preview, frame ${index + 1}`}><path className="wave-zero" d="M0 50H256" /><polyline points={waveform(frame).map((v, i) => `${i},${50 - 46 * v}`).join(' ')} /></svg>
      <div className="harmonic-bars" aria-label="Harmonics">
        {frame.map((value, h) => <input key={h} type="range" min={-32767} max={32767} step={1} value={value}
          aria-label={`Harmonic ${h + 1}`} title={`H${h + 1}: ${(value / 32767).toFixed(3)}`} onFocus={() => setHarmonic(h)} onChange={e => { setHarmonic(h); put(h, Number(e.target.value)); }} />)}
      </div>
      <div className="wave-harmonic-value"><span>Harmonic {harmonic + 1}</span><input aria-label="Selected harmonic amplitude" type="number" min={-1} max={1} step={.01} value={Number((frame[harmonic] / 32767).toFixed(4))} onChange={e => put(harmonic, Number(e.target.value) * 32767)} /><span>−1 to 1</span></div>
      <div className="wave-frame-controls">{['Sine', 'Saw', 'Odd', 'Organ'].map(name => <button className="tiny" key={name} onClick={() => replace(harmonicRecipe(name))}>{name}</button>)}<button className="tiny" onClick={() => replace(Array(32).fill(0))}>Clear frame</button></div>
      <p className="muted">{frames.length} of 8 frames · 32 harmonics per frame</p>
      {dirty && source !== base && <p className="prop-error">Settings changed elsewhere. Your draft is preserved; reload before applying.</p>}
      <div className="selection-actions"><button className="tiny" disabled={!dirty || source !== base} onClick={() => void apply()}>Apply wavetable</button>{dirty && <button className="tiny" onClick={reload}>Reload wavetable</button>}</div>
      {error && <p role="alert" className="prop-error">{error}</p>}
    </fieldset>
  </section>;
}
