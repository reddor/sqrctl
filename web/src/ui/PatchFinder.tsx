import { useEffect, useMemo, useRef, useState } from 'react';
import { findInPatch, patchIndex } from '../editor/navigation';
import type { EngineDocument } from '../editor/types';
import { categoryOf } from './nodeColors';

export function PatchFinder({ doc, group, locate, close }: {
  doc: EngineDocument; group: string; locate: (id: string) => void; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const index = useMemo(() => patchIndex(doc), [doc]);
  const results = useMemo(() => findInPatch(index, group, query), [index, group, query]);
  const active = Math.min(cursor, results.length - 1);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, results]);
  const choose = (id: string) => {
    dialog.current?.close();
    close();
    locate(id);
  };
  return <dialog ref={dialog} className="patch-finder" aria-label="Find in patch" onCancel={close}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div>
      <div className="finder-query">
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8" cy="8" r="5.5" /><path d="m12 12 5 5" /></svg>
        <input autoFocus role="combobox" aria-label="Find in patch" aria-controls="patch-matches"
          aria-expanded="true" aria-autocomplete="list" aria-activedescendant={active >= 0 ? 'patch-match-' + active : undefined}
          autoComplete="off" spellCheck={false} placeholder="Find by name, type, ID or group" value={query}
          onChange={e => { setQuery(e.target.value); setCursor(0); }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || !results.length) return;
            if (e.key === 'Enter') { e.preventDefault(); choose(results[active].node.id); }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setCursor((active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
            }
          }} />
        <button aria-label="Close search" onClick={close}>×</button>
      </div>
      <div role="listbox" id="patch-matches" aria-label="Matching nodes">
        {results.map(({ node, name, path }, i) => <div key={node.id} id={'patch-match-' + i}
          role="option" aria-selected={i === active} title={node.id} onClick={() => choose(node.id)}>
          <span className="directory-color" style={{ background: categoryOf(node.type).color }} />
          <div><strong>{name}</strong><small>{path}</small></div>
          <div><span>{node.type}</span><small>{node.id}</small></div>
        </div>)}
      </div>
      {!results.length && <p>No matching nodes. Try a shorter name or a node type.</p>}
      <footer><span role="status">{results.length} {results.length === 1 ? 'node' : 'nodes'}</span>
        <span>↑ ↓ Select &nbsp; Enter Locate &nbsp; Esc Close</span></footer>
    </div>
  </dialog>;
}
