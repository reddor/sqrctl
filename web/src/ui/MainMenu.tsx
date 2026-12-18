import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { SqrctlConfig } from '../core/config';
import { createHostedDocument, type SavedDocument } from '../core/documentService';
import { createSourceExport } from '../core/sourceExport';
import { downloadDocument, emptyDocument } from '../editor/documents';
import { hasPendingRecording, useEditor } from '../editor/store';
import { readSongInfo, songInfoFields, type SongInfo } from '../editor/songInfo';
import packageInfo from '../../package.json';
import './mainMenu.css';

export function MainMenu({ config, onOpenConnect, onProjectLoaded }: { config: SqrctlConfig; onOpenConnect: () => void; onProjectLoaded: () => void }) {
  const connected = useEditor(s => s.connected), hasDocument = useEditor(s => !!s.document);
  const hasSamples = useEditor(s => s.document?.nodes.some(n => n.type === 'sample' || n.type === 'sequencer.wave'));
  const sharingHint = hasSamples ? 'Sampler nodes and Wave lanes need audio files that sharing cannot include.' : undefined;
  const remote = useEditor(s => s.transportKind === 'ws');
  const editing = useEditor(s => !!s.patternNode);
  const recording = useEditor(hasPendingRecording);
  const [open, setOpen] = useState(false), [about, setAbout] = useState(false);
  const [hosted, setHosted] = useState<'snapshots' | 'projects' | null>(null);
  const [songInfo, setSongInfo] = useState(false);
  const [shareTitle, setShareTitle] = useState(''), [shareBaseTitle, setShareBaseTitle] = useState('');
  const [pending, setPending] = useState(false), [result, setResult] = useState<SavedDocument | null>(null);
  const [error, setError] = useState(''), [copied, setCopied] = useState(false);
  const [sourceExport, setSourceExport] = useState(false), [seconds, setSeconds] = useState('32'), [sampleRate, setSampleRate] = useState(48000);
  const exportController = useRef<AbortController | null>(null);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null);
  const lastItem = useRef(false);
  const blocked = !connected || recording || editing || pending;
  const canConnect = config.menu?.connect ?? remote;
  useEffect(() => () => exportController.current?.abort(), []);
  const close = (focus = true) => { setOpen(false); if (focus) trigger.current?.focus(); };
  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];

  useEffect(() => {
    if (!open) return;
    const entries = items();
    entries[lastItem.current ? entries.length - 1 : 0]?.focus();
    const dismiss = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  const confirmReplace = (action: string) => window.confirm(remote
    ? `${action} This replaces the shared engine’s project for every connected editor. Download a copy first if you want to keep it.`
    : `${action} This replaces this browser’s current project and autosave. Download a copy first if you want to keep it.`);
  const replace = async (json: string) => {
    if (await useEditor.getState().loadDocument(json)) {
      useEditor.getState().closePattern();
      useEditor.getState().navigateToGroup('root');
      useEditor.getState().select(null);
      onProjectLoaded();
    }
  };
  const newProject = () => {
    close();
    if (blocked || !confirmReplace('Start an empty project?')) return;
    void replace(JSON.stringify(emptyDocument()));
  };
  const openFile = () => { close(); file.current?.click(); };
  const readFile = async (input: HTMLInputElement) => {
    const selected = input.files?.[0]; input.value = '';
    if (!selected || blocked) return;
    const previous = useEditor.getState().document;
    try {
      const json = await selected.text();
      if (useEditor.getState().document !== previous) throw new Error('The project changed while opening the file. Please open it again.');
      const content = JSON.parse(json) as { operations?: unknown } | null;
      const confirmed = content?.operations
        ? window.confirm(`Apply operations from “${selected.name}” to ${remote ? 'the shared project for every connected editor' : 'the current project'}?`)
        : confirmReplace(`Open “${selected.name}”?`);
      if (confirmed) await replace(json);
    } catch (cause) {
      useEditor.getState().reportError(`Cannot load patch “${selected.name}”. ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  };
  const download = async () => {
    close();
    setPending(true);
    try {
      const document = await useEditor.getState().settledDocument();
      downloadDocument(document);
      useEditor.getState().markSaved(document);
    } catch (cause) { useEditor.getState().reportError(cause); }
    finally { setPending(false); }
  };
  const showHosted = (kind: 'snapshots' | 'projects') => {
    const title = readSongInfo(useEditor.getState().document?.data ?? {}).title;
    setShareTitle(title); setShareBaseTitle(title);
    close(); setResult(null); setError(''); setCopied(false); setHosted(kind);
  };
  const saveHosted = async () => {
    const endpoint = hosted && config.services?.[hosted];
    if (!hasDocument || !endpoint || blocked) return;
    setPending(true); setError('');
    try {
      let document = await useEditor.getState().settledDocument();
      if (hosted === 'snapshots') {
        if (!await useEditor.getState().setSongInfo({ title: shareTitle }, { title: shareBaseTitle }))
          throw new Error(useEditor.getState().lastError ?? 'Could not save the song title.');
        document = await useEditor.getState().settledDocument();
        if (readSongInfo(document.data).title !== shareTitle.trim())
          throw new Error('Song info changed elsewhere. Reload it before sharing.');
        // Keep retries valid if the upload fails after the local edit succeeded.
        setShareTitle(shareTitle.trim()); setShareBaseTitle(shareTitle.trim());
      }
      setResult(await createHostedDocument(endpoint, document));
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setPending(false); }
  };
  const links = config.links;
  const closeExport = () => { exportController.current?.abort(); exportController.current = null; setPending(false); setSourceExport(false); };
  const exportSource = async () => {
    const endpoint = config.services?.sourceExport;
    if (!hasDocument || !endpoint || blocked || exportController.current) return;
    const controller = new AbortController(); exportController.current = controller;
    setPending(true); setError('');
    const timeout = setTimeout(() => controller.abort(new Error('Source export timed out. Try a shorter duration.')), 130000);
    try {
      const document = await useEditor.getState().settledDocument();
      controller.signal.throwIfAborted();
      const blob = await createSourceExport(endpoint, document, Number(seconds), sampleRate, controller.signal, useEditor.getState().samples);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob), link = window.document.createElement('a');
      const title = typeof document.data.title === 'string' ? document.data.title : 'song';
      link.href = url; link.download = `${title.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 80) || 'song'}-source.zip`;
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSourceExport(false);
    } catch (cause) {
      if (exportController.current === controller) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      clearTimeout(timeout);
      if (exportController.current === controller) { exportController.current = null; setPending(false); }
    }
  };
  const link = (label: string, href: string | undefined) => href && <a role="menuitem" tabIndex={-1} href={href} target="_blank" rel="noopener noreferrer" onClick={() => close()}>{label}<span aria-hidden="true">↗</span></a>;

  return <div className="main-menu" ref={root} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
  }}>
    <button ref={trigger} className="main-menu-trigger" aria-label="SQRCTL main menu" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? 'sqrctl-main-menu' : undefined}
      onClick={() => { lastItem.current = false; setOpen(!open); }}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); lastItem.current = event.key === 'ArrowUp'; setOpen(true); }
      }}>SQRCTL <span aria-hidden="true">⌄</span></button>
    <input ref={file} aria-label="Open project file" type="file" accept=".json,application/json" hidden onChange={event => void readFile(event.currentTarget)} />
    {open && <div ref={menu} className="main-menu-panel" id="sqrctl-main-menu" role="menu" aria-label="SQRCTL" onKeyDown={event => {
      const entries = items(), current = entries.indexOf(document.activeElement as HTMLElement);
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      else if (event.key === 'Tab') close();
      else if (event.key === ' ' && event.target instanceof HTMLAnchorElement) { event.preventDefault(); event.target.click(); }
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
        entries[next]?.focus();
      } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== ' ') {
        event.preventDefault();
        [...entries.slice(current + 1), ...entries.slice(0, current + 1)].find(item => item.textContent?.trim().toLowerCase().startsWith(event.key.toLowerCase()))?.focus();
      }
    }}>
      <div role="group" aria-label="Project">
        {config.menu?.newProject !== false && <button role="menuitem" tabIndex={-1} disabled={blocked} onClick={newProject}>{remote ? 'Clear shared project…' : 'New project…'}</button>}
        {config.menu?.openFile !== false && <button role="menuitem" tabIndex={-1} disabled={blocked} onClick={openFile}>{remote ? 'Load into shared engine…' : 'Open file…'}</button>}
        <button role="menuitem" tabIndex={-1} disabled={blocked || !hasDocument} onClick={() => { close(); setSongInfo(true); }}>Song info…</button>
        {config.menu?.download !== false && <button role="menuitem" tabIndex={-1} disabled={!hasDocument || editing || recording || pending} onClick={download}>Download project…</button>}
        {config.services?.sourceExport && <button role="menuitem" tabIndex={-1} disabled={blocked || !hasDocument} onClick={() => { close(); setError(''); setSourceExport(true); }}>Source export…</button>}
      </div>
      {(config.services?.snapshots || config.services?.projects || links?.projects || links?.collaboration || links?.account) && <div role="group" aria-label="Online services">
        {config.services?.snapshots && <button role="menuitem" tabIndex={-1} disabled={blocked || hasSamples} title={sharingHint} onClick={() => showHosted('snapshots')}>Share snapshot…</button>}
        {config.services?.projects && <button role="menuitem" tabIndex={-1} disabled={blocked || hasSamples} title={sharingHint} onClick={() => showHosted('projects')}>Save a cloud copy…</button>}
        {link('My projects', links?.projects)}
        {link('Collaboration…', links?.collaboration)}
        {link('Account', links?.account)}
      </div>}
      {canConnect && <div role="group" aria-label="Engine"><button role="menuitem" tabIndex={-1} disabled={recording || editing || pending} onClick={() => { close(); onOpenConnect(); }}>Connect to engine…</button></div>}
      <div role="group" aria-label="Help">
        {link('SQRCTL home', links?.home)}
        {link('Documentation', links?.documentation)}
        {link('Native downloads', links?.downloads)}
        {link('Source code', links?.source)}
        {config.menu?.about !== false && <button role="menuitem" tabIndex={-1} onClick={() => { close(); setAbout(true); }}>About SQRCTL</button>}
      </div>
    </div>}
    {about && <MenuDialog title="About SQRCTL" returnFocus={trigger.current} onClose={() => setAbout(false)}>
      <p>Web editor {packageInfo.version}. (c) Simon Ley 2012-2026</p>
      <div className="actions"><button onClick={() => setAbout(false)}>Close</button></div>
    </MenuDialog>}
    {songInfo && <SongInfoDialog blocked={blocked} remote={remote} returnFocus={trigger.current} onClose={() => setSongInfo(false)} />}
    {sourceExport && <MenuDialog title="Source export" returnFocus={trigger.current} onClose={closeExport}>
      <p>Download a ZIP with a standalone C++ song player, build files, a WAV rendering example, and this project.</p>
      <p>Exports start at the beginning of the arrangement. Include repeats and effect tails in the duration. Live inputs and tempo changes are unsupported.</p>
      {hasSamples && <p>Sample names, IDs and audio format are sent with the project. WAV audio stays on your device. Supply the buffers through <code>getSamplePtr</code> using the included sample manifest.</p>}
      <p className="muted">This sends the current project to {new URL(config.services!.sourceExport!, location.href).host} for conversion.</p>
      <form onSubmit={event => { event.preventDefault(); void exportSource(); }}>
        <fieldset className="source-export-options" disabled={pending}>
          <label>Duration (seconds)<input type="number" min="0.1" max="600" step="any" required value={seconds} onChange={event => setSeconds(event.target.value)} /></label>
          <label>Sample rate<select value={sampleRate} onChange={event => setSampleRate(Number(event.target.value))}>
            <option value={44100}>44,100 Hz</option><option value={48000}>48,000 Hz</option><option value={96000}>96,000 Hz</option>
          </select></label>
        </fieldset>
        {pending && <p role="status">Converting the arrangement…</p>}
        {error && <p role="alert" className="prop-error">{error}</p>}
        <div className="actions"><button type="button" onClick={closeExport}>Cancel</button><button type="submit" className="primary" disabled={blocked}>{pending ? 'Exporting…' : 'Download source ZIP'}</button></div>
      </form>
    </MenuDialog>}
    {hosted && <MenuDialog title={hosted === 'snapshots' ? 'Share snapshot' : 'Save a cloud copy'} returnFocus={trigger.current} onClose={() => { if (!pending) setHosted(null); }}>
      {result ? <>
        <p>{hosted === 'snapshots' ? 'Snapshot created. Anyone with this link can open it.' : 'A new cloud copy was saved.'} Later edits here do not update this copy.</p>
        <label className="document-link">{hosted === 'snapshots' ? 'Shareable link' : 'Cloud project link'}<input readOnly value={result.url} onFocus={event => event.currentTarget.select()} /></label>
        <div className="actions"><a href={result.url} target="_blank" rel="noopener noreferrer">Open link ↗</a><button onClick={() => {
          void navigator.clipboard?.writeText(result.url).then(() => { setCopied(true); setError(''); }, () => setError('Select the link above and copy it manually.'));
          if (!navigator.clipboard) setError('Select the link above and copy it manually.');
        }}>{copied ? 'Copied' : 'Copy link'}</button><button onClick={() => setHosted(null)}>Done</button></div>
      </> : <form onSubmit={event => { event.preventDefault(); void saveHosted(); }}>
        <p>{hosted === 'snapshots' ? 'Upload a snapshot of this project and create a link. Anyone with the link can open that snapshot.' : 'Upload this project as a new cloud copy. Existing cloud projects will not be overwritten.'}</p>
        {hosted === 'snapshots' && <>
          <label className="song-title-field">Song title<input maxLength={200} placeholder="Untitled project" value={shareTitle} disabled={pending} onChange={event => setShareTitle(event.target.value)} /></label>
          <p className="muted">Creating the link also saves this title in {remote ? 'the shared' : 'the current'} project.</p>
          {error && <button type="button" disabled={blocked} onClick={() => {
            const title = readSongInfo(useEditor.getState().document?.data ?? {}).title;
            setShareTitle(title); setShareBaseTitle(title); setError('');
          }}>Reload song title</button>}
        </>}
        <p className="muted">This sends the current project to {new URL(config.services![hosted]!).host}. Later edits stay here until you save another copy.</p>
        <div className="actions"><button type="button" disabled={pending} onClick={() => setHosted(null)}>Cancel</button><button type="submit" className="primary" disabled={blocked}>{pending ? 'Saving…' : hosted === 'snapshots' ? 'Create link' : 'Save copy'}</button></div>
      </form>}
      {error && <p role="alert" className="prop-error">{error}</p>}
    </MenuDialog>}
  </div>;
}

function SongInfoDialog({ onClose, returnFocus, blocked, remote }: { onClose: () => void; returnFocus: HTMLElement | null; blocked: boolean; remote: boolean }) {
  const [base, setBase] = useState(() => readSongInfo(useEditor.getState().document?.data ?? {}));
  const [draft, setDraft] = useState(base), [pending, setPending] = useState(false), [error, setError] = useState('');
  const changes: Partial<SongInfo> = {};
  for (const { key } of songInfoFields) if (draft[key] !== base[key]) changes[key] = draft[key];
  const save = async () => {
    if (pending || blocked) return;
    setPending(true); setError('');
    try {
      if (await useEditor.getState().setSongInfo(changes, base)) onClose();
      else setError(useEditor.getState().lastError ?? 'Could not save song info.');
    } finally { setPending(false); }
  };
  return <MenuDialog title="Song info" returnFocus={returnFocus} onClose={() => { if (!pending) onClose(); }}>
    <p>These details are saved with {remote ? 'the shared' : 'your'} project and included in shared snapshots and downloads.</p>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <fieldset className="song-info-fields" disabled={pending || blocked}>
        {songInfoFields.map(({ key, label, maxLength }) => <label key={key}>{label}{key === 'description'
          ? <textarea rows={4} maxLength={maxLength} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
          : <input maxLength={maxLength} placeholder={key === 'title' ? 'Untitled project' : 'Optional'} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />}</label>)}
      </fieldset>
      {error && <><p role="alert" className="prop-error">{error}</p><button type="button" disabled={pending || blocked} onClick={() => {
        const current = readSongInfo(useEditor.getState().document?.data ?? {}); setBase(current); setDraft(current); setError('');
      }}>Reload song info</button></>}
      <div className="actions"><button type="button" disabled={pending} onClick={onClose}>Cancel</button><button type="submit" className="primary" disabled={pending || blocked || !Object.keys(changes).length}>{pending ? 'Saving…' : 'Save song info'}</button></div>
    </form>
  </MenuDialog>;
}

function MenuDialog({ title, onClose, children, returnFocus }: { title: string; onClose: () => void; children: ReactNode; returnFocus: HTMLElement | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => { dialog.close(); returnFocus?.focus(); }; }, [returnFocus]);
  return createPortal(<dialog ref={ref} className="dialog menu-dialog" aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}>
    <h2>{title}</h2>{children}
  </dialog>, document.body);
}
