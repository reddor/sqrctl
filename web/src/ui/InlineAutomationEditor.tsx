import { useEffect, useRef, useState } from 'react';
import { bankFor, editPatternOperations, type ArrangementClip, type MusicalPattern } from '../editor/sequencing';
import { patternError } from '../editor/patterns';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';
import { AutomationEditor } from './AutomationEditor';

export function InlineAutomationEditor({ node, pattern, clip, bounds, snap, disabled, close }: {
  clip: ArrangementClip; bounds: { left: number; width: number };
  node: EngineNode; pattern: MusicalPattern; snap: number; disabled: boolean; close: () => void;
}) {
  const [draft, setDraft] = useState(pattern), [pending, setPending] = useState(false), [error, setError] = useState('');
  const current = useRef(pattern), base = useRef(JSON.stringify(pattern)), gesture = useRef(false), saving = useRef(false);
  const source = JSON.stringify(pattern);
  const display = (next: MusicalPattern) => { current.current = next; setDraft(next); };
  useEffect(() => {
    if (!gesture.current && !saving.current && JSON.stringify(current.current) === base.current) {
      base.current = source; display(pattern);
    }
  }, [source]);
  const commit = async () => {
    const next = current.current;
    if (disabled || saving.current || JSON.stringify(next) === base.current) return;
    const latest = useEditor.getState().document?.nodes.find(n => n.id === node.id && n.incarnation === node.incarnation);
    const saved = latest && bankFor(latest).patterns.find(p => p.id === pattern.id);
    const reason = patternError('automation', next) || (!saved ? 'This pattern is no longer available.' : JSON.stringify(saved) !== base.current ? 'This pattern changed elsewhere. Reload the curve before editing.' : null);
    if (reason || !latest) { setError(reason ?? 'Could not save the curve.'); return; }
    saving.current = true; setPending(true); setError('');
    try {
      const ok = await useEditor.getState().sequenceEdit(editPatternOperations(latest, next), 'Edit automation curve');
      if (ok) {
        const updated = useEditor.getState().document?.nodes.find(n => n.id === node.id);
        const saved = updated && bankFor(updated).patterns.find(p => p.id === pattern.id);
        base.current = JSON.stringify(saved ?? next); display(saved ?? next);
      }
      else setError(useEditor.getState().lastError ?? 'Could not save the curve. Your edit is retained below.');
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { saving.current = false; setPending(false); }
  };
  const finish = () => { if (gesture.current) { gesture.current = false; void commit(); } };
  return <section className="inline-automation pattern-editor" role="region" aria-label={`Automation lane editor: ${pattern.name}`}
    onKeyDown={e => {
      if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase()) && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        if (!gesture.current && !disabled && !pending) void (e.shiftKey || e.key.toLowerCase() === 'y' ? useEditor.getState().redo() : useEditor.getState().undo());
      }
      e.stopPropagation();
    }}>
    <fieldset disabled={disabled || pending}>
      <AutomationEditor data={draft} snap={snap} disabled={disabled || pending}
        inline={{ clip, bounds, node, begin: () => { gesture.current = true; }, finish }}
        change={next => {
          if (disabled || pending) return;
          display(next as MusicalPattern);
          if (!gesture.current) void commit();
        }} />
    </fieldset>
    <div className="automation-controls inline-automation-status">
      <strong title={pattern.name}>{pattern.name}</strong>
      <span>{pattern.length} beats · Linked clips share this curve</span>
      {pending ? <span role="status">Saving curve…</span> : error ?
        <div role="alert" className="prop-error">{error} <button onClick={() => void commit()}>Retry edit</button><button onClick={() => { base.current = source; display(pattern); setError(''); }}>Reload curve</button></div>
        : <span className="automation-tip">Double-click to add · Drag to move · Esc to cancel · Ctrl/Cmd Z to undo</span>}
      <button type="button" aria-label={`Collapse automation lane ${node.name || node.id}`} disabled={pending} onClick={close}>Collapse ▴</button>
    </div>
  </section>;
}
