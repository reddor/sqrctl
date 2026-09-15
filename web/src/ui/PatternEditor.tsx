import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { patternDraft, patternError, patternLoops } from '../editor/patterns';
import type { EngineNode } from '../editor/types';
import { AutomationEditor } from './AutomationEditor';
import { SequencerEditor } from './SequencerEditor';
import { PatternField } from './PatternField';
import { bankFor } from '../editor/sequencing';

export function PatternEditor({ initialNode, patternId, docked = false }: { initialNode: EngineNode; patternId?: string | null; docked?: boolean }) {
  const node = useEditor((s) => s.document?.nodes.find((n) => n.id === initialNode.id));
  const connected = useEditor((s) => s.connected);
  const take = useEditor(s => s.engineStatus?.sequencing?.take);
  const playback = useEditor(s => s.engineStatus?.sequencing?.lanes[initialNode.id]);
  const recording = !!take && ['pending', 'recording', 'finishing'].includes(take.state);
  const playing = useEditor((s) => s.playing), audible = useEditor((s) => s.audible), local = useEditor((s) => s.localAudio);
  const automation = initialNode.type === 'automation', dialog = useRef<HTMLDialogElement>(null);
  const bank = Array.isArray(initialNode.data.patterns);
  const read = (current: EngineNode) => bank ? bankFor(current).patterns.find(p => p.id === patternId) ?? bankFor(current).patterns[0] : current.data;
  const source = JSON.stringify(node?.data);
  const [base, setBase] = useState(source), [data, setData] = useState(() => patternDraft(initialNode.type, read(initialNode)));
  const [saved, setSaved] = useState(JSON.stringify(data)), [snap, setSnap] = useState(.25);
  const [pending, setPending] = useState(false), [error, setError] = useState(''), [generation, setGeneration] = useState(0);
  const dirty = JSON.stringify(data) !== saved, stale = source !== base, invalid = patternError(initialNode.type, data);
  const reset = (current: EngineNode, resetView = false) => { const draft = patternDraft(current.type, read(current)); setData(draft); setSaved(JSON.stringify(draft)); setBase(JSON.stringify(current.data)); setError(''); if (resetView) setGeneration((n) => n + 1); };
  useEffect(() => { if (!docked) dialog.current?.showModal(); }, [docked]);
  useEffect(() => { if (node && stale && !dirty) reset(node, true); }, [source, stale, dirty]);
  const close = () => { if (!pending) { dialog.current?.close(); useEditor.getState().closePattern(); } };
  useEffect(() => { if (bank && node && patternId && !bankFor(node).patterns.some(p => p.id === patternId)) close(); }, [source, patternId]);
  const clips = data.clips as { beat: number; repeats?: number; transpose?: number }[] | undefined;
  const content = <form onSubmit={(e) => {
      e.preventDefault();
      if (!node || pending || !connected || !dirty) return;
      if (stale) { setError('This node changed elsewhere. Reload its settings before applying.'); return; }
      if (invalid) { setError(invalid); return; }
      setPending(true);
      let next = bank ? { ...node.data, patterns: bankFor(node).patterns.map(p => p.id === data.id ? data : p) } : data;
      if (bank && automation) {
        const width = (data.points as { values: number[] }[])[0].values.length;
        const resize = (values: number[]) => Array.from({ length: width }, (_, i) => values[i % values.length]);
        next = { ...next, idle: resize(bankFor(node).idle ?? [0]), patterns: (next.patterns as Record<string, unknown>[]).map(p => ({ ...p, points: (p.points as { beat: number; values: number[] }[]).map(point => ({ ...point, values: resize(point.values) })) })) };
      }
      void useEditor.getState().setNodeData(node.id, next, base).then((ok) => {
        const current = useEditor.getState().document?.nodes.find((n) => n.id === node.id);
        if (ok && current) reset(current); else setError(useEditor.getState().lastError ?? 'Could not apply the pattern.');
      }).finally(() => setPending(false));
    }} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); e.currentTarget.requestSubmit(); } }}>
      <header className="pattern-heading"><div><span className="pattern-eyebrow">{automation ? 'Automation · signal output' : 'Sequencer · MIDI input / output'}</span><h2>{bank ? String(data.name) : node?.name || initialNode.name || initialNode.type}</h2></div><button type="button" aria-label="Close editor" disabled={pending} onClick={close}>×</button></header>
      <div className="pattern-content"><fieldset disabled={pending || !node || !connected || recording}>
        <div className="pattern-tools pattern-main-tools">
          {bank && <label>Name<input aria-label="Pattern name" value={String(data.name ?? '')} maxLength={128} onChange={e => setData({ ...data, name: e.target.value })} /></label>}
          <PatternField label="Length (beats)" value={Number(data.length)} min={automation ? .001 : .015625} max={automation ? 1e6 : 65536} onChange={(length) => setData({ ...data, length })} />
          <label>Snap<select aria-label="Snap" value={snap} onChange={(e) => setSnap(Number(e.target.value))}>{[[0, 'Off'], [.0625, '1/16 beat'], [.125, '1/8 beat'], [.25, '1/4 beat'], [.5, '1/2 beat'], [1, '1 beat']].map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>
          <label className="pattern-check"><input type="checkbox" checked={patternLoops(initialNode.type, data)} onChange={(e) => setData({ ...data, loop: e.target.checked })} />{clips ? 'Loop arrangement' : 'Loop'}</label>
          {automation && !bank && <label className="pattern-check"><input type="checkbox" checked={data.enabled !== false} onChange={(e) => setData({ ...data, enabled: e.target.checked })} />Enabled</label>}
          {bank ? <button type="button" onClick={() => void useEditor.getState().launchPatterns([{ nodeId: initialNode.id, ...(playback?.mode === 1 && playback.patternId === data.id ? { action: 'stop' as const } : { patternId: String(data.id), loop: data.loop !== false }) }], 0)}>{playback?.mode === 1 && playback.patternId === data.id ? 'Stop preview' : 'Preview pattern'}</button> : <button type="button" onClick={() => void (playing ? useEditor.getState().stop() : useEditor.getState().play())}>{playing ? 'Stop' : 'Play'}</button>}
          {bank && !automation && <button type="button" disabled={dirty} title="Record the MIDI input into a new pattern" onClick={() => void useEditor.getState().recordPerformance(initialNode.id)}>● Record MIDI input</button>}
          {local && <button type="button" aria-pressed={audible} onClick={() => void useEditor.getState().setAudible(!audible)}>{audible ? 'Audible' : 'Muted'}</button>}
          <span className="pattern-summary">{bank ? 'Linked clips share this pattern. Make a clip unique to edit a variation.' : automation ? 'Out follows transport playback; stopped or disabled uses the first point.' : 'Notes share the transport tempo. Overlapping notes create chords.'}</span>
        </div>
        {automation ? <AutomationEditor key={generation} data={data} change={(next) => { if (!pending && node && connected) setData(next); }} snap={snap} /> : <SequencerEditor key={generation} data={data} change={(next) => { if (!pending && node && connected) setData(next); }} snap={snap} />}
        {!automation && !bank && <details className="pattern-clips"><summary>Arrangement placements {clips ? `(${clips.length})` : '(single pattern)'}</summary>
          <p className="muted">Each placement starts the pattern at a song beat, with optional repeats and transposition. Editing notes preserves these placements.</p>
          {clips?.map((clip, i) => <div className="pattern-tools" key={i}>
            <PatternField label={`Placement ${i + 1} beat`} value={clip.beat} min={0} max={1e6} onChange={(beat) => setData({ ...data, clips: clips.map((c, j) => j === i ? { ...c, beat } : c) })} />
            <PatternField label={`Placement ${i + 1} repeats`} value={clip.repeats ?? 1} min={1} max={1024} step={1} onChange={(repeats) => setData({ ...data, clips: clips.map((c, j) => j === i ? { ...c, repeats } : c) })} />
            <PatternField label={`Placement ${i + 1} transpose`} value={clip.transpose ?? 0} min={-127} max={127} step={1} onChange={(transpose) => setData({ ...data, clips: clips.map((c, j) => j === i ? { ...c, transpose } : c) })} />
            <button type="button" onClick={() => { const next = { ...data }; if (clips.length === 1) delete next.clips; else next.clips = clips.filter((_, j) => j !== i); setData(next); }}>Remove placement</button>
          </div>)}
          <button type="button" disabled={Number(clips?.length ?? 0) >= 256} onClick={() => setData({ ...data, clips: [...(clips ?? []), { beat: 0, repeats: 1, transpose: 0 }] })}>Add placement</button>
          {data.songLength !== undefined && <PatternField label="Song length (beats)" value={Number(data.songLength)} min={Number(data.length)} max={1e6} onChange={(songLength) => setData({ ...data, songLength })} />}
        </details>}
      </fieldset>
      {stale && dirty && <p role="alert" className="prop-error">Settings changed elsewhere. Your draft is kept here; reload to use the current version.</p>}
      {(error || invalid) && <p role="alert" className="prop-error">{error || invalid}</p>}
      </div>
      <footer className="pattern-footer"><span className="muted">{pending ? 'Applying…' : dirty ? 'Unsaved draft · Apply to hear changes' : 'Up to date'} · Ctrl/Cmd+Enter applies</span><div>
        {node && (dirty || stale) && <button type="button" disabled={pending} onClick={() => reset(node, true)}>Reload settings</button>}
        <button type="button" disabled={pending} onClick={close}>{dirty ? 'Discard & close' : 'Close'}</button>
        <button className="primary" type="submit" disabled={pending || !dirty || !!invalid || stale || !node || !connected || recording}>Apply changes</button>
      </div></footer>
    </form>;
  return docked ? <section className="pattern-dock" aria-label={automation ? 'Automation editor' : 'Sequencer editor'}>{content}</section> : <dialog ref={dialog} className="pattern-dialog" aria-label={automation ? 'Automation editor' : 'Sequencer editor'} onCancel={(e) => { e.preventDefault(); close(); }}>{content}</dialog>;
}
