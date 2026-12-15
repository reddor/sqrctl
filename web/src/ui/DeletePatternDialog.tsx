import { useEffect, useRef } from 'react';
import { bankFor, type MusicalPattern } from '../editor/sequencing';
import type { EngineNode } from '../editor/types';

export function DeletePatternDialog({ node, pattern, disabled, close, remove }: {
  node: EngineNode;
  pattern: MusicalPattern;
  disabled: boolean;
  close: () => void;
  remove: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const bank = bankFor(node);
  const slots = bank.slots.filter(id => id === pattern.id).length;
  const clips = bank.clips.filter(c => c.pattern === pattern.id).length;
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="dialog delete-pattern-dialog" aria-labelledby="delete-title" aria-describedby="delete-impact"
    onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <h2 id="delete-title">Delete “{pattern.name}” everywhere?</h2>
    <p id="delete-impact">This removes the pattern from {node.name || node.type}, clears {slots} Live slot{slots === 1 ? '' : 's'} and removes {clips} arrangement clip{clips === 1 ? '' : 's'}. You can undo this change.</p>
    <div className="actions">
      <button onClick={close}>Cancel</button>
      <button className="danger" disabled={disabled} onClick={remove}>Delete everywhere</button>
    </div>
  </dialog>;
}
