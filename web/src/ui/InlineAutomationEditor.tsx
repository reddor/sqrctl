import { useEffect, useRef, useState } from 'react';
import { bankFor, editPatternOperations, type MusicalPattern } from '../editor/sequencing';
import { patternError } from '../editor/patterns';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';
import { AutomationEditor } from './AutomationEditor';

export function InlineAutomationEditor({ node, pattern, snap, disabled, close }: {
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
  const cancel = () => { if (gesture.current) { gesture.current = false; display(JSON.parse(base.current)); } };
  return <section className="inline-automation pattern-editor" role="region" aria-label={`Automation lane editor: ${pattern.name}`}
    onKeyDown={e => {
      if (e.key === 'Escape' && gesture.current) { e.preventDefault(); cancel(); }
      if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase()) && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        if (!gesture.current && !disabled && !pending) void (e.shiftKey || e.key.toLowerCase() === 'y' ? useEditor.getState().redo() : useEditor.getState().undo());
      }
      e.stopPropagation();
    }}>
    <header className="inline-automation-heading"><div><strong>{pattern.name}</strong><span>Pattern beats · {pattern.length} beats · Linked clips share this curve</span></div><button type="button" aria-label={`Collapse automation lane ${node.name || node.id}`} disabled={pending} onClick={close}>Collapse ▴</button></header>
    <fieldset disabled={disabled || pending}
      onPointerDownCapture={e => { if ((e.target as Element).closest('[data-point]')) gesture.current = true; }}
      onPointerUp={finish} onLostPointerCapture={finish} onPointerCancel={cancel}>
      <AutomationEditor data={draft} snap={snap} change={next => {
        if (disabled || pending) return;
        display(next as MusicalPattern);
        if (!gesture.current) void commit();
      }} />
    </fieldset>
    {error && <div role="alert" className="prop-error">{error} <button onClick={() => void commit()}>Retry edit</button><button onClick={() => { base.current = source; display(pattern); setError(''); }}>Reload curve</button></div>}
    <p className="inline-automation-status">{pending ? 'Saving curve…' : error ? 'Unsaved edit · Retry or reload the curve' : 'Changes apply immediately · Ctrl/Cmd Z undoes the last edit'}</p>
  </section>;
}
