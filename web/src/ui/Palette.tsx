import { useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { categoryOf } from './nodeColors';
import { useEditor } from '../editor/store';
import { defaultAddPosition } from '../editor/graph';
import type { NodeTypeDescriptor } from '../editor/types';
import { usePresetLibrary } from '../presets/store';
import { PresetLibrary } from './PresetLibrary';
import { inInstrument } from '../editor/mixer';
import { LibraryGroup } from './LibraryGroup';

// The node library. Grouped by category; drag an item onto the canvas or click
// to add it. Each row shows the category colour and the port signature.
export function Palette({ insert, searchRef }: { insert: (action: Promise<void>) => void; searchRef: RefObject<HTMLInputElement> }) {
  const presets = usePresetLibrary((s) => s.open);
  const connected = useEditor(s => s.connected);
  const types = useEditor((s) => s.types);
  const createNode = useEditor((s) => s.createNode);
  const document = useEditor((s) => s.document);
  const currentGroup = useEditor((s) => s.currentGroup);
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const filtering = terms.length > 0;
  const insideInstrument = document && inInstrument(document, currentGroup);

  const byCategory = new Map<string, NodeTypeDescriptor[]>();
  for (const t of types.values()) {
    if (t.type === 'master' || t.type === 'mixer.sum') continue;
    if (currentGroup === 'root' && ['group.input', 'group.output'].includes(t.type)) continue;
    if (insideInstrument && (t.type.startsWith('mixer.') || ['midi.note', 'midi.arpeggiator', 'vst3', 'osc.output'].includes(t.type))) continue;
    const cat = categoryOf(t.type).name;
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    const label = (cat + ' ' + t.type).toLowerCase();
    if (terms.every(term => label.includes(term))) byCategory.get(cat)!.push(t);
  }

  const count = [...byCategory.values()].reduce((total, items) => total + items.length, 0);
  const clear = () => { setQuery(''); searchRef.current?.focus(); };
  const add = (type: string) => {
    if (connected && document) insert(createNode(type, defaultAddPosition(document, currentGroup, types)));
  };
  const navigate = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape' && query) { e.preventDefault(); clear(); return; }
    if (!['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) return;
    const fromSearch = e.target === searchRef.current;
    if (!fromSearch && !(e.target as Element).matches('.palette-item')) return;
    const items = [...(list.current?.querySelectorAll<HTMLButtonElement>('.palette-item:enabled') ?? [])];
    if (e.key === 'Enter') {
      if (!fromSearch || !filtering) return;
      e.preventDefault();
      const exact = items.find(item => item.dataset.type?.toLowerCase() === query.trim().toLowerCase());
      if (!e.repeat) (exact ?? items[0])?.click();
      return;
    }
    e.preventDefault();
    const index = items.indexOf(e.target as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? index + 1 : fromSearch ? items.length - 1 : index - 1;
    (items[next] ?? searchRef.current)?.focus();
  };
  return (
    <div className="panel palette">
      <div className="palette-tabs">
        <button aria-pressed={!presets} onClick={() => usePresetLibrary.getState().setOpen(false)}>Nodes</button>
        <button aria-pressed={presets} onClick={() => usePresetLibrary.getState().setOpen(true)}>Presets</button>
      </div>
      {presets ? <PresetLibrary onInsert={insert} /> : <div className="node-library" onKeyDown={navigate}>
        <div className="node-search">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8" cy="8" r="5.5" /><path d="m12 12 5 5" /></svg>
          <input ref={searchRef} type="search" aria-label="Search nodes" aria-keyshortcuts="/" placeholder="Search nodes"
            autoComplete="off" spellCheck={false} value={query} onChange={e => {
              setQuery(e.target.value);
              if (list.current) list.current.scrollTop = 0;
            }} />
          {query ? <button aria-label="Clear node search" onClick={clear}>×</button> : <kbd aria-hidden="true">/</kbd>}
        </div>
        {filtering ? <div className="node-results" role="status">
          {count === 0 ? 'No matching nodes' : count === 1 ? '1 match' : `${count} matches`}
          {count > 0 && <span>↑ ↓ · Enter to add</span>}
        </div> : <button className="starter-button" disabled={!connected}
          onClick={() => insert(useEditor.getState().addStarterInstrument())}>+ Starter instrument</button>}
        <div className="node-groups" ref={list}>
          {filtering && !count && <p className="muted">Try a type like “gain” or a category like “Effects”.</p>}
          {[...byCategory].map(([cat, matches]) => (
            <LibraryGroup key={cat} title={cat} count={matches.length} reveal={filtering}>
              {matches.sort((a, b) => a.type.localeCompare(b.type)).map(({ type, inputs, outputs }) => (
                <button key={type} className="palette-item" aria-label={`Add ${type} node`}
                  data-type={type} disabled={!connected} draggable
                  onDragStart={e => e.dataTransfer.setData('application/sqrctl-node', type)}
                  onClick={() => add(type)} title={`${type} — ${inputs.length} in / ${outputs.length} out`}>
                  <span className="dot" style={{ background: categoryOf(type).color }} />
                  <span className="type">{type}</span>
                  <span className="hint">{inputs.length}→{outputs.length}</span>
                </button>
              ))}
            </LibraryGroup>
          ))}
        </div>
      </div>}
    </div>
  );
}
