import { useEffect, useMemo, useCallback, useRef } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  ReactFlowProvider,
  useNodesState,
  useEdgesState,
  useReactFlow,
  type Node,
  type Edge,
  type Connection,
} from '@xyflow/react';
import { useEditor } from '../editor/store';
import { toGraph, descendantIds } from '../editor/graph';
import SqrctlNode from './SqrctlNode';
import GroupNode from './GroupNode';

const nodeTypes = { sqrctlNode: SqrctlNode, groupNode: GroupNode };

// The graph canvas. The engine document is the source of truth; we derive
// React Flow nodes/edges from it and sync on every change. Local interactions
// (drag, connect) are written back to the engine as transactions, which flow
// back through the subscription as the next canonical state.
function GraphCanvas() {
  const document = useEditor((s) => s.document);
  const types = useEditor((s) => s.types);
  const connect = useEditor((s) => s.connectPorts);
  const persistPositions = useEditor((s) => s.persistPositions);
  const copySelection = useEditor((s) => s.copySelection);
  const pasteSelection = useEditor((s) => s.pasteSelection);
  const deleteNode = useEditor((s) => s.deleteNode);
  const select = useEditor((s) => s.select);
  const { screenToFlowPosition } = useReactFlow();

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  // Live refs so drag/selection handlers read current state without re-binding.
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const selectedRef = useRef<Set<string>>(new Set());
  // Drag bookkeeping: the dragged node's start position plus the start
  // positions of every node that should move with it (the rest of the
  // selection and, for a group, its descendants).
  const dragRef = useRef<{
    start: { x: number; y: number };
    others: Map<string, { x: number; y: number }>;
    moveSet: Set<string>;
  } | null>(null);

  // Derive the base graph from the document (positions from metadata or layout).
  const graph = useMemo(
    () => (document ? toGraph(document, types) : { nodes: [] as Node[], edges: [] as Edge[] }),
    [document, types],
  );

  // Re-sync whenever the document-derived graph changes.
  useEffect(() => {
    setNodes(graph.nodes);
    setEdges(graph.edges);
  }, [graph, setNodes, setEdges]);

  // Keep the properties panel in sync with the React Flow selection: show the
  // most recently selected node.
  const onSelectionChange = useCallback(
    (params: { nodes: Node[] }) => {
      selectedRef.current = new Set(params.nodes.map((n) => n.id));
      const last = params.nodes[params.nodes.length - 1];
      void select(last ? last.id : null);
    },
    [select],
  );

  // Drag a node type from the palette onto the canvas to add it at the drop point.
  const onDrop = useCallback(
    (event: React.DragEvent) => {
      const type = event.dataTransfer.getData('application/sqrctl-node');
      if (!type) return;
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      void useEditor.getState().createNode(type, [position.x, position.y]);
    },
    [screenToFlowPosition],
  );
  const onDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  };

  const onConnect = (conn: Connection) => {
    if (!conn.sourceHandle || !conn.targetHandle) return;
    void connect(conn.source, conn.sourceHandle, conn.target, conn.targetHandle);
  };

  // --- Multi-select + group move -------------------------------------------
  // Start a drag: snapshot the dragged node and everything that should travel
  // with it (the rest of the selection, and a group's descendants).
  const onNodeDragStart = useCallback((_: unknown, node: Node) => {
    const moveSet = new Set(selectedRef.current);
    moveSet.add(node.id);
    if (node.type === 'groupNode') {
      // A group moves as a unit with all of its nested contents.
      if (document) {
        for (const id of descendantIds(document, node.id)) moveSet.add(id);
      }
    }
    const others = new Map<string, { x: number; y: number }>();
    for (const n of nodesRef.current) {
      if (moveSet.has(n.id) && n.id !== node.id) {
        others.set(n.id, { x: n.position.x, y: n.position.y });
      }
    }
    dragRef.current = {
      start: { x: node.position.x, y: node.position.y },
      others,
      moveSet,
    };
  }, [document]);

  // While dragging, slide the companion nodes by the same delta (React Flow
  // moves only the grabbed node on its own).
  const onNodeDrag = useCallback((_: unknown, node: Node) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = node.position.x - drag.start.x;
    const dy = node.position.y - drag.start.y;
    if (dx === 0 && dy === 0) return;
    setNodes((nds) =>
      nds.map((n) => {
        const start = drag.others.get(n.id);
        return start ? { ...n, position: { x: start.x + dx, y: start.y + dy } } : n;
      }),
    );
  }, [setNodes]);

  // End the drag: persist every moved node (companions + the grabbed one) back
  // to the engine metadata in a single transaction.
  const onNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (!drag) return;
      const ops: { id: string; position: [number, number] }[] = [];
      for (const n of nodesRef.current) {
        if (drag.moveSet.has(n.id)) ops.push({ id: n.id, position: [n.position.x, n.position.y] });
      }
      // The grabbed node may not be in the move set (e.g. dragged a lone node
      // that wasn't selected); always persist it too.
      if (!drag.moveSet.has(node.id)) ops.push({ id: node.id, position: [node.position.x, node.position.y] });
      if (ops.length) void persistPositions(ops);
    },
    [persistPositions],
  );

  // Keyboard shortcuts: copy / paste / delete the current selection. Guarded so
  // typing in an input (sliders, property fields) is unaffected.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        void copySelection([...selectedRef.current]);
      } else if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        void pasteSelection();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        for (const id of selectedRef.current) void deleteNode(id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [copySelection, pasteSelection, deleteNode]);

  return (
    <div style={{ width: '100%', height: '100%' }} onDrop={onDrop} onDragOver={onDragOver}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodeTypes={nodeTypes}
        onConnect={onConnect}
        onSelectionChange={onSelectionChange}
        onNodeDragStart={onNodeDragStart}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        proOptions={{ hideAttribution: true }}
        defaultEdgeOptions={{ type: 'smoothstep', style: { stroke: '#5a6072' } }}
      >
        <Background color="#333a48" gap={22} size={1} />
        <Controls showInteractive={false} />
        <MiniMap
          nodeColor={(n) => (n.data?.isGroup ? '#2c303c' : '#4f9cf9')}
          maskColor="rgba(20,22,28,0.7)"
          style={{ background: '#1b1d24' }}
        />
      </ReactFlow>
    </div>
  );
}

export function GraphEditor() {
  return (
    <ReactFlowProvider>
      <GraphCanvas />
    </ReactFlowProvider>
  );
}
