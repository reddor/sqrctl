import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { SqrctlConfig } from '../core/config';
import { createHostedDocument, type SavedDocument } from '../core/documentService';
import { downloadDocument, emptyDocument } from '../editor/documents';
import { useEditor } from '../editor/store';
import packageInfo from '../../package.json';
import './mainMenu.css';

export function MainMenu({ config, onOpenConnect }: { config: SqrctlConfig; onOpenConnect: () => void }) {
  const connected = useEditor(s => s.connected), hasDocument = useEditor(s => !!s.document);
  const remote = useEditor(s => s.transportKind === 'ws');
  const editing = useEditor(s => !!s.patternNode);
  const recording = useEditor(s => s.recordArmed || s.sequenceBusy || ['pending', 'recording', 'finishing'].includes(s.engineStatus?.sequencing?.take?.state ?? '') || (s.engineStatus?.sequencing?.take?.state === 'ready' && s.engineStatus.sequencing.take.id !== s.committedTake));
  const [open, setOpen] = useState(false), [about, setAbout] = useState(false);
  const [hosted, setHosted] = useState<'snapshots' | 'projects' | null>(null);
  const [pending, setPending] = useState(false), [result, setResult] = useState<SavedDocument | null>(null);
  const [error, setError] = useState(''), [copied, setCopied] = useState(false);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null);
  const lastItem = useRef(false);
  const blocked = !connected || recording || editing || pending;
  const canConnect = config.menu?.connect ?? remote;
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
    } catch (cause) { useEditor.getState().reportError(cause); }
  };
  const download = () => {
    close();
    const document = useEditor.getState().document;
    if (document) { downloadDocument(document); useEditor.getState().markSaved(); }
  };
  const showHosted = (kind: 'snapshots' | 'projects') => {
    close(); setResult(null); setError(''); setCopied(false); setHosted(kind);
  };
  const saveHosted = async () => {
    const document = useEditor.getState().document, endpoint = hosted && config.services?.[hosted];
    if (!document || !endpoint || pending || blocked) return;
    setPending(true); setError('');
    try { setResult(await createHostedDocument(endpoint, document)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setPending(false); }
  };
  const links = config.links;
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
        {config.menu?.download !== false && <button role="menuitem" tabIndex={-1} disabled={!hasDocument || editing || recording} onClick={download}>Download project…</button>}
      </div>
      {(config.services?.snapshots || config.services?.projects || links?.projects || links?.collaboration || links?.account) && <div role="group" aria-label="Online services">
        {config.services?.snapshots && <button role="menuitem" tabIndex={-1} disabled={blocked} onClick={() => showHosted('snapshots')}>Share snapshot…</button>}
        {config.services?.projects && <button role="menuitem" tabIndex={-1} disabled={blocked} onClick={() => showHosted('projects')}>Save a cloud copy…</button>}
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
        <button role="menuitem" tabIndex={-1} onClick={() => { close(); setAbout(true); }}>About SQRCTL</button>
      </div>
    </div>}
    {about && <MenuDialog title="About SQRCTL" returnFocus={trigger.current} onClose={() => setAbout(false)}>
      <p>A modular synthesizer and sequencer.</p>
      <p className="muted">Web editor {packageInfo.version}. Local projects stay in this browser until you download them or send a copy to a configured service.</p>
      <div className="actions"><button onClick={() => setAbout(false)}>Close</button></div>
    </MenuDialog>}
    {hosted && <MenuDialog title={hosted === 'snapshots' ? 'Share snapshot' : 'Save a cloud copy'} returnFocus={trigger.current} onClose={() => { if (!pending) setHosted(null); }}>
      {result ? <>
        <p>{hosted === 'snapshots' ? 'Snapshot created. Anyone with this link can open it.' : 'A new cloud copy was saved.'} Later edits here do not update this copy.</p>
        <label className="document-link">{hosted === 'snapshots' ? 'Shareable link' : 'Cloud project link'}<input readOnly value={result.url} onFocus={event => event.currentTarget.select()} /></label>
        <div className="actions"><a href={result.url} target="_blank" rel="noopener noreferrer">Open link ↗</a><button onClick={() => {
          void navigator.clipboard?.writeText(result.url).then(() => { setCopied(true); setError(''); }, () => setError('Select the link above and copy it manually.'));
          if (!navigator.clipboard) setError('Select the link above and copy it manually.');
        }}>{copied ? 'Copied' : 'Copy link'}</button><button onClick={() => setHosted(null)}>Done</button></div>
      </> : <>
        <p>{hosted === 'snapshots' ? 'Upload a snapshot of this project and create a link. Anyone with the link can open that snapshot.' : 'Upload this project as a new cloud copy. Existing cloud projects will not be overwritten.'}</p>
        <p className="muted">This sends the current project to {new URL(config.services![hosted]!).host}. Later edits stay here until you save another copy.</p>
        <div className="actions"><button disabled={pending} onClick={() => setHosted(null)}>Cancel</button><button className="primary" disabled={blocked} onClick={() => void saveHosted()}>{pending ? 'Saving…' : hosted === 'snapshots' ? 'Create link' : 'Save copy'}</button></div>
      </>}
      {error && <p role="alert" className="prop-error">{error}</p>}
    </MenuDialog>}
  </div>;
}

function MenuDialog({ title, onClose, children, returnFocus }: { title: string; onClose: () => void; children: ReactNode; returnFocus: HTMLElement | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => { dialog.close(); returnFocus?.focus(); }; }, [returnFocus]);
  return createPortal(<dialog ref={ref} className="dialog menu-dialog" aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}>
    <h2>{title}</h2>{children}
  </dialog>, document.body);
}
