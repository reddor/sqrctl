import { useEffect, useRef, useState } from 'react';
import { WavePreview } from './WavePreview';
import { bankFor, type PatternDrag } from '../editor/sequencing';
import type { EngineNode } from '../editor/types';
import { useEditor } from '../editor/store';

export function ArrangementLibrary({ lanes, selected, disabled, select, add, startDrag, open, close }: {
  lanes: EngineNode[];
  selected: PatternDrag | null;
  disabled: boolean;
  select: (pattern: PatternDrag) => void;
  add: (node: EngineNode) => void;
  startDrag: (event: React.DragEvent, pattern: PatternDrag) => void;
  open: boolean;
  close: () => void;
}) {
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const filter = query.trim().toLowerCase();
  const groups = lanes.map(node => {
    const name = node.name || node.type;
    const patterns = bankFor(node).patterns.filter(p => `${name} ${p.name}`.toLowerCase().includes(filter));
    return { node, name, patterns };
  }).filter(group => group.patterns.length || !filter || group.name.toLowerCase().includes(filter));
  useEffect(() => {
    if (open) search.current?.select();
  }, [open]);
  return <aside className="arrange-library" id="pattern-library" aria-label="Pattern library" onKeyDown={e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (query) { setQuery(''); search.current?.focus(); }
      else close();
    }
  }}>
    <div className="pattern-search">
      <input type="search" ref={search} aria-label="Search patterns and lanes" placeholder="Find pattern or lane" value={query}
        onChange={e => setQuery(e.target.value)} onKeyDown={e => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          const first = groups.find(group => group.patterns.length);
          if (first) select({ nodeId: first.node.id, patternId: first.patterns[0].id });
        }} />
      <button className="library-close" aria-label="Close patterns" onClick={close}>×</button>
    </div>
    {!groups.length && <p className="muted" role="status">No matching patterns or lanes.</p>}
    {groups.map(({ node, name, patterns }) => <section key={node.id} data-wave-target={node.type === 'sequencer.wave' ? node.id : undefined} className={node.type === 'automation' ? 'automation-lane' : node.type === 'sequencer.wave' ? 'wave-lane' : ''}>
      <h3><span title={name}>{name}</span>
        <button disabled={disabled} onClick={() => add(node)} title={`New pattern on ${name}`} aria-label={`Add pattern to ${name}`}>＋</button>
      </h3>
      {patterns.map(pattern => {
        const drag = { nodeId: node.id, patternId: pattern.id };
        return <button key={pattern.id} className="library-pattern" aria-label={pattern.name} title={`${pattern.name} · ${pattern.length} beats`}
          aria-pressed={selected?.nodeId === node.id && selected.patternId === pattern.id}
          draggable={!disabled} onDragStart={e => startDrag(e, drag)} onClick={() => select(drag)}
          onDoubleClick={() => useEditor.getState().openPattern(node.id, pattern.id)}>
          <span>{pattern.name}</span><small>{Number(pattern.length.toPrecision(4))} b</small>
          {node.type === 'sequencer.wave' && <WavePreview pattern={pattern} />}
        </button>;
      })}
    </section>)}
  </aside>;
}
