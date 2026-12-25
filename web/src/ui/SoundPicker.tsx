import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useEditor } from '../editor/store';
import { presetRole } from '../editor/signalChain';
import { usePresetLibrary } from '../presets/store';
import { filterSounds, soundOptions, type SoundFilter, type SoundItem, type SoundTarget } from './soundOptions';
import { AuditionControls, PresetArrows } from './AuditionControls';
import type { PresetAudition } from './usePresetAudition';
import { useSoundPopup } from './useSoundPopup';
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
  audition?: PresetAudition;
}

export function SoundPicker({ title, target, parent, anchor, trigger, choose, close, drag, audition }: PickerProps) {
  const entries = usePresetLibrary(s => s.entries), error = usePresetLibrary(s => s.error), loading = usePresetLibrary(s => s.loading);
  const types = useEditor(s => s.types), supported = useEditor(s => s.presetsSupported), doc = useEditor(s => s.document);
  const [presets, setPresets] = useState(target.kind !== 'insert');
  const [filter, setFilter] = useState<SoundFilter>({ query: '', category: '' });
  const session = audition?.enabled ? audition : undefined;
  const current = session?.filter ?? filter;
  const { query, category, favoritesOnly } = current;
  const update = (patch: Partial<SoundFilter>) => (session?.setFilter ?? setFilter)({ ...current, ...patch });
  const panel = useSoundPopup(anchor, trigger, close, !!session);
  const search = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const both = target.kind === 'insert' || target.kind === 'canvas' || target.kind === 'wire';
  const touch = window.matchMedia('(pointer: coarse)').matches;
  useEffect(() => { if (presets) void usePresetLibrary.getState().refresh(); }, [presets]);
  const options = useMemo(() => !session && doc ? soundOptions(target, parent, doc, types, entries, supported, presets) : [],
    [!!session, target, parent, doc, types, entries, supported, presets]);
  const { groups, active, count, visible } = session?.results ?? filterSounds(options, filter);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [query, active, presets, favoritesOnly, session?.target?.key]);
  useLayoutEffect(() => {
    list.current?.querySelector('.sound-option[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }, [session?.candidate, query, active]);

  const changeTab = (next: boolean) => {
    if (!next) session?.cancel();
    setPresets(next); setFilter({ query: '', category: '' });
    if (!touch) search.current?.focus();
  };
  const remember = (item: SoundItem) => {
    if (audition && typeof item !== 'string') audition.setFilter(filter, presetRole(item));
  };
  const navigate = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.target instanceof HTMLSelectElement) return;
    if (session && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      session.cycle(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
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
  return createPortal(<div className="sound-picker" ref={panel} role="dialog" aria-label={title} onKeyDown={navigate}
    data-audition={session?.target?.role}>
    <div className="sound-heading">
      {session && session.targets.length > 1 ?
        <select className="audition-target" aria-label="Audition target" value={session.target?.key}
          onChange={e => session.changeTarget(e.target.value)}>
          {session.targets.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select> : <strong title={title}>{target.kind === 'presets' && session ? session.target?.label : title}</strong>}
      {presets && audition && <button className="audition-toggle" aria-pressed={!!session}
        title="Try presets without changing the patch" onClick={() => {
          if (session) session.cancel();
          else audition.begin(query || category || favoritesOnly ? filter : undefined);
        }}>Audition</button>}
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
        value={query} onChange={e => update({ query: e.target.value })} />
      {query && <button aria-label="Clear search" onClick={() => { update({ query: '' }); search.current?.focus(); }}>×</button>}
    </div>
    {presets && error && <small role="alert">{error}</small>}
    <div className="sound-browser">
      <div className="sound-categories" role="group" aria-label="Categories">
        {presets && (favoritesOnly || entries.some(e => e.favorite)) && <button aria-pressed={!!favoritesOnly}
          aria-label="Favorites only" onClick={() => update({ favoritesOnly: !favoritesOnly, category: '' })}>★ Favorites</button>}
        {['', ...groups.keys()].map(name => <button key={name} aria-label={name || 'All'} aria-pressed={active === name}
          onClick={() => update({ category: name })}>{name || 'All'}<small>{name ? groups.get(name)!.length : count}</small></button>)}
      </div>
      <div className="sound-results" ref={list}>
        {!visible.length && <p role="status">{presets && loading ? 'Loading presets…' : query.trim() ? 'No matches' : favoritesOnly ? 'No compatible favorites' : 'No compatible sounds'}</p>}
        {[...groups].map(([name, options]) => !!options.length && (!active || active === name) &&
          <section aria-label={name} key={name}>
            <h4>{name}</h4>
            {options.map(o => <button key={o.key} className="sound-option" aria-label={o.name}
              aria-pressed={session ? o.key === session.candidate?.key : undefined}
              title={o.name + '\n' + o.hint} onClick={() => {
                if (session) session.choose(o);
                else { remember(o.item); choose(o.item); }
              }} draggable={!!drag && !session}
              onDragStart={e => {
                if (!drag || session) return;
                remember(o.item);
                if (typeof o.item === 'string') e.dataTransfer.setData('application/sqrctl-node', o.item);
                else e.dataTransfer.setData('application/sqrctl-preset', JSON.stringify(o.item));
                e.dataTransfer.effectAllowed = 'copy'; drag(o.item);
              }} onDragEnd={() => drag?.(null)}>
              <span className="dot" style={{ background: o.color }} /><span>{o.name}</span><small>{o.detail}</small>
            </button>)}
          </section>)}
      </div>
    </div>
    {session ? <div className="sound-audition">
      <div className="audition-selection">
        <PresetArrows cycle={session.cycle} disabled={!visible.length} />
        <strong role="status">{session.original ? 'Original' : session.candidate?.title ??
          (session.target?.role === 'effect' ? 'Choose an effect' : 'Choose an instrument')}</strong>
      </div>
      <AuditionControls audition={session} cancel={close} />
      <small>↑ ↓ Browse · Hold Original to compare · Esc Cancel</small>
    </div> : <div className="sound-hint">{target.kind === 'presets' ? 'Drag to a card or cable, or choose a sound and tap a target.' :
      target.kind === 'replace' ? 'Only presets that keep all connected ports are shown.' : '↑ ↓  Browse  ·  Enter  Choose  ·  Esc  Close'}</div>}
  </div>, document.body);
}
