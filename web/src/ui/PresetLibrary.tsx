import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useEditor } from '../editor/store';
import { usePresetLibrary, type LibraryEntry } from '../presets/store';
import { presetCategories, presetCategory, presetError, presetPorts, readPreset, type Preset, type PresetCapture } from '../presets/model';
import { defaultAddPosition } from '../editor/graph';
import { replacementKind } from '../editor/ports';
import { presetDescriptor } from '../editor/presets';
import { freshId } from '../editor/actions';
import { LibraryGroup } from './LibraryGroup';

const saveCopy = (preset: Preset, destination: 'personal' | 'server') => {
  const library = usePresetLibrary.getState();
  const previous = library.entries.find((entry) => entry.source === destination && entry.preset.id === preset.id);
  return library.save(preset, destination, previous?.preset.revision);
};

function libraryGroups(entries: LibraryEntry[], search: string, source: string, favoritesOnly: boolean) {
  const terms = search.trim().toLowerCase().split(/\s+/);
  const groups = new Map(presetCategories.map(category => [category, [] as LibraryEntry[]]));
  for (const entry of entries) {
    if ((source !== 'all' && entry.source !== source) || (favoritesOnly && !entry.favorite)) continue;
    const { preset } = entry;
    const category = presetCategory(preset);
    const text = [preset.title, preset.description, ...preset.tags, category].join(' ').toLowerCase();
    if (terms.every(term => text.includes(term))) groups.get(category)?.push(entry);
  }
  for (const items of groups.values()) {
    items.sort((a, b) => a.preset.title.localeCompare(b.preset.title) || a.source.localeCompare(b.source));
  }
  return [...groups];
}

export function PresetLibrary({ onInsert }: { onInsert: (action: Promise<void>) => void }) {
  const entries = usePresetLibrary((s) => s.entries), libraryError = usePresetLibrary((s) => s.error);
  const serverName = usePresetLibrary((s) => s.serverName);
  const connected = useEditor((s) => s.connected), supported = useEditor((s) => s.presetsSupported);
  const doc = useEditor((s) => s.document), parent = useEditor((s) => s.currentGroup), types = useEditor((s) => s.types);
  const [search, setSearch] = useState(''), [source, setSource] = useState('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<LibraryEntry | null>(null), [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false), [remove, setRemove] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const refresh = () => void usePresetLibrary.getState().refresh(); refresh();
    window.addEventListener('focus', refresh); return () => window.removeEventListener('focus', refresh);
  }, []);
  useEffect(() => {
    if (selected) setSelected(entries.find((e) => e.source === selected.source && e.preset.id === selected.preset.id) ?? null);
  }, [entries]); // Preserve selection after a revision is saved.
  const act = async (action: () => Promise<void>) => { setPending(true); setError(null); try { await action(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setPending(false); } };
  const insert = (preset: Preset) => { if (doc) onInsert(useEditor.getState().insertPreset(preset, defaultAddPosition(doc, parent, types))); };
  const groups = useMemo(() => libraryGroups(entries, search, source, favoritesOnly), [entries, search, source, favoritesOnly]);
  const count = groups.reduce((n, [, items]) => n + items.length, 0);
  const filtering = !!search.trim() || favoritesOnly;
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
    setSelected(null); setRemove(false);
  }, [search, source, favoritesOnly]);
  const clear = () => { setSearch(''); input.current?.focus(); };
  const navigate = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.altKey) return;
    if (event.key === 'Escape' && (selected || search || favoritesOnly)) {
      event.preventDefault();
      if (selected) setSelected(null);
      else if (search) clear();
      else setFavoritesOnly(false);
      input.current?.focus();
      return;
    }
    const fromSearch = event.target === input.current;
    if (!fromSearch && !(event.target as Element).matches('.preset-title')) return;
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    const titles = [...(list.current?.querySelectorAll<HTMLButtonElement>('.preset-title') ?? [])];
    if (event.key === 'Enter') {
      if (!fromSearch && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (event.repeat || (fromSearch && !filtering)) return;
      const title = fromSearch ? titles.find(t => t.textContent?.toLowerCase() === search.trim().toLowerCase()) ?? titles[0]
        : event.target as HTMLButtonElement;
      if (event.ctrlKey || event.metaKey) title?.parentElement?.querySelector<HTMLButtonElement>('.preset-insert')?.click();
      else { title?.focus(); title?.click(); }
      return;
    }
    event.preventDefault();
    const i = titles.indexOf(event.target as HTMLButtonElement);
    (titles[event.key === 'ArrowDown' ? i + 1 : (fromSearch ? titles.length : i) - 1] ?? input.current)?.focus();
  };
  const selectedReason = selected && (!connected ? 'Connect to an engine to insert.' : presetError(selected.preset, doc, parent, types, supported));
  return <div className="preset-library" onKeyDown={navigate}>
    <div className="node-search">
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8" cy="8" r="5.5" /><path d="m12 12 5 5" /></svg>
      <input ref={input} aria-label="Search presets" placeholder="Search presets" autoComplete="off"
        spellCheck={false} value={search} onChange={e => setSearch(e.target.value)} />
      {search && <button aria-label="Clear preset search" onClick={clear}>×</button>}
    </div>
    <div className="preset-tools">
      <button className="tiny" onClick={() => file.current?.click()}>Import…</button>
      <button className="tiny" disabled={pending} onClick={() => void usePresetLibrary.getState().refresh()}>Refresh</button>
      <button className="preset-star" aria-label="Favorites only" title="Show favorites only" aria-pressed={favoritesOnly}
        onClick={() => setFavoritesOnly(!favoritesOnly)}>★</button>
    </div>
    <input ref={file} type="file" accept=".json,.sqrpreset" aria-label="Import preset file" hidden onChange={(e) => {
      const item = e.target.files?.[0]; e.target.value = ''; if (!item) return;
      void act(async () => { if (item.size > 900000) throw new Error('Preset exceeds the 900 KB limit.'); const preset = readPreset(JSON.parse(await item.text())); await saveCopy(preset, 'personal'); setSelected({ preset, source: 'personal' }); });
    }} />
    <select aria-label="Preset library" value={source} onChange={(e) => setSource(e.target.value)}><option value="all">All libraries</option><option value="builtin">Built-in</option><option value="personal">My presets</option>{serverName && <option value="server">{serverName}</option>}</select>
    {(error || libraryError) && <p className="prop-error" role="alert">{error || libraryError}</p>}
    {filtering && <div className="node-results" role="status">{count} {favoritesOnly ? 'starred' : count === 1 ? 'match' : 'matches'}
      {!!count && <span>↑ ↓ · Enter for details</span>}</div>}
    <div className="preset-groups" ref={list}>
    {!count && <p className="muted">{favoritesOnly ? 'No matching favorites. Turn off the star filter to browse all presets.'
      : search ? 'No matches. Try a name, category or tag.' : 'Save a group from Properties or import a preset file.'}</p>}
    {groups.map(([category, group]) => {
      return <LibraryGroup key={category} title={category} count={group.length} reveal={filtering}>{group.map((entry) => {
      const { preset } = entry, reason = !connected ? 'Connect to an engine to insert.' : presetError(preset, doc, parent, types, supported);
      return <div key={`${entry.source}/${preset.id}`} className={`preset-item ${selected?.source === entry.source && selected.preset.id === preset.id ? 'selected' : ''}`}>
        <button className="preset-star" aria-label={`Favorite ${preset.title}`} aria-pressed={!!entry.favorite}
          title={entry.favorite ? 'Remove from favorites' : 'Save to favorites in this browser'}
          onClick={() => {
            usePresetLibrary.getState().toggleFavorite(entry);
            if (favoritesOnly) { setSelected(null); input.current?.focus(); }
          }}>{entry.favorite ? '★' : '☆'}</button>
        <button className="preset-title" aria-pressed={selected?.source === entry.source && selected.preset.id === preset.id} title={`${preset.title} · ${entry.source === 'personal' ? 'My presets' : entry.source === 'server' ? 'Server presets' : 'Built-in'}\n${preset.description}${reason ? '\n' + reason : ''}`} draggable={!reason || reason.includes('capacity')} onDragStart={(e) => { if (reason && !reason.includes('capacity')) e.preventDefault(); else {
          e.dataTransfer.setData('application/sqrctl-preset', JSON.stringify(preset));
          e.dataTransfer.setData('application/sqrctl-preset-' + replacementKind(presetDescriptor(preset)), '');
          e.dataTransfer.effectAllowed = 'copy';
        } }} onClick={() => { setSelected(entry); setRemove(false); }} onDoubleClick={() => { if (!reason) insert(preset); }}>{preset.title}</button>
        <button className="preset-insert" aria-label={`Insert ${preset.title}`} disabled={!!reason} title={reason ?? 'Insert an independent group'} onClick={() => insert(preset)}>+</button>
      </div>;
    })}</LibraryGroup>;
    })}
    </div>
    {selected && <div className="preset-details">
      <div className="preset-detail-heading"><strong>{selected.preset.title}</strong><button className="tiny" aria-label="Close preset details" onClick={() => setSelected(null)}>×</button></div><p>{selected.preset.description || 'No description.'}</p>
      <small>{selected.source === 'personal' ? 'My presets' : selected.source === 'server' ? 'Server presets' : 'Built-in'} · {selected.preset.graph.nodes.length} nodes</small>
      <div className="preset-ports">{presetPorts(selected.preset)}</div>
      <small>{selected.preset.tags.join(' · ')}</small>
      {selectedReason && <p className="preset-reason">{selectedReason}</p>}
      <div className="preset-tools"><button className="tiny" onClick={() => downloadPreset(selected.preset)}>Export</button>
        {selected.source !== 'personal' && <button className="tiny" disabled={pending} onClick={() => void act(() => saveCopy(selected.preset, 'personal'))}>Save to My presets</button>}
        {serverName && selected.source !== 'server' && <button className="tiny" disabled={pending} onClick={() => void act(() => saveCopy(selected.preset, 'server'))}>Save to server</button>}
        {selected.source !== 'builtin' && <button className="tiny danger" onClick={() => setRemove(true)}>Delete…</button>}
      </div>
      {remove && <div><p>Delete this library entry? Inserted groups keep their contents.</p><button className="tiny danger" disabled={pending} onClick={() => void act(async () => { await usePresetLibrary.getState().remove(selected); setRemove(false); })}>Delete preset</button><button className="tiny" onClick={() => setRemove(false)}>Cancel</button></div>}
    </div>}
    <p className="preset-hint muted">{filtering ? 'Ctrl/Cmd + Enter to insert · Esc to clear' : 'Drag to add or replace · Double-click or + to insert'}</p>
  </div>;
}

function downloadPreset(preset: Preset) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(preset, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = `${preset.title.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 80) || 'preset'}.sqrpreset.json`; a.click(); URL.revokeObjectURL(url);
}

export function SavePresetDialog({ nodeId }: { nodeId: string }) {
  const [capture, setCapture] = useState<PresetCapture | null>(null), [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState(''), [description, setDescription] = useState(''), [tags, setTags] = useState('');
  const [destination, setDestination] = useState<'personal' | 'server'>('personal'), [pending, setPending] = useState(false), [replace, setReplace] = useState('');
  const server = usePresetLibrary((s) => s.serverName), entries = usePresetLibrary((s) => s.entries);
  const close = () => useEditor.getState().requestPresetSave(null);
  const titleInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true; void usePresetLibrary.getState().refresh();
    useEditor.getState().capturePreset(nodeId).then((result) => { if (active) { setCapture(result); setTitle(result.preset.title); titleInput.current?.focus(); } }, (e) => { if (active) setError(String(e.message ?? e)); });
    return () => { active = false; };
  }, [nodeId]);
  return <div className="overlay"><form className="dialog preset-save" role="dialog" aria-modal="true" aria-label="Save preset" onKeyDown={(e) => { if (e.key === 'Escape' && !pending) close(); }} onSubmit={(e) => {
    e.preventDefault(); if (!capture) return;
    setPending(true); setError(null);
    const existing = entries.find((entry) => entry.source === destination && entry.preset.id === replace)?.preset;
    const preset = { ...capture.preset, id: existing?.id ?? capture.preset.id, revision: freshId(), title: title.trim(), description, tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean) };
    usePresetLibrary.getState().save(preset, destination, existing?.revision).then(close, (e) => setError(String(e.message ?? e))).finally(() => setPending(false));
  }}>
    <h2>Save as preset</h2>
    <p className="muted">Capture this group and its children. Future drops create independent instances.</p>
    <fieldset disabled={!capture || pending}>
    <label>Title<input ref={titleInput} required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
    <label>Description<textarea maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
    <label>Tags, separated by commas<input value={tags} onChange={(e) => setTags(e.target.value)} /></label>
    <label>Save to<select value={destination} onChange={(e) => { setDestination(e.target.value as typeof destination); setReplace(''); }}><option value="personal">My presets (this browser)</option>{server && <option value="server">{server}</option>}</select></label>
    <label>Library entry<select value={replace} onChange={(e) => setReplace(e.target.value)}><option value="">Create new preset</option>{entries.filter((entry) => entry.source === destination).map((entry) => <option key={entry.preset.id} value={entry.preset.id}>New revision of {entry.preset.title}</option>)}</select></label>
    </fieldset>
    {capture && <p>{capture.preset.graph.nodes.length} nodes · {presetPorts(capture.preset)}</p>}
    {capture?.warnings.map((warning) => <p className="prop-error" key={warning}>{warning}</p>)}
    {error && <p className="prop-error" role="alert">{error}</p>}
    <div className="actions"><button type="button" disabled={pending} onClick={close}>Cancel</button><button className="primary" disabled={!capture || pending || !title.trim()}>Save preset</button></div>
  </form></div>;
}
