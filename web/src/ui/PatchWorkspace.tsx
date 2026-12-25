import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { groupPath } from '../editor/navigation';
import { usePresetLibrary } from '../presets/store';
import { ErrorBoundary } from './ErrorBoundary';
import { GraphEditor, type Reveal } from './GraphEditor';
import { PatchFinder } from './PatchFinder';
import { PatchStart } from './PatchStart';
import { Palette } from './Palette';
import { Properties } from './Properties';
import './patchWorkspace.css';

type Panel = 'library' | 'properties';

export function PatchWorkspace({ closeSamples }: { closeSamples: () => void }) {
  const group = useEditor(s => s.currentGroup);
  const doc = useEditor(s => s.document);
  const path = groupPath(doc, group);
  const parent = path.at(-2);
  const [drawer, setDrawer] = useState<Panel | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [finding, setFinding] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [layoutHost, setLayoutHost] = useState<HTMLDivElement | null>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  const closeDrawer = () => {
    setDrawer(null);
    trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => { setDrawer(null); }, [group]);
  useEffect(() => {
    if (!drawer) return;
    const graph = workspace.current?.querySelector<HTMLElement>('.patch-stage');
    if (graph) graph.inert = true;
    workspace.current?.querySelector<HTMLElement>('#patch-' + drawer)?.focus({ preventScroll: true });
    const resize = () => { if (!trigger.current?.offsetWidth) setDrawer(null); };
    window.addEventListener('resize', resize);
    return () => {
      if (graph) graph.inert = false;
      window.removeEventListener('resize', resize);
    };
  }, [drawer]);

  useEffect(() => {
    const findNode = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.isComposing || !workspace.current?.offsetWidth || document.querySelector('[role="dialog"], dialog[open]')) return;
      if (!(e.target instanceof Element) || (e.target !== document.body && !workspace.current.contains(e.target))) return;
      if (e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f' && useEditor.getState().document) {
        e.preventDefault();
        setFinding(true);
        return;
      }
      if (e.key !== '/' || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      usePresetLibrary.getState().setOpen(false);
      const button = workspace.current.querySelector<HTMLButtonElement>('[aria-controls="patch-library"]');
      if (button?.offsetWidth) { trigger.current = button; setDrawer('library'); }
      else {
        setExpanded(false);
        if (workspace.current.closest('[data-samples="true"]')) closeSamples();
      }
      requestAnimationFrame(() => search.current?.select());
    };
    window.addEventListener('keydown', findNode);
    return () => window.removeEventListener('keydown', findNode);
  }, [closeSamples]);

  const toggle = (panel: Panel, label: string) => (
    <button className="patch-toggle" aria-label={label} title={label} aria-controls={'patch-' + panel} aria-expanded={drawer === panel}
      onClick={e => {
        trigger.current = e.currentTarget;
        if (drawer === panel) closeDrawer();
        else setDrawer(panel);
      }}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect x="2" y="3" width="16" height="14" rx="2" />
        <path d={panel === 'library' ? 'M8 3v14' : 'M12 3v14'} />
      </svg><span>{label}</span>
    </button>
  );

  // Only follow additions initiated here. A drop already has a visible position,
  // and a collaborator's edit should never move this user's viewport.
  const insert = async (action: Promise<unknown>) => {
    await action;
    const { selected, document, currentGroup } = useEditor.getState();
    if (!selected || !document) return;
    const existing = new Set(doc?.nodes.map(n => n.id));
    if (existing.has(selected)) return;
    const added = document.nodes.filter(n => n.parent === currentGroup && !existing.has(n.id));
    if (added.length) setReveal({ ids: added.map(n => n.id) });
    if (drawer === 'library') closeDrawer();
  };

  const locate = (id: string, focus: Reveal['focus'] = 'graph') => {
    const state = useEditor.getState();
    const node = state.document?.nodes.find(n => n.id === id);
    if (!node) return;
    state.navigateToGroup(node.parent);
    state.select(id);
    setDrawer(null);
    setReveal({ ids: [id], focus });
  };
  const empty = group === 'root' && doc?.nodes.every(n => ['root', 'master', 'mixer-sum'].includes(n.id));

  return <div ref={workspace} className="body patch-workspace" data-expanded={expanded} data-drawer={drawer} onKeyDown={e => {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape' && drawer && !finding) { e.preventDefault(); closeDrawer(); }
  }}>
    <nav className="graph-breadcrumbs" aria-label="Graph hierarchy">
      {toggle('library', 'Library')}
      {parent && <button className="go-up" aria-label="Go to parent group" title="Go to parent (Alt+↑)"
        onClick={() => useEditor.getState().navigateToGroup(parent.id)}>↑</button>}
      <ol>
        {path.map((node, i) => <li key={node.id}>
          {i > 0 && <span className="breadcrumb-separator" aria-hidden="true">›</span>}
          <button aria-current={node.id === group ? 'page' : undefined}
            title={node.id === 'root' ? 'Root' : `${node.name || node.type} (${node.type})`}
            onClick={() => useEditor.getState().navigateToGroup(node.id)}>{node.id === 'root' ? 'Root' : node.name || node.type}</button>
        </li>)}
      </ol>
      <button className="patch-tool" aria-label="Find in patch" title="Find in patch (Ctrl/Cmd F)"
        aria-keyshortcuts="Control+f Meta+f" disabled={!doc} aria-haspopup="dialog" onClick={() => setFinding(true)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8" cy="8" r="5.5" /><path d="m12 12 5 5" /></svg>
        <span>Find</span>
      </button>
      <div ref={setLayoutHost} />
      <button className="patch-tool expand-canvas" aria-label={expanded ? 'Restore side panels' : 'Expand canvas'}
        title={expanded ? 'Restore side panels' : 'Expand canvas'} onClick={() => setExpanded(!expanded)}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d={expanded ? 'M2 7h5V2m6 0v5h5m0 6h-5v5M7 18v-5H2' : 'M2 7V2h5m6 0h5v5m0 6v5h-5m-6 0H2v-5'} />
        </svg>
      </button>
      {toggle('properties', 'Properties')}
    </nav>
    <div className="patch-stage">
      {empty && <PatchStart play={id => locate(id, 'keyboard')} />}
      <ErrorBoundary><GraphEditor layoutHost={layoutHost} reveal={reveal} onRevealed={() => setReveal(null)} /></ErrorBoundary>
    </div>
    {finding && doc && <PatchFinder doc={doc} group={group} locate={locate} close={() => setFinding(false)} />}
    {drawer && <div className="patch-backdrop" aria-hidden="true" onClick={closeDrawer} />}
    <aside id="patch-library" aria-label="Library" tabIndex={-1} onDragStart={e => {
      if (drawer && e.dataTransfer.types.some(type => type.startsWith('application/sqrctl-'))) {
        requestAnimationFrame(() => setDrawer(null));
      }
    }}>
      <Palette insert={insert} searchRef={search} />
    </aside>
    <aside id="patch-properties" aria-label="Properties" tabIndex={-1}>
      <Properties onLocate={locate} />
    </aside>
  </div>;
}
