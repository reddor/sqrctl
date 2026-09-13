import { create } from 'zustand';
import { SqrctlClient } from '../core/client';
import { LocalEngineTransport } from '../core/localEngine';
import { WsTransport } from '../core/wsTransport';
import { guessWsUrl } from '../core/config';
import type { Transport, ConnectionStatus } from '../core/transport';
import { DocumentModel } from './model';
import {
  type EngineDocument,
  type EngineNode,
  type EngineEdge,
  type NodeTypeDescriptor,
  type StatusResult,
  type Operation,
  EDITOR_METADATA_KEY,
} from './types';

export type TransportKind = 'local' | 'ws';

interface ConnectOptions {
  wsUrl?: string;
  audioContext?: AudioContext;
}

interface EditorState {
  connected: boolean;
  transportKind: TransportKind | null;
  connectionStatus: ConnectionStatus;
  engineStatus: StatusResult | null;
  document: EngineDocument | null;
  types: Map<string, NodeTypeDescriptor>;
  selected: string | null;
  audible: boolean;
  playing: boolean;
  lastError: string | null;

  // lifecycle
  connect(kind: TransportKind, opts?: ConnectOptions): Promise<void>;
  disconnect(): Promise<void>;

  // queries
  refreshStatus(): Promise<void>;

  // edits — each sends a transaction and waits for the engine's canonical state
  createNode(type: string, position: [number, number], parent?: string): Promise<void>;
  deleteNode(id: string): Promise<void>;
  renameNode(id: string, name: string): Promise<void>;
  connectPorts(from: string, output: string, to: string, input: string): Promise<void>;
  disconnectEdge(id: string): Promise<void>;
  setParameter(nodeId: string, portId: string, values: number[]): Promise<void>;
  setNodeData(id: string, data: Record<string, unknown>): Promise<void>;
  persistPosition(id: string, position: [number, number]): Promise<void>;
  // Batch-persist several node positions in one transaction (multi-select drag,
  // group-with-children move).
  persistPositions(items: { id: string; position: [number, number] }[]): Promise<void>;
  // Copy the given node ids (and the wires between them) to an in-memory
  // clipboard; paste re-creates them with fresh ids, offset positions, and the
  // intra-clipboard connections re-wired.
  copySelection(nodeIds: string[]): void;
  pasteSelection(): Promise<void>;
  select(id: string | null): void;

  // transport + document
  play(): Promise<void>;
  stop(): Promise<void>;
  panic(): Promise<void>;
  seek(beat: number): Promise<void>;
  setTempo(bpm: number): Promise<void>;
  setAudible(value: boolean): Promise<void>;
  loadDocument(json: string): Promise<void>;
  saveDocument(): string;
}

export const useEditor = create<EditorState>((set, get) => {
  let transport: Transport | null = null;
  let client: SqrctlClient | null = null;
  const model = new DocumentModel();
  let statusTimer: ReturnType<typeof setInterval> | null = null;
  // In-memory clipboard for copy/paste of node sub-graphs.
  let clipboard: { nodes: EngineNode[]; connections: EngineEdge[] } | null = null;

  const sendTransaction = async (operations: Operation[]) => {
    if (operations.length === 0 || !client) return;
    const result = (await client.transaction(operations)) as {
      revision: string;
      operations: unknown;
    };
    // The canonical state arrives via the subscription; the result just confirms.
    void result;
  };

  const applyEvent = (event: { event: string; [k: string]: unknown }) => {
    if (event.event === 'state.snapshot') {
      const doc = event.document as EngineDocument;
      if (typeof console !== 'undefined' && (window as unknown as { __DBG?: boolean }).__DBG) {
        console.log('[SNAPSHOT] rev=', (doc as { revision?: string }).revision, 'nodes=', doc.nodes.length, 'conns=', doc.connections.length);
      }
      model.set(doc);
      set({ document: structuredCloneSafe(model.document), lastError: null });
    } else if (event.event === 'state.changed') {
      const patch = event.patch as Operation[] | undefined;
      if (typeof console !== 'undefined' && (window as unknown as { __DBG?: boolean }).__DBG) {
        const idsBefore = new Set(model.document?.nodes.map((n) => n.id));
        const connBefore = new Set(model.document?.connections.map((c) => c.id));
        const addNodes = (patch ?? []).filter((o) => o.op === 'add' && o.path === '/nodes/-').length;
        const addConns = (patch ?? []).filter((o) => o.op === 'add' && o.path === '/connections/-').length;
        const alreadyNode = (patch ?? []).some((o) => o.op === 'add' && o.path === '/nodes/-' && (o as { value?: { id?: string } }).value?.id && idsBefore.has((o as { value: { id: string } }).value.id!));
        const alreadyConn = (patch ?? []).some((o) => o.op === 'add' && o.path === '/connections/-' && (o as { value?: { id?: string } }).value?.id && connBefore.has((o as { value: { id: string } }).value.id!));
        console.log('[CHANGED] rev=', (event as { revision?: string }).revision, 'modelRev=', model.revision, 'addNodes=', addNodes, 'addConns=', addConns, 'alreadyNode=', alreadyNode, 'alreadyConn=', alreadyConn, 'patch=', JSON.stringify(patch).slice(0, 300));
      }
      model.applyPatch(patch as never);
      set({ document: structuredCloneSafe(model.document) });
    } else if (event.event === 'resync_required') {
      // Resubscribe to get a fresh snapshot.
      void get().connect(get().transportKind ?? 'local');
    }
  };

  const structuredCloneSafe = (doc: EngineDocument | null): EngineDocument | null =>
    doc ? (JSON.parse(JSON.stringify(doc)) as EngineDocument) : null;

  return {
    connected: false,
    transportKind: null,
    connectionStatus: 'idle',
    engineStatus: null,
    document: null,
    types: new Map(),
    selected: null,
    audible: false,
    playing: false,
    lastError: null,

    async connect(kind, opts = {}) {
      // Tear down any existing connection first.
      if (transport) await transport.close();
      if (statusTimer) clearInterval(statusTimer);

      transport = kind === 'local' ? new LocalEngineTransport(opts.audioContext) : new WsTransport(opts.wsUrl ?? guessWsUrl());
      transport.onStatus((s) => set({ connectionStatus: s }));
      transport.onEvent(applyEvent);
      client = new SqrctlClient(transport, 'client');

      try {
        await client.connect();
        // Registry of node types (stable; used for port handles and validation).
        const types = (await client.types()) as NodeTypeDescriptor[];
        set({
          connected: true,
          transportKind: kind,
          connectionStatus: 'connected',
          types: new Map(types.map((t) => [t.type, t])),
          lastError: null,
        });
        // Subscribe to the whole document; the engine sends a snapshot first.
        await client.subscribe({ kind: 'document', id: 'root' }, { recursive: true });
        // Best-effort initial snapshot in case the subscription is slow.
        try {
          const doc = await client.snapshot();
          model.set(doc as EngineDocument);
          set({ document: structuredCloneSafe(model.document) });
        } catch {
          /* subscription snapshot will populate the document */
        }
        // Poll engine status for live meters.
        statusTimer = setInterval(() => void get().refreshStatus(), 1000);
        await get().refreshStatus();
      } catch (error) {
        set({
          connected: false,
          connectionStatus: 'error',
          lastError: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    },

    async disconnect() {
      if (statusTimer) clearInterval(statusTimer);
      if (transport) await transport.close();
      transport = null;
      client = null;
      set({ connected: false, connectionStatus: 'closed', engineStatus: null });
    },

    async refreshStatus() {
      if (!client) return;
      try {
        const status = await client.status_();
        set({ engineStatus: status as StatusResult });
      } catch {
        /* engine may be busy; ignore */
      }
    },

    async createNode(type, position, parent = 'root') {
      const operations: Operation[] = [
        {
          op: 'node.create',
          type,
          parent,
          metadata: { [EDITOR_METADATA_KEY]: { position } },
        },
      ];
      await sendTransaction(operations);
      set({ selected: null });
    },

    async deleteNode(id) {
      await sendTransaction([{ op: 'node.delete', id }]);
      if (get().selected === id) set({ selected: null });
    },

    async renameNode(id, name) {
      await sendTransaction([{ op: 'node.rename', id, name }]);
    },

    async connectPorts(from, output, to, input) {
      await sendTransaction([{ op: 'connect', from, output, to, input }]);
    },

    async disconnectEdge(id) {
      await sendTransaction([{ op: 'disconnect', id }]);
    },

    async setParameter(nodeId, portId, values) {
      await sendTransaction([{ op: 'parameter.set', nodeId, portId, values }]);
    },

    async setNodeData(id, data) {
      await sendTransaction([{ op: 'node.data', id, data }]);
    },

    async persistPosition(id, position) {
      // Metadata-only edits do not rebuild the audio plan, so they are cheap.
      await sendTransaction([{ op: 'node.metadata.set', id, key: EDITOR_METADATA_KEY, value: { position } }]);
    },

    async persistPositions(items) {
      // One transaction for many moved nodes; metadata-only, so no audio rebuild.
      if (items.length === 0) return;
      await sendTransaction(
        items.map((it) => ({
          op: 'node.metadata.set' as const,
          id: it.id,
          key: EDITOR_METADATA_KEY,
          value: { position: it.position },
        })),
      );
    },

    copySelection(nodeIds) {
      const doc = get().document;
      if (!doc) return;
      const set = new Set(nodeIds);
      // Copy the selected nodes and only the wires that stay entirely inside the
      // selection, so the pasted sub-graph is self-consistent and same-parent.
      const nodes = doc.nodes.filter((n) => set.has(n.id) && n.id !== 'root');
      const connections = doc.connections.filter((c) => set.has(c.from) && set.has(c.to));
      if (nodes.length === 0) return;
      clipboard = {
        nodes: JSON.parse(JSON.stringify(nodes)),
        connections: JSON.parse(JSON.stringify(connections)),
      };
    },

    async pasteSelection() {
      if (!clipboard || clipboard.nodes.length === 0) return;
      // Map each clipboard node to a fresh id (random, so it never collides with
      // the engine's generated ids), then re-wire the intra-clipboard wires.
      const idMap = new Map<string, string>();
      for (const n of clipboard.nodes) {
        idMap.set(n.id, `pc-${Math.random().toString(36).slice(2, 8)}`);
      }
      const operations: Operation[] = [];
      for (const n of clipboard.nodes) {
        const newId = idMap.get(n.id)!;
        const meta = (n.metadata?.[EDITOR_METADATA_KEY] ?? {}) as { position?: [number, number] };
        const [px, py] = meta.position ?? [0, 0];
        // Re-create flattened at root with a small cascade so repeated pastes
        // don't stack exactly on the originals.
        operations.push({
          op: 'node.create',
          id: newId,
          type: n.type,
          parent: 'root',
          parameters: n.parameters,
          data: n.data,
          name: n.name,
          metadata: { [EDITOR_METADATA_KEY]: { position: [px + 24, py + 24] } },
        });
      }
      for (const c of clipboard.connections) {
        const from = idMap.get(c.from);
        const to = idMap.get(c.to);
        if (from && to) {
          operations.push({ op: 'connect', from, output: c.output, to, input: c.input });
        }
      }
      await sendTransaction(operations);
      set({ selected: null });
    },

    select(id) {
      set({ selected: id });
    },

    async play() {
      if (client) await client.transport_('play');
      set({ playing: true });
      await get().refreshStatus();
    },
    async stop() {
      if (client) await client.transport_('stop');
      set({ playing: false });
      await get().refreshStatus();
    },
    async panic() {
      if (client) await client.transport_('panic');
    },
    async seek(beat) {
      if (client) await client.transport_('seek', { beat });
    },
    async setTempo(bpm) {
      await sendTransaction([{ op: 'transport.tempo', value: bpm }]);
    },
    async setAudible(value) {
      try {
        await transport?.audio?.setAudible(value);
        set({ audible: value });
      } catch {
        /* remote transport has no audio */
      }
    },

    async loadDocument(json) {
      if (!client) throw new Error('Not connected');
      const doc = JSON.parse(json);
      // A construction batch (has operations) is applied as a transaction;
      // a saved snapshot (has format) is loaded via document.load.
      if (doc.operations) {
        await client.transaction(doc.operations, doc.expectedRevision);
      } else if (doc.format) {
        await client.loadDocument(doc);
      } else {
        throw new Error('Unrecognized document format');
      }
    },

    saveDocument() {
      return JSON.stringify(get().document ?? { format: 1 }, null, 2);
    },
  };
});

// TEMP debug hook for manual verification; removed after testing.
if (typeof window !== 'undefined') {
  (window as unknown as { __editor?: typeof useEditor }).__editor = useEditor;
}
