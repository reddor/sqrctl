import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { materialize, searchRows, soundName, type CatalogRow } from '../editor/sampleCatalog';
import { startSoundDrag, endSoundDrag } from '../editor/sampleDrag';
import { defaultAddPosition } from '../editor/graph';
import { useLibraryPreview } from './useLibraryPreview';
import { useSampleCatalog } from './useSampleCatalog';
import './sampleLibrary.css';

const rowHeight = 46;
const lengthLabel = (s: CatalogRow) => (s.frames / s.rate).toFixed(s.frames < s.rate ? 3 : 2) + ' s';

export function SampleLibrary({ open, close }: { open: boolean; close: () => void }) {
  const catalog = useSampleCatalog(open);
  const preview = useLibraryPreview(open);
  const [query, setQuery] = useState(''), [tag, setTag] = useState(''), [favorites, setFavorites] = useState(false);
  const [active, setActive] = useState(''), [over, setOver] = useState(false);
  const [top, setTop] = useState(0), [height, setHeight] = useState(500);
  const scroller = useRef<HTMLDivElement>(null);
  const workspace = useEditor(s => s.workspace);
  const selected = useEditor(s => s.document?.nodes.find(n => n.id === s.selected));
  const locked = useEditor(s => !s.connected || s.importingSample || s.sequenceBusy ||
    ['pending', 'recording', 'finishing'].includes(s.engineStatus?.sequencing?.take?.state ?? ''));
  const tags = useMemo(() => [...new Set(catalog.rows.flatMap(s => s.tags))].sort(), [catalog.rows]);
  const rows = useMemo(() => searchRows(catalog.rows, query, tag, favorites), [catalog.rows, query, tag, favorites]);
  const index = rows.findIndex(r => r.id === active);
  const sound = rows[index];
  const start = Math.max(0, Math.floor(top / rowHeight) - 2);
  const end = Math.min(rows.length, Math.ceil((top + height) / rowHeight) + 2);
  const { pack, collection, busy } = catalog;
  const replace = workspace === 'patch' && selected?.type === 'sample';
  const wave = workspace === 'patch' && selected?.type === 'sequencer.wave';
  useEffect(() => {
    const node = scroller.current!;
    const observer = new ResizeObserver(() => setHeight(node.clientHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setTop(0);
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [query, tag, favorites, collection]);
  useEffect(() => { if (!sound) preview.clear(); }, [sound, preview.clear]);
  useEffect(() => { setTag(''); setFavorites(false); setQuery(''); }, [collection]);
  function audition(next: CatalogRow) {
    setActive(next.id);
    if (preview.playing === next.id) preview.stop();
    else preview.play(next);
  }
  function navigate(e: React.KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); preview.stop(); return; }
    if ((e.target as Element).closest('input:not([type=search]),select')) return;
    if (!rows.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      const next = index < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, index + (e.key === 'ArrowDown' ? 1 : -1)));
      const list = scroller.current!;
      if (next * rowHeight < list.scrollTop) list.scrollTop = next * rowHeight;
      if ((next + 1) * rowHeight > list.scrollTop + height) list.scrollTop = (next + 1) * rowHeight - height;
      if (next !== index) audition(rows[next]);
    } else if (e.key === 'Enter' && !(e.target as Element).closest('button')) {
      e.stopPropagation(); e.preventDefault(); audition(sound ?? rows[0]);
    }
  }
  async function useSound(s: CatalogRow) {
    if (!s.load || locked) return;
    preview.stop();
    try {
      const file = await materialize(s);
      const state = useEditor.getState();
      if (!state.document) return;
      if (workspace === 'arrange') await state.importWave(file, { beat: state.engineStatus?.beat ?? 0 });
      else if (workspace === 'live') await state.importWave(file, { slot: 0 });
      else if (wave) await state.importWave(file, { nodeId: selected.id });
      else await state.importSample(file, replace ? { id: selected.id } :
        { parent: state.currentGroup, position: defaultAddPosition(state.document, state.currentGroup, state.types) });
    } catch (reason) { useEditor.getState().reportError(reason); }
  }
  return <aside id="sample-library" aria-label="Sample library" hidden={!open} className={over ? 'drag-over' : ''}
    onKeyDown={navigate}
    onDragOver={e => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.stopPropagation(); e.preventDefault(); e.dataTransfer.dropEffect = busy ? 'none' : 'copy'; setOver(!busy);
    }}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
    onDrop={e => {
      e.preventDefault(); e.stopPropagation(); setOver(false);
      if (!busy && e.dataTransfer.types.includes('Files')) void catalog.fromDrop(e.dataTransfer);
    }}>
    <header>
      <strong>Samples</strong>
      <button title="Choose a folder to scan" disabled={busy} onClick={() => void catalog.chooseFolder()}>＋ Folder</button>
      <button disabled={busy} onClick={() => catalog.fileInput.current?.click()}>Files…</button>
      <button title="Close sample library" aria-label="Close sample library" onClick={close}>×</button>
    </header>
    <input hidden ref={catalog.directoryInput} aria-label="Scan WAV folder" type="file" multiple {...{ webkitdirectory: '' }}
      onChange={e => { void catalog.fromFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
    <input hidden ref={catalog.fileInput} aria-label="Index WAV files" type="file" accept=".wav,audio/wav" multiple
      onChange={e => { void catalog.fromFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
    <div className="sample-filters">
      <div>
        <select aria-label="Sample collection" value={collection} onChange={e => catalog.setCollection(e.target.value)}>
          <option value="">All sounds</option>
          <option>Imported</option>
          {catalog.host && <option>Server</option>}
          {catalog.packs.map(p => <option key={p.name}>{p.name}</option>)}
        </select>
        {pack && <>
          <button disabled={busy} title="Rescan folder" aria-label="Rescan folder" onClick={() => pack.name.startsWith('Files · ') ? catalog.fileInput.current?.click() : void catalog.chooseFolder(pack)}>↻</button>
          <button disabled={busy} title="Remove from library, keeping original and imported files" aria-label="Remove folder" onClick={() => void catalog.remove()}>−</button>
        </>}
        {catalog.host && <button title="Scan folders configured on this server" disabled={busy}
          onClick={() => void catalog.scanServer()}>{catalog.server.length ? 'Rescan server' : 'Scan server'}</button>}
      </div>
      <input type="search" aria-label="Search samples" placeholder="Search files, folders or tags" value={query} onChange={e => setQuery(e.target.value)} />
      <div>
        <select aria-label="Filter by tag" value={tag} onChange={e => setTag(e.target.value)}>
          <option value="">All tags</option>{tags.map(t => <option key={t}>{t}</option>)}
        </select>
        <button aria-pressed={favorites} onClick={() => setFavorites(!favorites)}>★ Favorites</button>
      </div>
      <div className="sample-count" role="status">
        {catalog.progress ? <>{catalog.progress}<button onClick={catalog.cancel}>Cancel</button></> :
          <><span>{rows.length} {rows.length === 1 ? 'sound' : 'sounds'}</span><span title={catalog.notice}>{catalog.notice}</span></>}
      </div>
    </div>
    <div className="sound-results" tabIndex={0} role="group" aria-label="Sample results" ref={scroller} onScroll={e => setTop(e.currentTarget.scrollTop)}>
      {!rows.length && catalog.ready && !catalog.progress && <div className="sound-empty">
        {query || tag || favorites ? 'No matching sounds' : collection ? 'No sounds in this collection' : 'Drop a folder or WAV files here'}
        <p>{query || tag || favorites ? 'Try another filter.' : 'Scan without adding sounds to the audio engine. Click a sound or use ↑ and ↓ to audition it.'}</p>
      </div>}
      <div style={{ height: rows.length * rowHeight, position: 'relative' }}>
        {rows.slice(start, end).map((s, i) => <div key={s.id} className="sound-result" data-active={s.id === active}
          style={{ top: (start + i) * rowHeight, height: rowHeight }}>
          <button draggable={!!s.load && !locked} title={s.aliases.join('\n')} aria-label={'Audition ' + soundName(s.path)}
            onDragStart={e => { preview.clear(); setActive(s.id); startSoundDrag(e.dataTransfer, s); }}
            onDragEnd={endSoundDrag} onClick={() => { scroller.current?.focus({ preventScroll: true }); audition(s); }}>
            <span className="sound-play">{preview.playing === s.id ? '■' : !s.load ? '○' : '▶'}</span>
            <span><b>{soundName(s.path)}</b><small>{[lengthLabel(s), ...s.tags].join(' · ')}</small></span>
          </button>
          <button aria-label={'Favorite ' + soundName(s.path)} aria-pressed={s.favorite}
            onClick={() => catalog.edit(s.id, { favorite: !s.favorite })}>{s.favorite ? '★' : '☆'}</button>
        </div>)}
      </div>
    </div>
    <section className="sound-details" hidden={!sound}>
      <div className="sound-wave"><canvas ref={preview.canvas} /><div ref={preview.line} hidden /></div>
      {sound && <>
        <strong title={sound.aliases.join('\n')}>{sound.path}</strong>
        <small>{sound.channels === 1 ? 'Mono' : 'Stereo'} · {sound.rate / 1000} kHz · {lengthLabel(sound)}
          {sound.aliases.length > 1 && ' · ' + sound.aliases.length + ' files'}</small>
        <div className="library-playback">
          <button disabled={!sound.load || preview.muted} onClick={() => audition(sound)}>{preview.playing === sound.id ? '■ Stop' : '▶ Play'}</button>
          <input type="range" min="0" max="1" step=".01" aria-label="Audition volume" value={preview.volume} onChange={e => preview.setVolume(e.target.valueAsNumber)} />
          <button className="primary" disabled={!sound.load || locked} onClick={() => void useSound(sound)}>
            {replace ? 'Replace WAV' : wave ? 'Add pattern' : workspace === 'patch' ? 'Add sampler' : 'Add Wave'}
          </button>
        </div>
        <div className="sound-tags">
          <input key={sound.id + '/' + JSON.stringify(catalog.edits[sound.id]?.tags)} aria-label="Sample tags" title="Comma-separated tags. Suggested from filename and folder."
            defaultValue={sound.tags.join(', ')} placeholder="Add tags, separated by commas" maxLength={256}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            onBlur={e => {
              if (e.currentTarget.value === sound.tags.join(', ')) return;
              catalog.edit(sound.id, { tags: [...new Set(e.currentTarget.value.split(',').map(t => t.trim()).filter(Boolean))] });
            }} />
          {catalog.edits[sound.id]?.tags && <button title="Restore suggested tags" aria-label="Restore suggested tags" onClick={() => catalog.edit(sound.id, { tags: undefined })}>↺</button>}
        </div>
      </>}
      <small role="status">{preview.error || (!sound?.load ? 'Reselect the folder to reconnect its files.' : preview.muted ? 'Enable audio to audition.' :
        'Drag to a sampler, Wave track or Live slot.')}</small>
    </section>
    {!sound && <footer>↑ ↓ Audition · Esc Stop · Drag to use</footer>}
    {over && <div className="sound-drop">Scan WAVs in this collection</div>}
  </aside>;
}
