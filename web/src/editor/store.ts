import { create } from 'zustand';
import type { Operation as JsonPatchOperation } from 'fast-json-patch';
import { SqrctlClient } from '../core/client';
import { LocalEngineTransport } from '../core/localEngine';
import { WsTransport } from '../core/wsTransport';
import { guessWsUrl } from '../core/config';
import type { Transport, ConnectionStatus } from '../core/transport';
import { DocumentModel } from './model';
import {
  type EngineDocument,
  type NodeTypeDescriptor,
  type StatusResult,
  type Operation,
  type SliderRange,
  EDITOR_METADATA_KEY,
} from './types';
import { copyGraph, deleteOperations, groupOperations, pasteOperations, freshId, type GraphClipboard } from './actions';
import { positionOp } from './graph';
import { editorMetadata, validRange } from './parameters';
import { groupPath, survivingGroup } from './navigation';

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
  selectedIds: string[];
  currentGroup: string;
  hasClipboard: boolean;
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
  deleteSelection(ids: string[], edgeIds?: string[]): Promise<void>;
  groupSelection(ids: string[]): Promise<void>;
  renameNode(id: string, name: string): Promise<void>;
  connectPorts(from: string, output: string, to: string, input: string): Promise<void>;
  disconnectEdge(id: string): Promise<void>;
  setParameter(nodeId: string, portId: string, values: number[]): Promise<void>;
  setSliderRange(nodeId: string, portId: string, range: SliderRange): Promise<void>;
  setNodeData(id: string, data: Record<string, unknown>): Promise<void>;
  persistPosition(id: string, position: [number, number]): Promise<void>;
  // Batch-persist positions for a multi-selection on the current canvas.
  persistPositions(items: { id: string; position: [number, number] }[]): Promise<void>;
  // Copy the given node ids (and the wires between them) to an in-memory
  // clipboard; paste re-creates them with fresh ids, offset positions, and the
  // intra-clipboard connections re-wired.
  copySelection(nodeIds: string[]): void;
  pasteSelection(position?: [number, number], parent?: string): Promise<void>;
  select(id: string | null): void;
  selectMany(ids: string[]): void;
  navigateToGroup(id: string): void;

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
  let clipboard: GraphClipboard | null = null;
  let pasteCount = 0;
  let transactionQueue = Promise.resolve();
  const parameterVersions = new Map<string, number>();
  let parameterVersion = 0;

  const reportError = (error: unknown) => set({ lastError: error instanceof Error ? error.message : String(error) });
  // Serialize writes. Metadata builders read the latest document when their
  // turn arrives, so moving a node cannot overwrite a just-edited slider range.
  const sendTransaction = (build: Operation[] | (() => Operation[])): Promise<boolean> => {
    const targetClient = client;
    const task = transactionQueue.then(async () => {
      if (!targetClient || targetClient !== client) throw new Error('The engine connection changed. Please retry the edit.');
      const operations = typeof build === 'function' ? build() : build;
      if (!operations.length) return;
      if (operations.length > 512) throw new Error('This edit exceeds the engine limit of 512 operations. Select fewer nodes.');
      await targetClient.transaction(operations);
      set({ lastError: null });
    });
    transactionQueue = task.catch(() => {});
    return task.then(() => true, (error) => { reportError(error); return false; });
  };

  const applyEvent = (event: { event: string; [k: string]: unknown }) => {
    if (event.event === 'state.snapshot') {
      const doc = event.document as EngineDocument;
      model.set(doc);
      publishDocument();
      set({ lastError: null });
    } else if (event.event === 'state.changed') {
      const patch = event.patch as JsonPatchOperation[] | undefined;
      model.applyPatch(patch ?? []);
      publishDocument();
    } else if (event.event === 'resync_required') {
      // Resubscribe to get a fresh snapshot.
      void get().connect(get().transportKind ?? 'local');
    }
  };

  const structuredCloneSafe = (doc: EngineDocument | null): EngineDocument | null =>
    doc ? (JSON.parse(JSON.stringify(doc)) as EngineDocument) : null;

  const publishDocument = () => {
    const document = structuredCloneSafe(model.document);
    const currentGroup = survivingGroup(document, get().document, get().currentGroup);
    const selectedIds = get().selectedIds.filter((id) => document?.nodes.some((n) => n.id === id && n.parent === currentGroup));
    set({ document, currentGroup, ...(selectedIds.length !== get().selectedIds.length ? { selectedIds, selected: selectedIds.at(-1) ?? null } : {}) });
  };

  return {
    connected: false,
    transportKind: null,
    connectionStatus: 'idle',
    engineStatus: null,
    document: null,
    types: new Map(),
    selected: null,
    selectedIds: [],
    currentGroup: 'root',
    hasClipboard: false,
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
          publishDocument();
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

    async createNode(type, position, parent = get().currentGroup) {
      const id = freshId();
      if (await sendTransaction(() => {
        let data: Record<string, unknown> | undefined;
        if (type === 'group.input' || type === 'group.output') {
          if (parent === 'root') throw new Error('Open a group or instrument before adding a group port.');
          const prefix = type === 'group.input' ? 'input' : 'output';
          const used = new Set(get().document?.nodes.filter((n) => n.parent === parent && n.type === type).map((n) => n.data.port));
          let number = 1;
          while (used.has(`${prefix}-${number}`)) number++;
          data = { port: `${prefix}-${number}`, kind: 'signal' };
        }
        return [{ op: 'node.create', id, type, parent,
          ...(data ? { data } : {}),
          metadata: { [EDITOR_METADATA_KEY]: { position } },
        }];
      })) get().select(id);
    },

    async deleteNode(id) {
      await get().deleteSelection([id]);
    },

    async deleteSelection(ids, edgeIds = []) {
      if (await sendTransaction(() => get().document ? deleteOperations(get().document!, ids, edgeIds) : [])) {
        get().selectMany(get().selectedIds.filter((id) => get().document?.nodes.some((n) => n.id === id)));
      }
    },

    async groupSelection(ids) {
      const id = freshId();
      if (await sendTransaction(() => groupOperations(get().document!, ids, get().types, id).operations)) get().select(id);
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
      if (!values.length || values.some((v) => !Number.isFinite(v) || Math.abs(v) > 1e9)) {
        reportError('Parameter values must be finite and between -1e9 and 1e9.');
        return;
      }
      const key = JSON.stringify([nodeId, portId]);
      const version = ++parameterVersion;
      parameterVersions.set(key, version);
      await sendTransaction(() => parameterVersions.get(key) === version ? [{ op: 'parameter.set', nodeId, portId, values }] : []);
      if (parameterVersions.get(key) === version) parameterVersions.delete(key);
    },

    async setSliderRange(nodeId, portId, range) {
      await sendTransaction(() => {
        if (!validRange(range)) throw new Error('Slider minimum must be below maximum; step must be positive and no larger than the range.');
        const node = get().document!.nodes.find((n) => n.id === nodeId)!;
        const meta = editorMetadata(node);
        return [{ op: 'node.metadata.set', id: nodeId, key: EDITOR_METADATA_KEY, value: { ...meta, sliders: { ...meta.sliders, [portId]: range } } }];
      });
    },

    async setNodeData(id, data) {
      await sendTransaction([{ op: 'node.data', id, data }]);
    },

    async persistPosition(id, position) {
      await get().persistPositions([{ id, position }]);
    },

    async persistPositions(items) {
      // One transaction for many moved nodes; metadata-only, so no audio rebuild.
      if (items.length === 0) return;
      await sendTransaction(() => items.flatMap((it) => {
        const node = get().document?.nodes.find((n) => n.id === it.id);
        return node ? [positionOp(node, it.position)] : [];
      }));
    },

    copySelection(nodeIds) {
      const doc = get().document;
      if (!doc) return;
      const copied = copyGraph(doc, nodeIds, get().types);
      if (copied) {
        clipboard = copied;
        pasteCount = 0;
        set({ hasClipboard: true });
      }
    },

    async pasteSelection(position, parent) {
      if (!clipboard) return;
      const copied = clipboard;
      const count = ++pasteCount;
      const destination = parent ?? get().currentGroup;
      let ids: string[] = [];
      if (await sendTransaction(() => {
        const positions = copied.nodes.filter((n) => copied.roots.includes(n.id)).map((n) => editorMetadata(n).position!);
        const offset: [number, number] = position
          ? [position[0] - Math.min(...positions.map((p) => p[0])), position[1] - Math.min(...positions.map((p) => p[1]))]
          : [count * 40, count * 40];
        const result = pasteOperations(get().document!, copied, offset, destination);
        ids = result.ids;
        return result.operations;
      })) get().selectMany(ids);
    },

    select(id) {
      get().selectMany(id ? [id] : []);
    },

    selectMany(ids) {
      const unique = [...new Set(ids)].filter((id) => id !== 'root' && get().document?.nodes.some((n) => n.id === id && n.parent === get().currentGroup));
      if (unique.length === get().selectedIds.length && unique.every((id, i) => get().selectedIds[i] === id)) return;
      set({ selectedIds: unique, selected: unique.at(-1) ?? null });
    },

    navigateToGroup(id) {
      if (id === get().currentGroup || !groupPath(get().document, id).length) return;
      set({ currentGroup: id, selectedIds: [], selected: null });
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
