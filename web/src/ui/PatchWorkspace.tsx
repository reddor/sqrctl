import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { groupPath } from '../editor/navigation';
import { usePresetLibrary } from '../presets/store';
import { ErrorBoundary } from './ErrorBoundary';
import { GraphEditor } from './GraphEditor';
import { Palette } from './Palette';
import { Properties } from './Properties';

type Panel = 'library' | 'properties';

export function PatchWorkspace() {
  const group = useEditor(s => s.currentGroup);
  const doc = useEditor(s => s.document);
  const path = groupPath(doc, group);
  const parent = path.at(-2);
  const [drawer, setDrawer] = useState<Panel | null>(null);
  const [reveal, setReveal] = useState<string[]>([]);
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
    const graph = workspace.current?.querySelector<HTMLElement>('.graph-canvas');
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
      if (e.key !== '/' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !workspace.current?.offsetWidth) return;
      if (!(e.target instanceof Element) || (e.target !== document.body && !workspace.current.contains(e.target))) return;
      if (e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      usePresetLibrary.getState().setOpen(false);
      const button = workspace.current.querySelector<HTMLButtonElement>('[aria-controls="patch-library"]');
      if (button?.offsetWidth) { trigger.current = button; setDrawer('library'); }
      requestAnimationFrame(() => search.current?.select());
    };
    window.addEventListener('keydown', findNode);
    return () => window.removeEventListener('keydown', findNode);
  }, []);

  const toggle = (panel: Panel, label: string) => (
    <button className="patch-toggle" aria-controls={'patch-' + panel} aria-expanded={drawer === panel}
      onClick={e => {
        trigger.current = e.currentTarget;
        if (drawer === panel) closeDrawer();
        else setDrawer(panel);
      }}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect x="2" y="3" width="16" height="14" rx="2" />
        <path d={panel === 'library' ? 'M8 3v14' : 'M12 3v14'} />
      </svg>{label}
    </button>
  );

  // Only follow additions initiated here. A drop already has a visible position,
  // and a collaborator's edit should never move this user's viewport.
  const insert = async (action: Promise<void>) => {
    await action;
    const { selected, document, currentGroup } = useEditor.getState();
    if (!selected || !document) return;
    const existing = new Set(doc?.nodes.map(n => n.id));
    if (existing.has(selected)) return;
    const added = document.nodes.filter(n => n.parent === currentGroup && !existing.has(n.id));
    setReveal(added.map(n => n.id));
    if (drawer === 'library') closeDrawer();
  };

  return <div ref={workspace} className="body patch-workspace" data-drawer={drawer} onKeyDown={e => {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape' && drawer) { e.preventDefault(); closeDrawer(); }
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
      <div ref={setLayoutHost} />
      {toggle('properties', 'Properties')}
    </nav>
    <ErrorBoundary><GraphEditor layoutHost={layoutHost} reveal={reveal} onRevealed={() => setReveal([])} /></ErrorBoundary>
    {drawer && <div className="patch-backdrop" aria-hidden="true" onClick={closeDrawer} />}
    <aside id="patch-library" aria-label="Library" tabIndex={-1} onDragStart={e => {
      if (drawer && e.dataTransfer.types.some(type => type.startsWith('application/sqrctl-'))) {
        requestAnimationFrame(() => setDrawer(null));
      }
    }}>
      <Palette insert={insert} searchRef={search} />
    </aside>
    <aside id="patch-properties" aria-label="Properties" tabIndex={-1}>
      <Properties onLocate={id => {
        useEditor.getState().select(id);
        setReveal([id]);
        if (drawer) closeDrawer();
        else workspace.current?.querySelector<HTMLElement>('.graph-canvas')?.focus({ preventScroll: true });
      }} />
    </aside>
  </div>;
}
