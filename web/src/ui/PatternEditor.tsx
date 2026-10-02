import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { patternDraft, patternError, patternLoops } from '../editor/patterns';
import type { EngineNode } from '../editor/types';
import { AutomationEditor } from './AutomationEditor';
import { SequencerEditor } from './SequencerEditor';
import { PatternField } from './PatternField';
import { bankFor } from '../editor/sequencing';
import { usePatternDraft } from './usePatternDraft';

export interface PatternEditorHandle { applyAndClose(): Promise<boolean>; apply(): Promise<boolean> }

export const PatternEditor = forwardRef<PatternEditorHandle, { initialNode: EngineNode; patternId?: string | null }>(function PatternEditor({ initialNode, patternId }, ref) {
  const node = useEditor((s) => s.document?.nodes.find((n) => n.id === initialNode.id));
  const connected = useEditor((s) => s.connected);
  const take = useEditor(s => s.engineStatus?.sequencing?.take);
  const playback = useEditor(s => s.engineStatus?.sequencing?.lanes[initialNode.id]);
  const recording = !!take && ['pending', 'recording', 'finishing'].includes(take.state);
  const armed = useEditor(s => s.recordArmed);
  const playing = useEditor((s) => s.playing), audible = useEditor((s) => s.audible), local = useEditor((s) => s.localAudio);
  const automation = initialNode.type === 'automation', editor = useRef<HTMLElement>(null);
  const workspace = useEditor(s => s.workspace);
  const [confirmClose, setConfirmClose] = useState(false);
  const pointerGesture = useRef(false);
  const bank = Array.isArray(initialNode.data.patterns);
  const read = (current: EngineNode) => bank ? bankFor(current).patterns.find(p => p.id === patternId) ?? bankFor(current).patterns[0] ?? {} : current.data;
  const source = JSON.stringify(node?.data);
  const [base, setBase] = useState(source);
  const history = usePatternDraft(() => patternDraft(initialNode.type, read(initialNode)));
  const { data, change: setData } = history;
  const [saved, setSaved] = useState(JSON.stringify(data)), [snap, setSnap] = useState(.25);
  const [pending, setPending] = useState(false), [error, setError] = useState(''), [generation, setGeneration] = useState(0);
  const saving = useRef<Promise<boolean> | null>(null);
  const dirty = JSON.stringify(data) !== saved, stale = source !== base, invalid = patternError(initialNode.type, data);
  const reset = (current: EngineNode, resetView = false) => { const draft = patternDraft(current.type, read(current)); history.reset(draft); setSaved(JSON.stringify(draft)); setBase(JSON.stringify(current.data)); setError(''); if (resetView) setGeneration((n) => n + 1); };
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; editor.current?.focus(); return () => { requestAnimationFrame(() => previous?.isConnected && previous.focus({ preventScroll: true })); }; }, []);
  useEffect(() => { if (node && stale && !dirty) reset(node, true); }, [source, stale, dirty]);
  const close = () => { if (!pending) { useEditor.getState().closePattern(); } };
  useEffect(() => { if (bank && node && patternId && !bankFor(node).patterns.some(p => p.id === patternId)) close(); }, [source, patternId]);
  const requestClose = () => dirty ? setConfirmClose(true) : close();
  const clips = data.clips as { beat: number; repeats?: number; transpose?: number }[] | undefined;
  const endGesture = () => { pointerGesture.current = false; history.end(); };
  const apply = (): Promise<boolean> => {
      if (saving.current) return saving.current;
      if (!dirty) return Promise.resolve(true);
      const reason = !node ? 'This pattern is no longer available.' : !connected ? 'Reconnect before applying this draft.' : recording ? 'Finish recording before applying this draft.' : stale ? 'This node changed elsewhere. Reload its settings before applying.' : invalid;
      if (reason || !node) { setError(reason ?? 'Could not apply the pattern.'); return Promise.resolve(false); }
      setPending(true); setError('');
      let next = bank ? { ...node.data, patterns: bankFor(node).patterns.map(p => p.id === data.id ? data : p) } : data;
      if (bank && automation) {
        const width = (data.points as { values: number[] }[])[0].values.length;
        const resize = (values: number[]) => Array.from({ length: width }, (_, i) => values[i % values.length]);
        next = { ...next, idle: resize(bankFor(node).idle ?? [0]), patterns: (next.patterns as Record<string, unknown>[]).map(p => ({ ...p, points: (p.points as { beat: number; values: number[] }[]).map(point => ({ ...point, values: resize(point.values) })) })) };
      }
      saving.current = useEditor.getState().setNodeData(node.id, next, base).then((ok) => {
        const current = useEditor.getState().document?.nodes.find((n) => n.id === node.id);
        if (ok && current) { reset(current); return true; }
        setError(useEditor.getState().lastError ?? 'Could not apply the pattern.'); return false;
      }).catch((error: unknown) => { setError(error instanceof Error ? error.message : String(error)); return false; })
        .finally(() => { saving.current = null; setPending(false); });
      return saving.current;
  };
  const applyAndClose = async () => {
    if (!await apply()) return false;
    useEditor.getState().closePattern(); return true;
  };
  useImperativeHandle(ref, () => ({ applyAndClose, apply }));
  const content = <form onPointerDownCapture={() => { history.end(); pointerGesture.current = true; history.begin(); }} onPointerUp={endGesture} onPointerCancel={endGesture} onLostPointerCapture={endGesture}
    onFocusCapture={e => { if (e.target instanceof HTMLInputElement) history.begin(); }} onBlurCapture={() => { if (!pointerGesture.current) history.end(); }} onSubmit={(e) => {
      e.preventDefault();
      void (confirmClose ? applyAndClose() : apply());
    }} onKeyDown={(e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); e.currentTarget.requestSubmit(); }
      if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) { e.preventDefault(); e.stopPropagation(); if (!pending && !recording) { if (e.shiftKey || e.key.toLowerCase() === 'y') history.redo(); else history.undo(); } }
      if (e.key === 'Escape') { e.preventDefault(); requestClose(); }
    }}>
      <header className="pattern-heading"><div><span className="pattern-eyebrow">{node?.name || initialNode.type} · {automation ? 'Automation' : 'Note pattern'}</span><h2>{bank ? String(data.name) : node?.name || initialNode.name || initialNode.type}</h2></div><div className="pattern-heading-actions"><button type="button" aria-label="Undo draft" title="Undo draft (Ctrl/Cmd Z)" disabled={pending || recording || !history.canUndo} onClick={history.undo}>↶</button><button type="button" aria-label="Redo draft" title="Redo draft (Ctrl/Cmd Shift Z)" disabled={pending || recording || !history.canRedo} onClick={history.redo}>↷</button><button type="button" aria-label="Close editor" disabled={pending} onClick={requestClose}>← Back to {workspace[0].toUpperCase() + workspace.slice(1)}</button></div></header>
      <div className="pattern-content"><fieldset disabled={pending || !node || !connected || recording || armed}>
        <div className="pattern-tools pattern-main-tools">
          {bank && <label>Name<input aria-label="Pattern name" value={String(data.name ?? '')} maxLength={128} onChange={e => setData({ ...data, name: e.target.value })} /></label>}
          <PatternField label="Length (beats)" value={Number(data.length)} min={automation ? .001 : .015625} max={automation ? 1e6 : 65536} onChange={(length) => setData({ ...data, length })} />
          <label>Snap<select aria-label="Snap" value={snap} onChange={(e) => setSnap(Number(e.target.value))}>{[[0, 'Off'], [.0625, '1/16 beat'], [.125, '1/8 beat'], [.25, '1/4 beat'], [.5, '1/2 beat'], [1, '1 beat']].map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>
          <label className="pattern-check"><input type="checkbox" checked={patternLoops(initialNode.type, data)} onChange={(e) => setData({ ...data, loop: e.target.checked })} />{clips ? 'Loop arrangement' : 'Loop'}</label>
          {automation && !bank && <label className="pattern-check"><input type="checkbox" checked={data.enabled !== false} onChange={(e) => setData({ ...data, enabled: e.target.checked })} />Enabled</label>}
          {bank ? <button type="button" onClick={() => void useEditor.getState().launchPatterns([{ nodeId: initialNode.id, ...(playback?.mode === 1 && playback.patternId === data.id ? { action: 'stop' as const } : { patternId: String(data.id), loop: data.loop !== false }) }], 0)}>{playback?.mode === 1 && playback.patternId === data.id ? 'Stop preview' : 'Preview pattern'}</button> : <button type="button" onClick={() => void (playing ? useEditor.getState().stop() : useEditor.getState().play())}>{playing ? 'Stop' : 'Play'}</button>}
          {!automation && <span className="muted">Master keyboard → this sequencer · Global Record adds notes to this pattern</span>}
          {local && <button type="button" aria-pressed={audible} onClick={() => void useEditor.getState().setAudible(!audible)}>{audible ? 'Audible' : 'Muted'}</button>}
          <span className="pattern-summary">{bank ? 'Linked clips share this pattern. Make a clip unique to edit a variation.' : automation ? 'Out follows transport playback; stopped or disabled uses the first point.' : 'Notes share the transport tempo. Overlapping notes create chords.'}</span>
        </div>
        {automation ? <AutomationEditor key={generation} data={data} change={(next) => { if (!pending && !recording && !armed && node && connected) setData(next); }} snap={snap} /> : <SequencerEditor key={generation} data={data} change={(next) => { if (!pending && !recording && !armed && node && connected) setData(next); }} snap={snap} disabled={pending || recording || armed || !node || !connected} />}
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
      {confirmClose && dirty && <div className="pattern-close-warning" role="alert">Keep this draft before returning? Apply it, or choose Discard &amp; close.<button type="button" onClick={() => setConfirmClose(false)}>Keep editing</button></div>}
      <footer className="pattern-footer"><span className="muted">{pending ? 'Applying…' : dirty ? 'Unsaved draft · Apply to hear changes' : recording ? 'Recording · finish the take in the transport' : 'Up to date'} · Ctrl/Cmd+Enter applies</span><div>
        {node && (dirty || stale) && <button type="button" disabled={pending} onClick={() => reset(node, true)}>Reload settings</button>}
        <button type="button" disabled={pending} onClick={close}>{dirty ? 'Discard & close' : 'Close'}</button>
        <button className="primary" type="submit" disabled={pending || !dirty || !!invalid || stale || !node || !connected || recording}>{confirmClose ? 'Apply & close' : 'Apply changes'}</button>
      </div></footer>
    </form>;
  return <section ref={editor} tabIndex={-1} className="pattern-editor" role="region" aria-label={automation ? 'Automation editor' : 'Sequencer editor'}>{content}</section>;
});
