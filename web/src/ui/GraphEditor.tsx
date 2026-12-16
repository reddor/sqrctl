import { useEffect, useMemo, useCallback, useRef, useState } from 'react';
import {
  ReactFlow, Background, Controls, ControlButton, MiniMap, ReactFlowProvider, ViewportPortal,
  useNodesState, useEdgesState, useReactFlow, useNodesInitialized, useStore, applyNodeChanges, SelectionMode,
  type Node, type Edge, type Connection, type NodeChange, type Viewport,
} from '@xyflow/react';
import { useEditor } from '../editor/store';
import { toGraph, isGroupType } from '../editor/graph';
import type { Rect } from '../editor/layout';
import { groupingError } from '../editor/actions';
import { connectionError } from '../editor/connections';
import SqrctlNode from './SqrctlNode';
import GroupNode from './GroupNode';
import { dragItem, useGraphWires, WireHighlight } from './useGraphWires';
import { ConnectionEdge } from './ConnectionEdge';
import { useGraphConnections } from '../editor/monitor';

const nodeTypes = { sqrctlNode: SqrctlNode, groupNode: GroupNode };
const edgeTypes = { connection: ConnectionEdge };
const isEditing = (target: EventTarget | null) => target instanceof HTMLElement && !!target.closest('input, textarea, select, [contenteditable="true"]');
const focusedWire = (target: EventTarget | null) => target instanceof Element ? target.closest('.react-flow__edge')?.getAttribute('data-id') ?? undefined : undefined;

type Menu = { x: number; y: number; position: [number, number]; edgeId?: string; groupId?: string; choices?: string[]; insert?: (id: string) => void };
type RevealProps = { reveal: string[]; onRevealed: () => void };
const frame = { padding: 0.2, maxZoom: 1.25 };

function InsertionPreview({ rect, title }: { rect: Rect; title: string }) {
  const zoom = useStore(s => s.transform[2]);
  return <ViewportPortal>
    <div className="wire-preview" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height,
      borderWidth: Math.max(2, 1.5 / zoom), fontSize: Math.min(rect.height / 2, Math.max(17, 11 / zoom)) }}>
      <strong>+ {title}</strong>
    </div>
  </ViewportPortal>;
}

function GraphCanvas({ groupId, initialViewport, onViewportChange, reveal, onRevealed }: RevealProps & { groupId: string; initialViewport?: Viewport; onViewportChange: (viewport: Viewport) => void }) {
  const document = useEditor((s) => s.document);
  const types = useEditor((s) => s.types);
  const selectedIds = useEditor((s) => s.selectedIds);
  const hasClipboard = useEditor((s) => s.hasClipboard);
  const connected = useEditor((s) => s.connected);
  const { screenToFlowPosition, getViewport, fitView, getNodesBounds, getNodes, getNode } = useReactFlow();
  const nodesInitialized = useNodesInitialized();
  const width = useStore(s => s.width), height = useStore(s => s.height);
  const previousWidth = useRef<number>();
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const [nodes, setNodes] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [presetDrop, setPresetDrop] = useState<{ id: string; valid: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const wires = useGraphWires(nodes, edges, groupId, dragging);
  const { drop: connectionDrop, preview } = wires;
  const displayedNodes = useMemo(() => presetDrop ? nodes.map(n => n.id === presetDrop.id
    ? { ...n, className: `preset-drop-${presetDrop.valid ? 'valid' : 'invalid'}` } : n) : nodes, [nodes, presetDrop]);
  useEffect(() => {
    const clear = () => setPresetDrop(null);
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => { window.removeEventListener('dragend', clear); window.removeEventListener('drop', clear); };
  }, []);
  // Wait for React Flow to measure new cards. Keep the surrounding graph in
  // view when it fits at a readable scale, otherwise frame just the addition.
  useEffect(() => {
    if (!nodesInitialized || !width || !height) return;
    const resize = previousWidth.current !== undefined && previousWidth.current !== width;
    const first = previousWidth.current === undefined && !initialViewport;
    previousWidth.current = width;
    if (!first && !resize && !reveal.length) return;
    if (reveal.some(id => !getNode(id)?.measured?.height)) return;
    const fits = (ids: string[]) => {
      const bounds = getNodesBounds(ids);
      return bounds.width * 0.75 <= width && bounds.height * 0.75 <= height;
    };
    // A starter adds several related cards. On a phone prioritise the selected
    // instrument when the full set would shrink its controls too far.
    const targets = reveal.length && fits(reveal) ? reveal : selectedIds;
    const overview = !targets.length || fits(getNodes().map(node => node.id));
    void fitView({ ...frame, nodes: overview ? undefined : targets.map(id => ({ id })) });
    if (reveal.length) onRevealed();
  }, [nodesInitialized, width, height, reveal, selectedIds, onRevealed, initialViewport, getNode, getNodesBounds, getNodes, fitView]);
  const wrapper = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => { wrapper.current?.focus({ preventScroll: true }); }, []);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const edgesRef = useRef(edges);
  const reconnecting = useRef<string>();
  edgesRef.current = edges;
  const dragRef = useRef<{ anchor: { x: number; y: number }; starts: Map<string, { x: number; y: number }> } | null>(null);
  const graph = useMemo(() => document ? toGraph(document, types, groupId) : { nodes: [] as Node[], edges: [] as Edge[] }, [document, types, groupId]);
  const selectedEdges = edges.filter((e) => e.selected);
  const selectedConnection = selectedEdges.length === 1 && !selectedIds.length ? selectedEdges[0].id : null;
  useGraphConnections(graph.edges.map((e) => e.id));
  useEffect(() => { useEditor.setState({ selectedConnection }); return () => useEditor.setState({ selectedConnection: null }); }, [selectedConnection]);
  const parentId = document?.nodes.find(node => node.id === groupId)?.parent;
  const navigate = (id: string) => {
    onViewportChange(getViewport());
    useEditor.getState().navigateToGroup(id);
  };

  // Engine events update data and geometry while selection stays editor-owned.
  useEffect(() => {
    const previous = new Map(nodesRef.current.map(n => [n.id, n]));
    const selected = new Set(selectedIds);
    const selectedWires = new Set(edgesRef.current.filter(e => e.selected).map(e => e.id));
    setNodes(graph.nodes.map(n => {
      const old = previous.get(n.id);
      return { ...old, ...n, selected: selected.has(n.id),
        position: old && dragRef.current?.starts.has(n.id) ? old.position : n.position };
    }));
    setEdges(graph.edges.map(e => ({ ...e, selected: selectedWires.has(e.id) })));
  }, [graph, selectedIds, setNodes, setEdges]);

  const onNodesChange = useCallback((changes: NodeChange<Node>[]) => {
    const next = applyNodeChanges(changes, nodesRef.current);
    nodesRef.current = next;
    setNodes(next);
    if (changes.some((c) => c.type === 'select')) useEditor.getState().selectMany(next.filter((n) => n.selected).map((n) => n.id));
  }, [setNodes]);

  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setPresetDrop(null);
    wires.setDrop(undefined);
    if (!connected) return;
    try {
      const item = dragItem(event.dataTransfer);
      if (!item) return;
      const p = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const choices = wires.targets(event);
      if (choices.length > 1) {
        const bounds = wrapper.current!.getBoundingClientRect();
        setMenu({ x: Math.max(0, Math.min(event.clientX - bounds.left, bounds.width - 230)),
          y: Math.max(0, Math.min(event.clientY - bounds.top, bounds.height - 180)),
          position: [p.x, p.y], choices, insert: id => wires.insert(item, id) });
      } else if (choices.length) wires.insert(item, choices[0]);
      else if ('preset' in item) {
        const id = (event.target as Element).closest('.react-flow__node')?.getAttribute('data-id');
        if (id) void useEditor.getState().replacePreset(item.preset, id);
        else void useEditor.getState().insertPreset(item.preset, [p.x, p.y], groupId);
      } else void useEditor.getState().createNode(item.type, [p.x, p.y], groupId);
    } catch (error) { useEditor.getState().reportError(error); }
  };
  const onConnect = (conn: Connection) => {
    if (conn.sourceHandle && conn.targetHandle) void useEditor.getState().connectPorts(conn.source, conn.sourceHandle, conn.target, conn.targetHandle);
  };

  const beginDrag = (_: unknown, node: Node) => {
    setMenu(null);
    setDragging(true);
    wires.setHover(undefined);
    const selected = useEditor.getState().selectedIds;
    const ids = selected.includes(node.id) ? selected : [node.id];
    const moving = new Set(ids);
    dragRef.current = { anchor: { ...node.position }, starts: new Map(nodesRef.current.filter((n) => moving.has(n.id)).map((n) => [n.id, { ...n.position }])) };
  };
  const moveDrag = (_: unknown, node: Node) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = node.position.x - drag.anchor.x, dy = node.position.y - drag.anchor.y;
    setNodes((current) => current.map((n) => {
      const start = drag.starts.get(n.id);
      return start ? { ...n, position: { x: start.x + dx, y: start.y + dy } } : n;
    }));
  };
  const endDrag = (_: unknown, node: Node) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = node.position.x - drag.anchor.x, dy = node.position.y - drag.anchor.y;
    moveDrag(_, node);
    dragRef.current = null;
    setDragging(false);
    if (dx || dy) void useEditor.getState().persistPositions([...drag.starts].map(([id, start]) => ({ id, position: [start.x + dx, start.y + dy] })));
  };

  const openMenu = (event: React.MouseEvent | MouseEvent, node?: Node, edge?: Edge) => {
    event.preventDefault();
    event.stopPropagation();
    if (node && !useEditor.getState().selectedIds.includes(node.id)) useEditor.getState().select(node.id);
    const bounds = wrapper.current!.getBoundingClientRect();
    const p = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    setMenu({ x: Math.max(0, Math.min(event.clientX - bounds.left, bounds.width - 230)), y: Math.max(0, Math.min(event.clientY - bounds.top, bounds.height - 390)),
      position: [p.x, p.y], edgeId: edge?.id,
      groupId: node?.type === 'groupNode' ? node.id : undefined,
    });
  };
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const close = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as globalThis.Node)) setMenu(null); };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);

  const remove = () => void useEditor.getState().deleteSelection(useEditor.getState().selectedIds, edgesRef.current.filter((e) => e.selected).map((e) => e.id));
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (isEditing(e.target)) return;
    if (['Enter', ' '].includes(e.key) && (e.target as HTMLElement).closest('button')) return;
    const state = useEditor.getState();
    const key = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (menu && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const buttons = [...menuRef.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const current = buttons.indexOf(globalThis.document.activeElement as HTMLButtonElement);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (current + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
      return;
    }
    if (mod && key === 'z') void (e.shiftKey ? state.redo() : state.undo());
    else if (mod && key === 'y') void state.redo();
    else if (mod && key === 'a') state.selectMany(nodesRef.current.map((n) => n.id));
    else if (mod && key === 'c') state.copySelection(state.selectedIds);
    else if (mod && key === 'v') void state.pasteSelection();
    else if (mod && key === 'x') { state.copySelection(state.selectedIds); remove(); }
    else if (mod && key === 'd') { state.copySelection(state.selectedIds); if (state.selectedIds.length) void state.pasteSelection(); }
    else if (mod && key === 'g') void state.groupSelection(state.selectedIds);
    else if (e.altKey && e.key === 'ArrowUp') { if (parentId) navigate(parentId); }
    else if (e.key === 'Enter' && !menu && state.selectedIds.length === 1) {
      const node = document?.nodes.find((n) => n.id === state.selectedIds[0]);
      if (node && isGroupType(node.type)) navigate(node.id);
      else if (node && ['sequencer', 'automation'].includes(node.type)) state.openPattern(node.id);
      else return;
    }
    else if (e.key === 'Delete' || e.key === 'Backspace') remove();
    else if (e.key === 'Escape') { if (!menu) state.select(null); setMenu(null); wrapper.current?.focus(); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const nudge = (e: React.KeyboardEvent) => {
    if (menu || isEditing(e.target) || (e.target as Element).closest('button') || !connected || !selectedIds.length) return;
    if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 20 : 5;
    void useEditor.getState().nudgeSelection(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
      e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0, e.repeat);
  };
  const arrange = async (ids?: string[]) => {
    await useEditor.getState().arrange(groupId, ids);
    requestAnimationFrame(() => void fitView({ ...frame, nodes: ids?.map(id => ({ id })) }));
  };
  const run = (action: () => void) => { setMenu(null); action(); wrapper.current?.focus(); };
  const groupError = document ? groupingError(document, selectedIds) : 'Not connected';

  const hint = connectionDrop
    ? <>{wires.ambiguous ? 'Drop to choose a connection' : preview?.error ?? 'Drop to insert into connection'} · {wires.labels.get(connectionDrop)}</>
    : presetDrop ? presetDrop.valid ? 'Drop to replace · Matching port IDs and types keep their wires' : 'Replace instrument ↔ instrument or group ↔ group only'
    : wires.active ? wires.labels.get(wires.active.id) : 'Drop on a connection center to insert · Double-click a group to open · Space-drag to pan';

  return (
    <div className={`graph-canvas${wires.paletteDrag ? ' palette-drag' : ''}`} ref={wrapper}
      onMouseMoveCapture={e => {
        if (wires.paletteDrag || dragging) return;
        const id = focusedWire(e.target);
        wires.setHover(id && (wires.targets(e, true)[0] ?? id));
      }}
      onMouseLeave={() => wires.setHover(undefined)}
      onFocusCapture={e => { wires.setHover(undefined); wires.setFocus(focusedWire(e.target)); }} onBlurCapture={() => wires.setFocus(undefined)}
      onKeyDownCapture={nudge} tabIndex={0} aria-label="Node graph editor" onKeyDown={onKeyDown}
      onMouseDownCapture={(e) => { if (!isEditing(e.target) && !(e.target as HTMLElement).closest('button')) wrapper.current?.focus({ preventScroll: true }); }}
      onDrop={onDrop} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) { setPresetDrop(null); wires.setDrop(undefined); } }}
      onDragEnter={e => { if (e.dataTransfer.types.some(t => t.startsWith('application/sqrctl-'))) e.preventDefault(); }}
      onDragOver={e => {
        if (!connected) return;
        const preset = e.dataTransfer.types.includes('application/sqrctl-preset');
        if (!preset && !e.dataTransfer.types.includes('application/sqrctl-node')) return;
        e.preventDefault();
        const choices = wires.targets(e);
        const edgeId = choices[0];
        wires.setAmbiguous(choices.length > 1);
        wires.setDrop(edgeId);
        const id = preset && !edgeId ? (e.target as Element).closest('.react-flow__node')?.getAttribute('data-id') : null;
        const target = document?.nodes.find(n => n.id === id);
        const valid = !!target && isGroupType(target.type) && e.dataTransfer.types.includes(`application/sqrctl-preset-${target.type}`);
        setPresetDrop(id ? { id, valid } : null);
        e.dataTransfer.dropEffect = id && !valid ? 'none' : 'copy';
      }}>
      <WireHighlight.Provider value={wires.active}>
        <ReactFlow nodes={displayedNodes} edges={wires.displayed} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
          nodeTypes={nodeTypes} edgeTypes={edgeTypes} onConnect={onConnect}
          isValidConnection={(c) => !!document && !!c.sourceHandle && !!c.targetHandle && !connectionError(document, types, c.source, c.sourceHandle, c.target, c.targetHandle, reconnecting.current)}
          edgesReconnectable elevateEdgesOnSelect={false}
          onReconnectStart={(_, edge) => { reconnecting.current = edge.id; }}
          onReconnectEnd={() => { reconnecting.current = undefined; }}
          onReconnect={(edge, c) => { if (c.sourceHandle && c.targetHandle) void useEditor.getState().reconnectEdge(edge.id, c.source, c.sourceHandle, c.target, c.targetHandle); }}
          onNodeDoubleClick={(e, node) => { if (!isEditing(e.target)) { if (node.type === 'groupNode') { e.preventDefault(); navigate(node.id); } else useEditor.getState().openPattern(node.id); } }}
          onNodeDragStart={beginDrag} onNodeDrag={moveDrag} onNodeDragStop={endDrag}
          onSelectionDragStart={(e, ns) => ns[0] && beginDrag(e, ns[0])}
          onSelectionDrag={(e, ns) => ns[0] && moveDrag(e, ns[0])}
          onSelectionDragStop={(e, ns) => ns[0] && endDrag(e, ns[0])}
          onNodeContextMenu={(e, n) => openMenu(e, n)} onPaneContextMenu={(e) => openMenu(e)}
          onEdgeContextMenu={(e, edge) => openMenu(e, undefined, edge)}
          onSelectionContextMenu={(e) => openMenu(e)}
          onPaneClick={() => { setMenu(null); useEditor.getState().select(null); }}
          onMoveStart={() => setMenu(null)}
          onMoveEnd={(_, viewport) => onViewportChange(viewport)}
          connectionRadius={28}
          selectionOnDrag={!touch} selectionMode={SelectionMode.Partial} multiSelectionKeyCode={['Shift', 'Control', 'Meta']}
          panOnDrag={touch || [1, 2]} panActivationKeyCode="Space" deleteKeyCode={null} minZoom={0.05}
          elevateNodesOnSelect={false}
          colorMode="dark" zoomOnDoubleClick={false}
          defaultViewport={initialViewport} proOptions={{ hideAttribution: true }}
          defaultEdgeOptions={{ type: 'smoothstep', style: { stroke: '#5a6072' } }}>
          {preview?.rect && <InsertionPreview rect={preview.rect} title={preview.title} />}
          <Background color="#333a48" gap={22} size={1} />
          <Controls showInteractive={false} orientation={width < 560 && height > 300 ? 'horizontal' : 'vertical'}>
            {!!selectedIds.length && <ControlButton aria-label="Zoom to selection" title="Zoom to selection"
              onClick={() => void fitView({ ...frame, nodes: selectedIds.map(id => ({ id })) })}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path fill="none" stroke="currentColor" strokeWidth="2" d="M10 0v5m0 10v5M0 10h5m10 0h5"/><circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" strokeWidth="2"/><circle cx="10" cy="10" r="2" /></svg>
            </ControlButton>}
          </Controls>
          {width >= 620 && height >= 420 && nodes.length > 3 &&
            <MiniMap pannable zoomable nodeColor={n => n.selected ? '#98caff' : '#4f779f'} maskColor="rgba(20,22,28,0.7)" style={{ background: '#1b1d24', width: 144, height: 96 }} />}
        </ReactFlow>
      </WireHighlight.Provider>
      <div className={`canvas-hint ${presetDrop || connectionDrop ? 'preset-drop-hint' : wires.active ? 'wire-hint' : ''}`}
        role={presetDrop || connectionDrop ? 'status' : undefined}>{hint}</div>
      {document && !nodes.length && <div className="canvas-empty">{groupId === 'root' ? 'The graph is empty.' : 'This group is empty.'}<span>Add a node from the palette to get started.</span></div>}
      {menu && <div ref={menuRef} role="menu" aria-label="Graph actions" className="graph-menu" style={{ left: menu.x, top: menu.y }}>
        {menu.choices ? <>
          <div className="menu-caption">Choose a wire for insertion</div>
          {menu.choices.map(id => <button key={id} role="menuitem" onMouseMove={() => wires.setHover(id)} onMouseLeave={() => wires.setHover(undefined)}
            onFocus={() => wires.setFocus(id)} onClick={() => run(() => menu.insert?.(id))}>{wires.labels.get(id)} <kbd>{id}</kbd></button>)}
        </> : menu.edgeId ? <button role="menuitem" onClick={() => run(() => void useEditor.getState().disconnectEdge(menu.edgeId!))}>Disconnect wire</button> : <>
          <div className="menu-caption">{selectedIds.length ? `${selectedIds.length} selected` : 'Canvas'}</div>
          {menu.groupId && <button role="menuitem" onClick={() => run(() => navigate(menu.groupId!))}>Open {document?.nodes.find((n) => n.id === menu.groupId)?.type} <kbd>Enter</kbd></button>}
          {menu.groupId && <button role="menuitem" disabled={!connected || !useEditor.getState().presetsSupported} onClick={() => run(() => useEditor.getState().requestPresetSave(menu.groupId!))}>Save as preset…</button>}
          {menu.groupId && document?.nodes.find((n) => n.id === menu.groupId)?.type === 'group' && <button role="menuitem" onClick={() => run(() => void useEditor.getState().ungroup(menu.groupId!))}>Ungroup</button>}
          <button role="menuitem" disabled={!selectedIds.some((id) => id !== 'master' && id !== 'mixer-sum')} onClick={() => run(() => useEditor.getState().copySelection(selectedIds))}>Copy <kbd>Ctrl/Cmd C</kbd></button>
          <button role="menuitem" disabled={!selectedIds.some((id) => id !== 'master' && id !== 'mixer-sum') || !connected} onClick={() => run(() => { useEditor.getState().copySelection(selectedIds); remove(); })}>Cut <kbd>Ctrl/Cmd X</kbd></button>
          <button role="menuitem" disabled={!hasClipboard || !connected} onClick={() => run(() => void useEditor.getState().pasteSelection(menu.position, groupId))}>Paste here <kbd>Ctrl/Cmd V</kbd></button>
          <button role="menuitem" disabled={!selectedIds.some((id) => id !== 'master' && id !== 'mixer-sum') || !connected} onClick={() => run(() => { useEditor.getState().copySelection(selectedIds); void useEditor.getState().pasteSelection(); })}>Duplicate <kbd>Ctrl/Cmd D</kbd></button>
          <button role="menuitem" disabled={!!groupError || !connected} title={groupError ?? 'Create group with boundary inputs and outputs'} onClick={() => run(() => void useEditor.getState().groupSelection(selectedIds))}>Group selection <kbd>Ctrl/Cmd G</kbd></button>
          {groupError && selectedIds.length > 0 && <div className="menu-reason">{groupError}</div>}
          {selectedIds.length > 1 && <button role="menuitem" disabled={!connected} onClick={() => run(() => void arrange(selectedIds))}>Arrange selection</button>}
          <button role="menuitem" disabled={!connected || nodes.length < 2} onClick={() => run(() => void arrange())}>Arrange group</button>
          <button role="menuitem" onClick={() => run(() => useEditor.getState().selectMany(nodes.map((n) => n.id)))}>Select all <kbd>Ctrl/Cmd A</kbd></button>
          <button role="menuitem" className="delete-action" disabled={!selectedIds.some((id) => id !== 'master' && id !== 'mixer-sum') || !connected} onClick={() => run(remove)}>Delete selection <kbd>Del</kbd></button>
        </>}
      </div>}
    </div>
  );
}

export function GraphEditor(props: RevealProps) {
  const currentGroup = useEditor((s) => s.currentGroup);
  const viewports = useRef(new Map<string, Viewport>());
  return <ReactFlowProvider key={currentGroup}><GraphCanvas {...props} groupId={currentGroup} initialViewport={viewports.current.get(currentGroup)}
    onViewportChange={(viewport) => viewports.current.set(currentGroup, viewport)} /></ReactFlowProvider>;
}
