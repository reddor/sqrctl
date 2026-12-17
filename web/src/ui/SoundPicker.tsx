import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useEditor } from '../editor/store';
import { usePresetLibrary } from '../presets/store';
import { soundOptions, type SoundItem, type SoundOption, type SoundTarget } from './soundOptions';
import './soundPicker.css';

interface PickerProps {
  title: string;
  target: SoundTarget;
  parent: string;
  anchor: HTMLElement | DOMRect;
  trigger?: HTMLElement;
  choose: (item: SoundItem) => void;
  close: () => void;
  drag?: (item: SoundItem | null) => void;
}

export function SoundPicker({ title, target, parent, anchor, trigger, choose, close, drag }: PickerProps) {
  const entries = usePresetLibrary(s => s.entries), error = usePresetLibrary(s => s.error), loading = usePresetLibrary(s => s.loading);
  const types = useEditor(s => s.types), supported = useEditor(s => s.presetsSupported), doc = useEditor(s => s.document);
  const [presets, setPresets] = useState(target.kind !== 'insert');
  const [query, setQuery] = useState(''), [category, setCategory] = useState('');
  const panel = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const both = target.kind === 'insert' || target.kind === 'canvas' || target.kind === 'wire';
  const touch = window.matchMedia('(pointer: coarse)').matches;
  useEffect(() => { if (presets) void usePresetLibrary.getState().refresh(); }, [presets]);
  const options = useMemo(() => doc ? soundOptions(target, parent, doc, types, entries, supported, presets) : [],
    [target, parent, doc, types, entries, supported, presets]);
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const groups = new Map<string, SoundOption[]>();
  let count = 0;
  for (const option of options) {
    const text = [option.name, option.category, option.source, option.hint].join(' ').toLowerCase();
    const match = terms.every(t => text.includes(t));
    if (!match && option.category !== category) continue;
    if (!groups.has(option.category)) groups.set(option.category, []);
    if (match) { groups.get(option.category)!.push(option); count++; }
  }
  const active = groups.has(category) ? category : '';
  const visible = active ? groups.get(active)!.length : count;
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = 0; }, [query, active, presets]);

  // Align with the clicked cable or button, leaving the strip free for drops.
  useLayoutEffect(() => {
    const el = panel.current!, viewport = window.visualViewport;
    const position = () => {
      const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight;
      const strip = anchor instanceof HTMLElement;
      const rect = strip ? anchor.getBoundingClientRect() : anchor;
      el.style.maxWidth = (width - 16) + 'px';
      el.style.maxHeight = Math.min(height - 16, strip ? Math.max(220, rect.top - y - 14) : height) + 'px';
      const button = trigger?.getBoundingClientRect();
      const left = button ? button.left + (button.width - el.offsetWidth) / 2 : rect.left;
      const top = strip ? rect.top - el.offsetHeight - 6 : rect.top;
      el.style.left = Math.max(x + 8, Math.min(left, x + width - el.offsetWidth - 8)) + 'px';
      el.style.top = Math.max(y + 8, Math.min(top, y + height - el.offsetHeight - 8)) + 'px';
    };
    position();
    window.addEventListener('resize', position);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    return () => {
      window.removeEventListener('resize', position);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
    };
  }, [anchor, trigger]);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !trigger?.contains(e.target as Node)) close();
    };
    window.addEventListener('pointerdown', outside);
    return () => window.removeEventListener('pointerdown', outside);
  }, [close, trigger]);
  const changeTab = (next: boolean) => {
    setPresets(next); setCategory(''); setQuery('');
    if (!touch) search.current?.focus();
  };
  const navigate = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    const fromSearch = e.target === search.current;
    if (!fromSearch && !(e.target as Element).matches('.sound-option')) return;
    const items = [...list.current!.querySelectorAll<HTMLButtonElement>('.sound-option')];
    if (e.key === 'Enter' && fromSearch) {
      e.preventDefault();
      const exact = items.find(b => b.ariaLabel?.toLowerCase() === query.trim().toLowerCase());
      if (!e.repeat) (exact ?? items[0])?.click();
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = items.indexOf(e.target as HTMLButtonElement);
    (items[e.key === 'ArrowDown' ? i + 1 : (fromSearch ? items.length : i) - 1] ?? search.current)?.focus();
  };
  return createPortal(<div className="sound-picker" ref={panel} role="dialog" aria-label={title} onKeyDown={navigate}>
    <div className="sound-heading">
      <strong title={title}>{title}</strong>
      {both && <div className="palette-tabs">
        <button aria-pressed={presets} onClick={() => changeTab(true)}>Presets</button>
        <button aria-pressed={!presets} onClick={() => changeTab(false)}>Nodes</button>
      </div>}
      <button className="sound-close" aria-label="Close picker" onClick={close}>×</button>
    </div>
    <div className="node-search">
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8" cy="8" r="5.5" /><path d="m12 12 5 5" /></svg>
      <input type="search" autoFocus={!touch} ref={search} aria-label={presets ? 'Search presets' : 'Search nodes'}
        placeholder={presets ? 'Search name, category or tag…' : 'Search nodes…'} autoComplete="off" spellCheck={false}
        value={query} onChange={e => setQuery(e.target.value)} />
      {query && <button aria-label="Clear search" onClick={() => { setQuery(''); search.current?.focus(); }}>×</button>}
    </div>
    {presets && error && <small role="alert">{error}</small>}
    <div className="sound-browser">
      <div className="sound-categories" role="group" aria-label="Categories">
        {['', ...groups.keys()].map(name => <button key={name} aria-label={name || 'All'} aria-pressed={active === name}
          onClick={() => setCategory(name)}>{name || 'All'}<small>{name ? groups.get(name)!.length : count}</small></button>)}
      </div>
      <div className="sound-results" ref={list}>
        {!visible && <p role="status">{presets && loading ? 'Loading presets…' : terms.length ? 'No matches' : 'No compatible sounds'}</p>}
        {[...groups].map(([name, options]) => !!options.length && (!active || active === name) &&
          <section aria-label={name} key={name}>
            <h4>{name}</h4>
            {options.map(o => <button key={o.key} className="sound-option" aria-label={o.name}
              title={o.name + '\n' + o.hint} onClick={() => choose(o.item)} draggable={!!drag}
              onDragStart={e => {
                if (!drag) return;
                if (typeof o.item === 'string') e.dataTransfer.setData('application/sqrctl-node', o.item);
                else e.dataTransfer.setData('application/sqrctl-preset', JSON.stringify(o.item));
                e.dataTransfer.effectAllowed = 'copy'; drag(o.item);
              }} onDragEnd={() => drag?.(null)}>
              <span className="dot" style={{ background: o.color }} /><span>{o.name}</span><small>{o.detail}</small>
            </button>)}
          </section>)}
      </div>
    </div>
    <div className="sound-hint">{target.kind === 'presets' ? 'Drag to a card or cable, or choose a sound and tap a target.' :
      target.kind === 'replace' ? 'Only presets that keep all connected ports are shown.' : '↑ ↓  Browse  ·  Enter  Choose  ·  Esc  Close'}</div>
  </div>, document.body);
}
