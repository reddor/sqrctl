import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { patternDraft, patternError, patternLoops } from '../editor/patterns';
import type { EngineNode } from '../editor/types';
import { PatternSource } from './PatternPlayhead';
import { AutomationEditor } from './AutomationEditor';
import { SpeechEditor } from './SpeechEditor';
import { SequencerEditor } from './SequencerEditor';
import { PatternField } from './PatternField';
import { PatternMenu } from './PatternMenu';
import { bankFor } from '../editor/sequencing';
import { usePatternDraft } from './usePatternDraft';
import { usePatternSync } from './usePatternSync';
import { repeatPattern } from '../editor/pianoRoll';
import type { PatternNote } from '../editor/patterns';

export interface PatternEditorHandle { applyAndClose(): Promise<boolean>; apply(): Promise<boolean>; unsynced: boolean }

export const PatternEditor = forwardRef<PatternEditorHandle, { initialNode: EngineNode; patternId?: string | null }>(function PatternEditor({ initialNode, patternId }, ref) {
  const node = useEditor((s) => s.document?.nodes.find((n) => n.id === initialNode.id));
  const connected = useEditor((s) => s.connected);
  const take = useEditor(s => s.engineStatus?.sequencing?.take);
  const playback = useEditor(s => s.engineStatus?.sequencing?.lanes[initialNode.id]);
  const recording = !!take && ['pending', 'recording', 'finishing'].includes(take.state);
  const armed = useEditor(s => s.recordArmed);
  const playing = useEditor((s) => s.playing);
  const automation = initialNode.type === 'automation', editor = useRef<HTMLElement>(null);
  const speech = initialNode.type === 'sequencer.speech', piano = !automation;
  const workspace = useEditor(s => s.workspace);
  const [confirmClose, setConfirmClose] = useState(false);
  const pointerGesture = useRef(false);
  const bank = Array.isArray(initialNode.data.patterns);
  const read = (current: EngineNode) => bank ? bankFor(current).patterns.find(p => p.id === patternId) ?? bankFor(current).patterns[0] ?? {} : current.data;
  const history = usePatternDraft(() => patternDraft(initialNode.type, read(initialNode)));
  const { data, change: setData } = history;
  const source = { node: node ?? initialNode, patternId: bank ? String(data.id) : null };
  const [snap, setSnap] = useState(.25), [generation, setGeneration] = useState(0);
  const reset = (current: EngineNode, resetView = false) => { const draft = patternDraft(current.type, read(current)); history.reset(draft); sync.accept(current, draft); if (resetView) setGeneration(n => n + 1); };
  const sync = usePatternSync(node, data, history.gesture, (current, draft) => {
    let next = bank ? { ...current.data, patterns: bankFor(current).patterns.map(p => p.id === draft.id ? draft : p) } : draft;
    if (bank && automation) {
      const width = (draft.points as { values: number[] }[])[0].values.length;
      const resize = (values: number[]) => Array.from({ length: width }, (_, i) => values[i % values.length]);
      next = { ...next, idle: resize(bankFor(current).idle ?? [0]), patterns: (next.patterns as Record<string, unknown>[]).map(p => ({ ...p, points: (p.points as { beat: number; values: number[] }[]).map(point => ({ ...point, values: resize(point.values) })) })) };
    }
    return next;
  }, current => reset(current, true));
  const { dirty, stale, pending, error } = sync;
  const invalid = patternError(initialNode.type, data);
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; editor.current?.focus(); return () => { requestAnimationFrame(() => previous?.isConnected && previous.focus({ preventScroll: true })); }; }, []);
  const close = () => { if (!pending) { useEditor.getState().closePattern(); } };
  useEffect(() => { if (bank && node && patternId && !bankFor(node).patterns.some(p => p.id === patternId)) close(); }, [node?.data, patternId, pending]);
  const requestClose = async () => { if (!await applyAndClose()) setConfirmClose(true); };
  const clips = data.clips as { beat: number; repeats?: number; transpose?: number }[] | undefined;
  const endGesture = () => {
    pointerGesture.current = false;
    // Typing stays one undo step until blur, even when focus began with a click.
    if (!(document.activeElement instanceof HTMLInputElement)) history.end();
  };
  const apply = sync.flush;
  const applyAndClose = async () => {
    if (!await apply()) return false;
    useEditor.getState().closePattern(); return true;
  };
  useImperativeHandle(ref, () => ({ applyAndClose, apply, unsynced: dirty || pending }));
  const disabled = !node || !connected || recording || armed;
  const settings = <>
    {bank && <label>Name<input aria-label="Pattern name" value={String(data.name ?? '')} maxLength={128} onChange={e => setData({ ...data, name: e.target.value })} /></label>}
          <PatternField label="Length (beats)" value={Number(data.length)} min={automation ? .001 : .015625} max={automation ? 1e6 : 65536} onChange={(length) => setData({ ...data, length })} />
          {piano && !speech && <div className="pattern-length-actions" role="group" aria-label="Pattern length shortcuts">
            <button type="button" title="Halve length; keep all notes" disabled={Number(data.length) < .03125} onClick={() => setData({ ...data, length: Number(data.length) / 2 })}>½ length</button>
            <button type="button" title="Double length without copying notes" disabled={Number(data.length) > 32768} onClick={() => setData({ ...data, length: Number(data.length) * 2 })}>2× length</button>
            <button type="button" title="Repeat the active notes and double the length" disabled={Number(data.length) > 32768 || (data.notes as PatternNote[]).length + (data.notes as PatternNote[]).filter(n => n.beat < Number(data.length)).length > 1024} onClick={() => setData({ ...data, notes: repeatPattern(data.notes as PatternNote[], Number(data.length)), length: Number(data.length) * 2 })}>Repeat 2×</button>
            <button type="button" title="Fit length to the end of the notes, rounded to the snap grid" disabled={!(data.notes as PatternNote[]).length} onClick={() => { const end = Math.max(...(data.notes as PatternNote[]).map(n => n.beat + n.duration)); setData({ ...data, length: Math.min(65536, Math.max(.015625, Math.ceil(end / (snap || .25) - 1e-9) * (snap || .25))) }); }}>Fit notes</button>
          </div>}
          <label className="pattern-check"><input type="checkbox" checked={patternLoops(initialNode.type, data)} onChange={(e) => setData({ ...data, loop: e.target.checked })} />{clips ? 'Loop arrangement' : 'Repeat playback'}</label>
          {automation && !bank && <label className="pattern-check"><input type="checkbox" checked={data.enabled !== false} onChange={(e) => setData({ ...data, enabled: e.target.checked })} />Enabled</label>}
        {piano && !bank && <details className="pattern-clips"><summary>Arrangement placements {clips ? `(${clips.length})` : '(single pattern)'}</summary>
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
</>;
  const snapControl = <>
    <label>Snap<select aria-label="Snap" value={snap} onChange={(e) => setSnap(Number(e.target.value))}>{[[0, 'Off'], [.0625, '1/16 beat'], [.125, '1/8 beat'], [.25, '1/4 beat'], [.5, '1/2 beat'], [1, '1 beat']].map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>
</>;
  const previewing = playback?.mode === 1 && playback.patternId === data.id;
  const preview = async () => {
    if (speech && !previewing && (invalid || (dirty && !await apply()))) return;
    await useEditor.getState().launchPatterns([{ nodeId: initialNode.id, ...(previewing
      ? { action: 'stop' as const }
      : { patternId: String(data.id), loop: data.loop !== false }) }], speech ? 0 : undefined);
  };
  const previewControl = <fieldset className="piano-playback" disabled={disabled}>
    {bank ? <button type="button" title={speech ? 'Start or stop preview' : playback?.queued ? 'Queued for the next bar' : 'Start or stop preview at the next bar'} onClick={() => void preview()}>{previewing ? 'Stop preview' : 'Preview pattern'}{playback?.queued && <span aria-hidden="true"> ◷</span>}</button> : <button type="button" onClick={() => void (playing ? useEditor.getState().stop() : useEditor.getState().play())}>{playing ? 'Stop' : 'Play'}</button>}
</fieldset>;
  const toolbarStart = <>
    <button type="button" className="piano-back" aria-label="Close editor" title={`Back to ${workspace}`} disabled={pending} onClick={requestClose}>←</button>
    <PatternMenu label="Pattern settings" title={<><strong>{bank ? String(data.name) : node?.name || initialNode.name || initialNode.type}</strong><small>{Number(data.length)} beats{patternLoops(initialNode.type, data) ? ' · loop' : ''}</small></>} wide>
      <fieldset disabled={disabled} className="pattern-menu-fields">{settings}</fieldset>
    </PatternMenu>
    <div className="piano-history"><button type="button" aria-label="Undo edit" title="Undo edit (Ctrl/Cmd Z)" disabled={recording || armed || !history.canUndo} onClick={history.undo}>↶</button><button type="button" aria-label="Redo edit" title="Redo edit (Ctrl/Cmd Shift Z)" disabled={recording || armed || !history.canRedo} onClick={history.redo}>↷</button></div>
    <fieldset disabled={disabled} className="piano-snap">{snapControl}</fieldset>
  </>;
  const toolbarEnd = <>{previewControl}{speech && <button type="button" disabled={pending} onClick={() => void requestClose()}>Done</button>}<span className={`pattern-sync-status${error || stale || invalid ? ' has-error' : ''}`} title={recording ? 'Finish the take in the transport' : error || stale || invalid ? 'Resolve the issue below to sync edits' : pending || dirty ? 'Syncing edits' : !connected ? 'Disconnected' : 'All changes synced'} role="status" aria-label="Pattern sync status">{recording ? take?.state === 'pending' ? 'Next bar…' : 'Recording' : error || stale || invalid ? 'Edits waiting' : !connected ? 'Offline' : pending || dirty ? 'Syncing…' : <>Live<span className="visually-hidden"> · all changes synced</span></>}</span></>;
  const content = <form onPointerDownCapture={() => { history.end(); pointerGesture.current = true; history.begin(); }} onPointerUp={endGesture} onPointerCancel={endGesture} onLostPointerCapture={endGesture}
    onFocusCapture={e => { if (e.target instanceof HTMLInputElement) history.begin(); }} onBlurCapture={() => { if (!pointerGesture.current) history.end(); }} onSubmit={(e) => {
      e.preventDefault();
      void (confirmClose ? applyAndClose() : apply());
    }} onKeyDown={(e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); e.currentTarget.requestSubmit(); }
      if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) { e.preventDefault(); e.stopPropagation(); if (!recording && !armed) { if (e.shiftKey || e.key.toLowerCase() === 'y') history.redo(); else history.undo(); } }
      if (e.key === 'Escape') { e.preventDefault(); requestClose(); }
    }}>
      {!piano && <header className="pattern-heading"><div><span className="pattern-eyebrow">{(node?.name || initialNode.type) + ' · Automation'}</span><h2>{bank ? String(data.name) : node?.name || initialNode.name || initialNode.type}</h2></div><div className="pattern-heading-actions"><button type="button" aria-label="Undo edit" title="Undo edit (Ctrl/Cmd Z)" disabled={recording || armed || !history.canUndo} onClick={history.undo}>↶</button><button type="button" aria-label="Redo edit" title="Redo edit (Ctrl/Cmd Shift Z)" disabled={recording || armed || !history.canRedo} onClick={history.redo}>↷</button><button type="button" aria-label="Close editor" disabled={pending} onClick={requestClose}>← Back to {workspace[0].toUpperCase() + workspace.slice(1)}</button></div></header>}
      <PatternSource.Provider value={source}>
      <div className={`pattern-content${piano ? ' piano-content' : ''}`}>
        {!piano ? <fieldset disabled={disabled}>
          <div className="pattern-tools pattern-main-tools">{settings}{snapControl}{previewControl}</div>
          <AutomationEditor key={generation} data={data} change={next => { if (!disabled) setData(next); }} snap={snap} disabled={disabled} />
        </fieldset> : <SequencerEditor key={generation} data={data} change={next => { if (!disabled) setData(next); }}
          snap={snap} disabled={disabled} toolbarStart={toolbarStart} toolbarEnd={toolbarEnd}
          lyrics={speech ? view => <SpeechEditor data={data} change={setData} disabled={disabled} view={view} snap={snap} /> : undefined} />}
      {stale && dirty && <p role="alert" className="prop-error">Settings changed elsewhere. Your draft is kept here; reload to use the current version.</p>}
      {(error || invalid) && <p role="alert" className="prop-error">{error || invalid}</p>}
      </div>
      </PatternSource.Provider>
      {confirmClose && dirty && <div className="pattern-close-warning" role="alert">Some edits have not synced. Retry, or discard the pending edits to close.<button type="button" onClick={() => setConfirmClose(false)}>Keep editing</button></div>}
      {(!piano || error || stale || invalid || confirmClose) && <footer className="pattern-footer">{!piano && <span className={`pattern-sync-status${error || stale || invalid ? ' has-error' : ''}`} role="status" aria-label="Pattern sync status">{recording ? 'Recording · finish the take in the transport' : error || stale || invalid ? 'Edits waiting · resolve the issue above' : !connected ? 'Disconnected' : pending || dirty ? 'Syncing…' : 'Live · all changes synced'}</span>}<div>
        {node && (error || stale || invalid) && <button type="button" disabled={pending} onClick={() => reset(node, true)}>Reload settings</button>}
        {(confirmClose || error || stale || invalid) && dirty && <button type="button" disabled={pending} onClick={close}>Discard &amp; close</button>}
        {error && dirty && <button type="button" disabled={pending || !!invalid || !connected || recording || armed} onClick={() => void apply()}>Retry sync</button>}
        {!speech && <button type="button" disabled={pending} onClick={() => void requestClose()}>Done</button>}
      </div></footer>}
    </form>;
  return <section ref={editor} tabIndex={-1} className={`pattern-editor${speech ? ' speech-pattern-editor' : piano ? ' note-pattern-editor' : ''}`} role="region" aria-label={automation ? 'Automation editor' : speech ? 'Speech editor' : 'Sequencer editor'}>{content}</section>;
});
