import { create } from 'zustand';
import type { Vst3Catalog, Vst3Description, Vst3Editor } from './vst3';
import { openVst3Editor } from '../core/vst3Editor';
import type { OscOutputStatus } from './osc';
import type { Operation as JsonPatchOperation } from 'fast-json-patch';
import { SqrctlClient } from '../core/client';
import { MidiDevices, type MidiDevice } from '../core/midi';
import { controllerProfiles, detectController, isKnob, learnController, matchesController, parseControllerBindings, replaceControllerBinding, controllerBindingLabel, type ControllerBinding, type ControllerTarget, type MidiSource } from '../core/controllers';
import { controllerParameters, controllerParameterValues } from './controllerParameters';
import { LocalEngineTransport } from '../core/localEngine';
import { ServerEngineTransport } from '../core/serverEngine';
import { guessWsUrl, type InitialDocument } from '../core/config';
import type { Transport, ConnectionStatus, SoundPreview } from '../core/transport';
import { DocumentModel } from './model';
import { assignSample, SampleSession, type SampleTarget, type SampleFile } from './samples';
import type { ServerSamples } from './sampleCatalog';
import { waveImport, waveTempo, type WaveTarget, type WaveSelection } from './waves';
import {
  type EngineDocument,
  type EngineNode,
  type NodeTypeDescriptor,
  type StatusResult,
  type Operation,
  type SliderRange,
  EDITOR_METADATA_KEY,
} from './types';
import { copyGraph, deleteOperations, groupOperations, pasteOperations, freshId, type GraphClipboard } from './actions';
import { initialPositionOps, positionOp } from './graph';
import { positionLocked, resolvePositions, snap, type Rect } from './layout';
import { autoLayout, type Spacing } from './autoLayout';
import { editorMetadata, validRange } from './parameters';
import { groupPath, survivingGroup } from './navigation';
import { documentOperations, EditHistory } from './history';
import { RecoveryConflict, RecoverySlot, type RecoveryDraft } from './recovery';
import { editPortOperations, exposeOperations, ungroupOperations, moveOperations } from './groupEditing';
import { insertPresetOnConnectionOperations, replacePresetOperations, samplerInstrument, starterInstrument } from './presets';
import { connectionError, insertOnConnectionOperations, nodeCreation } from './connections';
import { presetError, type Preset, type PresetCapture } from '../presets/model';
import { discoverServerLibrary } from '../presets/server';
import type { MonitorResponse } from './monitor';
import { mixerChannels, setMixerSendOperations } from './mixer';
import { bankFor, BEATS_PER_BAR, isSequencingNode, recordingOperations, type RecordingTarget, type LaneAction, type RecordedTake } from './sequencing';
import { songInfoOperations, type SongInfo } from './songInfo';

export type TransportKind = 'local' | 'ws';

interface ConnectOptions {
  wsUrl?: string;
  audioContext?: AudioContext;
  document?: InitialDocument;
}

interface EditorState {
  selectedConnection: string | null;
  readConnections(edges: string[], scope: string): Promise<MonitorResponse>;
  patternNode: string | null;
  patternId: string | null;
  workspace: 'patch' | 'arrange' | 'live';
  setWorkspace(view: 'patch' | 'arrange' | 'live'): void;
  openPattern(id: string, patternId?: string): void;
  sequenceBusy: boolean;
  committedTake: string | null;
  launchPatterns(actions: LaneAction[], quantization?: number): Promise<void>;
  recordPerformance(nodeId?: string): Promise<void>;
  recordArmed: boolean;
  recordingTarget: RecordingTarget | null;
  toggleRecord(): Promise<void>;
  recordSlot(nodeId: string, slot: number): Promise<void>;
  recordOnTimeline(nodeId: string): Promise<void>;
  finishRecording(launch?: boolean): Promise<void>;
  discardRecording(): void;
  sequenceEdit(operations: Operation[] | (() => Operation[]), label: string): Promise<boolean>;
  previewSound(action: SoundPreview): Promise<void>;
  closePattern(): void;
  midiDevices: MidiDevice[];
  browserMidiEnabled: boolean;
  nativeMidiAvailable: boolean;
  nativeVst3EditorAvailable: boolean;
  nativeOscOutputAvailable: boolean;
  readOscOutputStatus(): Promise<OscOutputStatus>;
  nativeMidiReason: string;
  midiOwnedNodes: string[];
  masterMidiId: string | null;
  midiControllerId: string | null;
  midiControllerProfile: string;
  midiControllerBindings: ControllerBinding[];
  midiLearning: ControllerTarget | null;
  midiLastControl: string | null;
  setMidiController(id: string | null): Promise<void>;
  setMidiControllerProfile(id: string): void;
  learnMidiController(target: ControllerTarget | null): void;
  updateMidiControllerBinding(target: ControllerTarget, binding: ControllerBinding | null): void;
  midiTarget: string | null;
  setMasterMidi(id: string | null): Promise<void>;
  selectMidiTarget(id: string | null): void;
  sendControlMidi(data: number | null): Promise<void>;
  enableBrowserMidi(): Promise<void>;
  refreshMidiDevices(): Promise<void>;
  bindMidi(nodeId: string, device: MidiDevice, takeOver?: boolean): Promise<boolean>;
  releaseMidi(nodeId: string): Promise<void>;
  presetsSupported: boolean;
  presetToSave: string | null;
  requestPresetSave(id: string | null): void;
  capturePreset(nodeId: string): Promise<PresetCapture>;
  insertPreset(preset: Preset, position: [number, number], parent?: string, edgeId?: string): Promise<void>;
  replacePreset(preset: Preset, nodeId: string, mode?: 'patch' | 'compatible'): Promise<void>;
  connected: boolean;
  transportKind: TransportKind | null;
  wsUrl: string | null;
  localAudio: boolean;
  audioActivated: boolean;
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
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string;
  redoLabel: string;
  dirty: boolean;
  recoveryDraft: RecoveryDraft | null;
  autosavedAt: string | null;
  recoveryError: string | null;
  recoveryConflict: boolean;
  audioPeak: number | null;
  addStarterInstrument(kind?: 'midi' | 'speech'): Promise<string | null>;
  wrapSampler(id: string, pitched: boolean): Promise<string | null>;
  sendNote(nodeId: string, note: number, on: boolean, incarnation?: string): Promise<void>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  beginGesture(): void;
  endGesture(): void;
  flushRecovery(mode?: 'overwrite'): void;
  restoreRecovery(): Promise<void>;
  discardRecovery(): void;
  hasPendingEdits(): boolean;
  settledDocument(): Promise<EngineDocument>;
  markSaved(document: EngineDocument): void;
  reportError(error: unknown): void;

  // lifecycle
  connect(kind: TransportKind, opts?: ConnectOptions): Promise<void>;
  disconnect(): Promise<void>;
  reconnect(): Promise<void>;

  // queries
  refreshStatus(): Promise<void>;
  listVst3(): Promise<Vst3Catalog>;
  describeVst3(id: string): Promise<Vst3Description>;
  openVst3Editor(nodeId: string): Promise<Vst3Editor>;

  // edits — each sends a transaction and waits for the engine's canonical state
  createNode(type: string, position: [number, number], parent?: string, portKind?: 'signal' | 'midi', edgeId?: string): Promise<void>;
  samples: Map<string, SampleFile>;
  importingSample: boolean;
  serverSamples: ServerSamples | null;
  samplerDialog: string | null;
  waveDialog: { nodeId: string; patternId: string } | null;
  importWave(file: File | null, target: WaveTarget): Promise<WaveSelection | null>;
  stopAudition: (() => void) | null;
  openSampler(id: string | null): void;
  importSample(file: File, target: SampleTarget): Promise<void>;
  deleteNode(id: string): Promise<void>;
  deleteSelection(ids: string[], edgeIds?: string[]): Promise<void>;
  groupSelection(ids: string[]): Promise<void>;
  ungroup(id: string): Promise<void>;
  moveSelection(ids: string[], parent: string): Promise<void>;
  exposeParameter(id: string, portId: string): Promise<void>;
  editGroupPort(id: string, port: string, kind: 'signal' | 'midi', values?: number[]): Promise<boolean>;
  reorderPort(id: string, direction: number): Promise<void>;
  renameNode(id: string, name: string): Promise<void>;
  connectPorts(from: string, output: string, to: string, input: string): Promise<void>;
  reconnectEdge(id: string, from: string, output: string, to: string, input: string): Promise<void>;
  disconnectEdge(id: string): Promise<void>;
  setParameter(nodeId: string, portId: string, values: number[]): Promise<void>;
  setSliderRange(nodeId: string, portId: string, range: SliderRange): Promise<void>;
  setNodeData(id: string, data: Record<string, unknown>, expectedData?: string, editGesture?: number): Promise<boolean>;
  setSongInfo(changes: Partial<SongInfo>, expected?: Partial<SongInfo>): Promise<boolean>;
  setMixerTarget(id: string, target: string): Promise<void>;
  setMixerSend(source: string, target: string, amount: number, tap?: 'out' | 'pre'): Promise<void>;
  reorderMixer(id: string, direction: number): Promise<void>;
  persistPosition(id: string, position: [number, number]): Promise<void>;
  // Batch-persist positions for a multi-selection on the current canvas.
  persistPositions(items: { id: string; position: [number, number] }[]): Promise<void>;
  nudgeSelection(dx: number, dy: number, repeat: boolean, grid?: boolean): Promise<void>;
  lockPositions(ids: string[], locked: boolean): Promise<void>;
  arrange(group: string, selection?: string[], spacing?: Spacing, heights?: Map<string, number>): Promise<Rect[]>;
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
  loadDocument(json: string): Promise<boolean>;
  saveDocument(): string;
}

export function transportRecordingNode(state: EditorState) {
  const id = state.patternNode ?? (state.workspace === 'patch' ? state.selected : state.workspace === 'arrange' ? state.midiTarget : null);
  return state.document?.nodes.find(n => n.id === id && n.type === 'sequencer');
}

export function controlMidiNode(state: EditorState) {
  const selected = state.document?.nodes.find(n => n.id === state.midiTarget);
  // An explicit input/piano target uses its wires, including capture routes.
  if (selected?.type === 'midi.input') return selected;
  const pinned = state.recordingTarget && (state.recordArmed || state.sequenceBusy || ['pending', 'recording', 'finishing'].includes(state.engineStatus?.sequencing?.take?.state ?? ''));
  return pinned
    ? state.document?.nodes.find(n => n.id === state.recordingTarget!.nodeId && n.incarnation === state.recordingTarget!.incarnation && n.type === 'sequencer')
    : selected?.type === 'sequencer' ? selected : undefined;
}

export function hasPendingRecording(state: EditorState) {
  const take = state.engineStatus?.sequencing?.take;
  return state.recordArmed || state.sequenceBusy || ['pending', 'recording', 'finishing'].includes(take?.state ?? '')
    || (take?.state === 'ready' && take.id !== state.committedTake);
}

export const useEditor = create<EditorState>((set, get) => {
  let transport: Transport | null = null;
  let samples: SampleSession;
  let client: SqrctlClient | null = null;
  const model = new DocumentModel();
  let statusTimer: ReturnType<typeof setInterval> | null = null;
  let statusPending: SqrctlClient | null = null;
  // In-memory clipboard for copy/paste of node sub-graphs.
  let clipboard: GraphClipboard | null = null;
  let pasteCount = 0;
  let transactionQueue = Promise.resolve();
  let pendingEdits = 0;
  let failedEdits = 0;
  const parameterVersions = new Map<string, number>();
  let parameterVersion = 0;
  const history = new EditHistory();
  let gesture: number | undefined;
  let gestureCounter = 0;
  let writing = false;
  let replacingDocument = false;
  let historyKey = '';
  let savedKey = '';
  let endpoint = 'local';
  let connectionOptions: ConnectOptions = {};
  let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
  let recoveryReadFailed = false;
  let recoverySlot: RecoverySlot | undefined;
  let autosavedDocument: EngineDocument | null = null;
  let midi: MidiDevices | undefined;
  let controllerQueue = Promise.resolve();
  let controllerPending = 0;
  let controllerGeneration = 0;
  let controllerPlayIntent: boolean | undefined;
  const controllerValues = new Map<string, number[]>();
  let midiQueue = Promise.resolve();
  let controlQueue = Promise.resolve();
  let controlPending = 0;
  let controlVersion = 0;
  let controlDestination: { client: SqrctlClient; id: string; incarnation: string } | undefined;
  let selectionVersion = 0;
  let subscriptionId: string | undefined;
  let subscriptionSequence = 0n;
  let resynchronizing = false;
  const historyState = () => set({ canUndo: !!history.undo.length, canRedo: !!history.redo.length, undoLabel: history.undo.at(-1)?.label ?? '', redoLabel: history.redo.at(-1)?.label ?? '' });
  const clearHistory = () => { history.clear(); historyState(); };

  let errorGeneration = 0;
  const reportError = (error: unknown) => { ++errorGeneration; set({ lastError: error instanceof Error ? error.message : String(error) }); };
  const controllerStorageKey = () => JSON.stringify(['sqrctl.midi-controller.v1', get().masterMidiId, get().midiControllerId]);
  const saveController = () => {
    try { localStorage.setItem(controllerStorageKey(), JSON.stringify({ profile: get().midiControllerProfile, bindings: get().midiControllerBindings })); }
    catch { reportError('MIDI mappings work for this session, but browser storage is unavailable.'); }
  };
  const syncMidi = () => {
    const masterMidiId = midi?.masterId ?? null, midiControllerId = midi?.controllerId ?? null;
    const changed = masterMidiId !== get().masterMidiId || midiControllerId !== get().midiControllerId;
    if (changed && masterMidiId && masterMidiId === get().masterMidiId) void get().sendControlMidi(null);
    set({ masterMidiId, midiControllerId, browserMidiEnabled: midi?.enabled ?? false, midiOwnedNodes: midi?.ownedNodes ?? [], midiDevices: [...(midi?.devices ?? []), ...get().midiDevices.filter(d => d.provider === 'native')] });
    if (changed) {
      controllerGeneration++;
      controllerPlayIntent = undefined;
      controllerValues.clear();
      const device = get().midiDevices.find(d => d.provider === 'browser' && d.id === masterMidiId);
      let profile = device ? detectController(device).id : 'generic', bindings: ControllerBinding[] = [];
      try {
        const saved = JSON.parse(localStorage.getItem(controllerStorageKey()) ?? 'null');
        if (saved && controllerProfiles.some(p => p.id === saved.profile)) profile = saved.profile;
        bindings = parseControllerBindings(JSON.stringify(saved?.bindings));
      } catch { /* Missing or invalid preferences use a fresh profile. */ }
      set({ midiControllerProfile: profile, midiControllerBindings: bindings, midiLearning: null, midiLastControl: null });
    }
  };
  const handleController = (data: number, source: MidiSource): boolean => {
    const state = get();
    if (!state.connected || !state.masterMidiId) return false;
    const learning = state.midiLearning;
    if (learning) {
      const binding = learnController(learning, source, data);
      if (binding) {
        state.updateMidiControllerBinding(learning, binding);
        set({ midiLearning: null, midiLastControl: `Learned ${controllerBindingLabel(binding)}` });
        return true; // Learning never executes the action or plays its note.
      }
    }
    const binding = state.midiControllerBindings.find(b => matchesController(b, source, data));
    if (!binding) return false;
    // Suppress existing mappings during learning too, including their releases.
    if (learning) return true;
    const value = (data >> 16) & 127;
    if (isKnob(binding.target)) {
      const target = controllerParameters(state.document, state.selected, state.types)[Number(binding.target.slice(4)) - 1];
      if (!target || target.connected) return true;
      const { node, port } = target;
      const key = JSON.stringify([node.id, node.incarnation, port.id]);
      const previous = controllerValues.get(key) ?? node.parameters[port.id] ?? port.default ?? [0];
      const values = controllerParameterValues(node, port, previous, value, binding.mode);
      if (values.every((v, i) => v === previous[i])) return true;
      controllerValues.set(key, values);
      void state.setParameter(node.id, port.id, values).finally(() => {
        if (controllerValues.get(key) === values) controllerValues.delete(key);
      });
    } else if ((data & 0xf0) !== 0x80 && value > 0) {
      // Buttons with Note Off or CC 0 releases only act on the press. Devices
      // that send presses without releases must also work on every press.
      if (controllerPending >= 32) { reportError('Too many MIDI controller actions. Wait for the engine to catch up.'); return true; }
      const owner = midi, generation = controllerGeneration;
      controllerPending++;
      controllerQueue = controllerQueue.then(async () => {
        const current = get();
        if (owner !== midi || !current.connected || generation !== controllerGeneration) return;
        switch (binding.target) {
          case 'playStop': {
            // A status snapshot can lag an accepted transport command by one
            // audio block. Preserve intent across a burst of queued presses.
            controllerPlayIntent = !(controllerPlayIntent ?? current.playing);
            await (controllerPlayIntent ? current.play() : current.stop());
            break;
          }
          case 'stop': controllerPlayIntent = false; await current.stop(); break;
          case 'record': await current.toggleRecord(); break;
          case 'undo': await current.undo(); break;
          case 'redo': await current.redo(); break;
          case 'panic': await current.panic(); break;
        }
      }).catch(reportError).finally(() => { if (!--controllerPending) controllerPlayIntent = undefined; });
    }
    return true;
  };
  const canRecord = () => {
    const take = get().engineStatus?.sequencing?.take;
    if (take?.state === 'ready' && take.id !== get().committedTake) {
      reportError('Insert or discard the retained take before starting another recording.'); return false;
    }
    return true;
  };
  const newPatternTarget = (node: EngineNode, slot?: number): RecordingTarget | null => {
    const bank = bankFor(node);
    if (bank.patterns.length >= 64) { reportError('This lane already has 64 patterns. Delete a pattern first.'); return null; }
    if (slot === undefined && bank.clips.length >= 256) { reportError('This lane already has 256 clips. Delete a clip first.'); return null; }
    if (slot !== undefined && (!Number.isInteger(slot) || bank.slots[slot] || slot < 0 || slot >= 128)) {
      reportError('Choose an empty Live slot.'); return null;
    }
    return { nodeId: node.id, incarnation: node.incarnation, ...(slot === undefined ? { arrange: true } : { slot }) };
  };
  const recordNewPattern = async (nodeId: string, slot?: number) => {
    const state = get();
    if (state.sequenceBusy || state.recordArmed || ['pending', 'recording', 'finishing'].includes(state.engineStatus?.sequencing?.take?.state ?? '') || !canRecord()) return;
    const node = state.document?.nodes.find(n => n.id === nodeId && n.type === 'sequencer');
    if (!node) return;
    const destination = newPatternTarget(node, slot);
    if (!destination) return;
    state.selectMidiTarget(nodeId);
    set({ recordArmed: true, recordingTarget: destination });
    await get().recordPerformance(nodeId);
  };
  // Serialize writes. Metadata builders read the latest document when their
  // turn arrives, so moving a node cannot overwrite a just-edited slider range.
  const enqueue = (action: (target: SqrctlClient) => Promise<void>): Promise<boolean> => {
    const targetClient = client;
    pendingEdits++;
    const task = transactionQueue.then(async () => {
      if (!targetClient || targetClient !== client || !get().connected) throw new Error('The engine connection changed. Please retry the edit.');
      writing = true;
      const errorsBefore = errorGeneration;
      try { await action(targetClient); if (errorGeneration === errorsBefore) set({ lastError: null }); }
      finally {
        writing = false;
        const expected = history.redo.at(-1)?.before ?? history.undo.at(-1)?.after;
        if (expected && get().document && history.key(expected) !== history.key(get().document!)) clearHistory();
      }
    });
    const result = task.then(() => true, (error) => { failedEdits++; reportError(error); return false; });
    transactionQueue = result.then(() => { pendingEdits--; });
    return result;
  };
  const synchronize = async (target: SqrctlClient, revision?: string) => {
    if (!revision || get().document?.revision !== revision) {
      const snapshot = await target.snapshot() as EngineDocument;
      if (client !== target) throw new Error('The engine connection changed.');
      if (!get().document || BigInt(snapshot.revision) >= BigInt(get().document!.revision)) { model.set(snapshot); publishDocument(); }
    }
  };
  const sendTransaction = (build: Operation[] | (() => Operation[] | Promise<Operation[]>), label = 'Edit patch', editGesture?: number, importing = false): Promise<boolean> => enqueue(async (targetClient) => {
      const before = get().document!;
      const prepared = typeof build === 'function' ? build() : build;
      const operations = Array.isArray(prepared) ? prepared : await prepared;
      const inputs = operations.flatMap(op => op.op === 'node.create' && (op.type === 'sample' || op.type === 'sequencer.wave') && op.data
        ? [{ type: op.type, data: op.data }] : []);
      if (inputs.length) await samples.restore(inputs, before.nodes);
      if (!operations.length) return;
      // Share a legacy canvas's initial layout with late joiners on its first
      // structural edit or move, keeping explicit edits intact.
      // When opening a construction batch on a blank patch, place the two
      // unpositioned default sinks around the imported cards on first layout.
      const initial = importing && before.nodes.every(n => ['root', 'master', 'mixer-sum'].includes(n.id));
      const positions = !initial && model.document ? initialPositionOps(model.document, before, operations) : [];
      replacingDocument = initial;
      let result: { revision: string };
      try {
        result = await targetClient.transaction([...positions, ...operations], before.revision) as { revision: string };
        await synchronize(targetClient, result.revision);
      } finally { replacingDocument = false; }
      const after = get().document!;
      if (after.revision === result.revision) history.record({ before, after, label, gesture: editGesture });
      else clearHistory(); // Another editor has already advanced the document.
      historyKey = history.key(after);
      historyState();
    });
  const travel = (direction: 'undo' | 'redo') => enqueue(async (target) => {
    const entry = history[direction].at(-1);
    if (!entry) return;
    const current = get().document!;
    const expected = direction === 'undo' ? entry.after : entry.before;
    if (history.key(current) !== history.key(expected)) { clearHistory(); throw new Error('The patch changed in another editor. History has been cleared.'); }
    const destination = direction === 'undo' ? entry.before : entry.after;
    await samples.restore(destination.nodes, current.nodes);
    const operations = documentOperations(current, destination);
    if (operations.length) {
      const result = await target.transaction(operations, current.revision) as { revision: string };
      await synchronize(target, result.revision);
      if (get().document?.revision !== result.revision) { clearHistory(); return; }
    }
    history[direction].pop();
    history[direction === 'undo' ? 'redo' : 'undo'].push(entry);
    historyKey = history.key(get().document!);
    historyState();
  });

  const resubscribe = async () => {
    if (resynchronizing || !client) return;
    resynchronizing = true;
    const target = client, old = subscriptionId;
    subscriptionId = undefined;
    set({ connected: false }); clearHistory();
    try {
      if (old) await target.unsubscribe(old).catch(() => {});
      const result = await target.subscribe({ kind: 'document', id: 'root' }, { recursive: true }) as { subscriptionId: string };
      if (target !== client) return;
      subscriptionId = result.subscriptionId;
      await synchronize(target);
      set({ connected: true });
    } catch (error) { reportError(error); }
    finally { resynchronizing = false; }
  };
  const applyEvent = (event: { event: string; [k: string]: unknown }) => {
    midi?.event(event as import('../core/protocol').Event);
    if (event.event === 'midi.error') reportError(event.message);
    if (event.subscriptionId && subscriptionId && event.subscriptionId !== subscriptionId) return;
    if (event.event === 'state.snapshot') {
      subscriptionId = event.subscriptionId as string;
      subscriptionSequence = BigInt(String(event.sequence ?? '0'));
      const doc = event.document as EngineDocument;
      model.set(doc);
      publishDocument();
      set({ lastError: null });
    } else if (event.event === 'state.changed') {
      const sequence = event.sequence === undefined ? subscriptionSequence + 1n : BigInt(String(event.sequence));
      if (sequence <= subscriptionSequence) return;
      if (sequence !== subscriptionSequence + 1n) { void resubscribe(); return; }
      subscriptionSequence = sequence;
      const patch = event.patch as JsonPatchOperation[] | undefined;
      model.applyPatch(patch ?? []);
      publishDocument();
    } else if (event.event === 'resync_required') {
      // Resubscribe to get a fresh snapshot.
      void resubscribe();
    }
  };

  const structuredCloneSafe = (doc: EngineDocument | null): EngineDocument | null =>
    doc ? (JSON.parse(JSON.stringify(doc)) as EngineDocument) : null;

  const publishDocument = () => {
    const document = structuredCloneSafe(model.document);
    if (document) resolvePositions(document, replacingDocument ? null : get().document, get().types);
    const midiTarget = get().document?.nodes.find(n => n.id === get().midiTarget);
    const currentGroup = survivingGroup(document, get().document, get().currentGroup);
    const selectedIds = get().selectedIds.filter((id) => document?.nodes.some((n) => n.id === id && n.parent === currentGroup));
    // Only show a saved timestamp while it describes the displayed snapshot.
    set({ document, currentGroup, ...(get().connected && document !== autosavedDocument ? { autosavedAt: null } : {}),
      ...(selectedIds.length !== get().selectedIds.length ? { selectedIds, selected: selectedIds.at(-1) ?? null } : {}) });
    // A sticky destination survives navigation and edits, but never a replacement
    // node with the same ID (including document loads and undoing a deletion).
    if (midiTarget && !document?.nodes.some(n => n.id === midiTarget.id && n.incarnation === midiTarget.incarnation && n.type === midiTarget.type)) {
      set({ midiTarget: null });
      void get().sendControlMidi(null);
    }
    if (document) midi?.reconcile(document);
    if (document) {
      const key = history.key(document);
      if (!writing && historyKey && key !== historyKey) clearHistory();
      historyKey = key;
      set({ dirty: !!savedKey && key !== savedKey });
      clearTimeout(recoveryTimer);
      if (get().transportKind === 'local' && get().connected && !get().recoveryDraft) recoveryTimer = setTimeout(() => get().flushRecovery(), 400);
    }
  };

  return {
    midiControllerId: null, midiControllerProfile: 'generic', midiControllerBindings: [], midiLearning: null, midiLastControl: null,
    async setMidiController(id) {
      try {
        if (id && !get().masterMidiId) throw new Error('Connect a keyboard input first.');
        await midi?.setController(id); set({ lastError: null });
      } catch (error) { reportError(error); }
    },
    setMidiControllerProfile(id) {
      if (!controllerProfiles.some(p => p.id === id)) return;
      set({ midiControllerProfile: id, midiLearning: null }); saveController();
    },
    learnMidiController(target) {
      if (target && get().masterMidiId) {
        controllerGeneration++;
        controllerPlayIntent = undefined;
        // A learned note or sustain controller may have been sounding before
        // learning; its release will now be consumed by the new mapping.
        void get().sendControlMidi(null);
      }
      set({ midiLearning: get().masterMidiId ? target : null, midiLastControl: null });
    },
    updateMidiControllerBinding(target, binding) {
      const bindings = get().midiControllerBindings.filter(b => b.target !== target);
      set({ midiControllerBindings: binding ? replaceControllerBinding(bindings, binding) : bindings });
      saveController();
    },
    masterMidiId: null, midiTarget: null,
    async setMasterMidi(id) {
      try { await midi?.setMaster(id); await transport?.audio?.start({ audible: get().audible }); set({ lastError: null }); }
      catch (error) { reportError(error); }
    },
    selectMidiTarget(id) {
      if (id !== null && !get().document?.nodes.some(n => n.id === id && ['sequencer', 'midi.input'].includes(n.type))) return;
      if (id === get().midiTarget) return;
      const previous = controlMidiNode(get());
      set({ midiTarget: id });
      const next = controlMidiNode(get());
      if (previous?.id !== next?.id || previous?.incarnation !== next?.incarnation) void get().sendControlMidi(null);
    },
    async sendControlMidi(data) {
      if (data === null) controlVersion++;
      const version = controlVersion;
      const target = client;
      const node = controlMidiNode(get());
      if (controlPending >= 1024 && data !== null) {
        reportError(new Error('Master MIDI overflow. Reconnect the keyboard to continue.'));
        if (midi?.masterId) void midi.setMaster(null).catch(reportError); return;
      }
      controlPending++;
      const task = controlQueue.then(async () => {
        if (!target || target !== client || (data !== null && version !== controlVersion)) return;
        if (controlDestination && (data === null || controlDestination.id !== node?.id || controlDestination.incarnation !== node?.incarnation)) {
          const previous = controlDestination; controlDestination = undefined;
          if (previous.client === target && get().document?.nodes.some(n => n.id === previous.id && n.incarnation === previous.incarnation))
            await target.request('midi.control', { nodeId: previous.id, incarnation: previous.incarnation, release: true });
        }
        if (data === null || !node || !get().connected || !get().document?.nodes.some(n => n.id === node.id && n.incarnation === node.incarnation)) return;
        controlDestination = { client: target, id: node.id, incarnation: node.incarnation };
        await target.request('midi.control', { nodeId: node.id, incarnation: node.incarnation, events: [{ data }] });
      });
      controlQueue = task.catch(async error => {
        reportError(error);
        controlVersion++;
        if (midi?.masterId) void midi.setMaster(null).catch(reportError);
        if (target === client && target?.status === 'connected') await target.request('transport', { action: 'panic' }).catch(() => {});
      }).finally(() => { controlPending--; });
      await controlQueue;
    },
    midiDevices: [], browserMidiEnabled: false, nativeMidiAvailable: false, nativeVst3EditorAvailable: false, nativeOscOutputAvailable: false, nativeMidiReason: '', midiOwnedNodes: [],
    async readOscOutputStatus() {
      if (!client || !get().connected) return { available: false };
      return client.request<OscOutputStatus>('osc.output.status');
    },
    async listVst3() {
      if (!client) throw new Error('Connect to a live Windows server first.');
      return client.request<Vst3Catalog>('vst3.list');
    },
    async describeVst3(id) {
      if (!client) throw new Error('Connect to a live Windows server first.');
      return client.request<Vst3Description>('vst3.describe', { id });
    },
    async openVst3Editor(nodeId) {
      if (!client || !get().connected) throw new Error('Engine disconnected.');
      return openVst3Editor(client, nodeId);
    },
    async enableBrowserMidi() {
      try { await midi?.enable(); set({ lastError: null }); } catch (error) { reportError(error); }
    },
    async refreshMidiDevices() {
      const target = client;
      if (!target || !get().connected || !get().nativeMidiAvailable) return;
      try {
        const result = await target.request<{ devices: MidiDevice[] }>('device.list');
        if (target === client) set({ midiDevices: [...(midi?.devices ?? []), ...result.devices], lastError: null });
      } catch (error) { reportError(error); }
    },
    async bindMidi(nodeId, device, takeOver = false) {
      return enqueue(async (target) => {
        await midiQueue;
        const node = get().document?.nodes.find((n) => n.id === nodeId);
        if (!node || !midi) throw new Error('MIDI node is unavailable.');
        await midi.bind(nodeId, node.incarnation, device, takeOver);
        await synchronize(target);
        // MIDI output needs the local renderer's clock even when audio is muted.
        if (transport?.audio) await transport.audio.start({ audible: get().audible });
        clearHistory(); historyKey = history.key(get().document!);
      });
    },
    async releaseMidi(nodeId) {
      await enqueue(async (target) => {
        await midi?.release(nodeId);
        await synchronize(target);
        clearHistory(); historyKey = history.key(get().document!);
      });
    },
    presetsSupported: false, presetToSave: null,
    requestPresetSave(id) { set({ presetToSave: id }); },
    async capturePreset(nodeId) {
      const target = client;
      if (!target || !get().connected || !get().presetsSupported) throw new Error('Connect to an engine with preset support.');
      const node = get().document?.nodes.find((n) => n.id === nodeId);
      const result = await target.request<PresetCapture>('preset.capture', { nodeId, presetId: freshId(), title: node?.name || node?.type || 'Preset' });
      if (target !== client) throw new Error('The engine connection changed.');
      return result;
    },
    async insertPreset(preset, position, parent = get().currentGroup, edgeId) {
      const selection = selectionVersion;
      if (edgeId) {
        let insertion: ReturnType<typeof insertPresetOnConnectionOperations> | undefined;
        const ok = await sendTransaction(() => {
          insertion = insertPresetOnConnectionOperations(get().document!, preset, position, parent, edgeId, get().types, get().presetsSupported);
          return insertion.operations;
        }, `Insert ${preset.title} into wire`);
        if (ok && insertion && selection === selectionVersion && get().currentGroup === parent) get().select(insertion.rootId);
        return;
      }
      await enqueue(async (target) => {
        const before = get().document!;
        const reason = presetError(preset, before, parent, get().types, get().presetsSupported);
        if (reason) throw new Error(reason);
        const result = await target.request<{ rootId: string; revision: string }>('preset.instantiate', { preset, parent, position, expectedRevision: before.revision });
        await synchronize(target, result.revision);
        const after = get().document!;
        if (after.revision === result.revision) history.record({ before, after, label: `Insert ${preset.title}` }); else clearHistory();
        historyKey = history.key(after); historyState();
        if (selection === selectionVersion && get().currentGroup === parent) get().select(result.rootId);
      });
    },
    async replacePreset(preset, nodeId, mode) {
      const selection = selectionVersion;
      let replacement: ReturnType<typeof replacePresetOperations> | undefined;
      const ok = await sendTransaction(() => {
        replacement = replacePresetOperations(get().document!, preset, nodeId, get().types, get().presetsSupported, mode);
        return replacement.operations;
      }, `Replace with ${preset.title}`);
      if (ok && replacement && selection === selectionVersion && get().currentGroup === replacement.parent) get().select(replacement.rootId);
    },
    connected: false,
    transportKind: null,
    wsUrl: null,
    localAudio: false,
    audioActivated: false,
    connectionStatus: 'idle',
    engineStatus: null,
    document: null,
    types: new Map(),
    selected: null,
    selectedConnection: null,
    async readConnections(edges, scope) {
      if (!client || !get().connected) return { available: false, reason: 'Engine disconnected.' };
      return client.request<MonitorResponse>('monitor.read', { edges, scope });
    },
    patternNode: null,
    patternId: null,
    workspace: 'patch',
    setWorkspace(workspace) { set({ workspace }); },
    sequenceBusy: false,
    recordArmed: false,
    recordingTarget: null,
    committedTake: null,
    sequenceEdit(operations, label) { return sendTransaction(operations, label); },
    async previewSound(action) {
      const audio = transport?.audio;
      if (!audio || !get().connected) {
        if (action.kind === 'cancel') return;
        throw new Error('Audition requires browser audio.');
      }
      await audio.preview(action);
    },
    openPattern(id, patternId) {
      const node = get().document?.nodes.find(n => n.id === id);
      if (!node || !isSequencingNode(node)) return;
      get().select(id);
      if (node.type === 'sequencer') get().selectMidiTarget(id);
      const bank = bankFor(node);
      if (node.type === 'sequencer.wave' && bank.patterns.length) {
        set({ waveDialog: { nodeId: id, patternId: patternId ?? bank.patterns[0].id } });
        return;
      }
      if (!bank.patterns.length) { set({ workspace: 'live', patternNode: null, patternId: null }); return; }
      set({ patternNode: id, patternId: patternId ?? (Array.isArray(node.data.patterns) ? bank.patterns[0].id : null) });
    },
    async launchPatterns(actions, quantization = BEATS_PER_BAR) {
      try {
        if (!client) return;
        const nodes = get().document?.nodes ?? [];
        const convert = actions.flatMap(a => { const node = nodes.find(n => n.id === a.nodeId); return node && !Array.isArray(node.data.patterns) ? [{ op: 'node.data' as const, id: node.id, data: bankFor(node) }] : []; });
        if (convert.length && !await sendTransaction(convert, 'Create pattern bank')) return;
        await transport?.audio?.start({ audible: get().audible });
        if (get().recordArmed) await get().recordPerformance(get().recordingTarget?.nodeId);
        await client.request('sequencer.launch', { actions, quantization });
        await get().refreshStatus();
      } catch (error) { reportError(error); }
    },
    async toggleRecord() {
      if (get().sequenceBusy) return;
      if (['pending', 'recording', 'finishing'].includes(get().engineStatus?.sequencing?.take?.state ?? '')) { await get().finishRecording(); return; }
      if (get().recordArmed) { set({ recordArmed: false, recordingTarget: null }); await get().sendControlMidi(null); return; }
      if (!canRecord()) return;
      const state = get(), node = transportRecordingNode(state);
      let destination: RecordingTarget | null = null;
      if (node) {
        if (state.workspace === 'arrange' && !state.patternNode) {
          destination = newPatternTarget(node);
          if (!destination) return;
        } else {
          const patternId = (state.patternNode ? state.patternId : null) ?? bankFor(node).patterns[0]?.id;
          destination = { nodeId: node.id, incarnation: node.incarnation, patternId };
        }
      }
      set({ recordArmed: true, recordingTarget: destination });
      if (!destination?.arrange) await get().sendControlMidi(null);
      if (get().playing) await get().recordPerformance(node?.id);
    },
    recordSlot: recordNewPattern,
    recordOnTimeline: nodeId => recordNewPattern(nodeId),
    async recordPerformance(nodeId) {
      if (get().sequenceBusy || !client) return;
      if (!canRecord()) return;
      set({ sequenceBusy: true });
      try {
        const destination = get().recordingTarget;
        if (destination && !get().document?.nodes.some(n => n.id === destination.nodeId && n.incarnation === destination.incarnation))
          throw new Error('The recording destination changed. Disarm recording and select a sequencer again.');
        if (nodeId) { const node = get().document?.nodes.find(n => n.id === nodeId); if (node && !Array.isArray(node.data.patterns) && !await sendTransaction([{ op: 'node.data', id: node.id, data: bankFor(node) }], 'Create pattern bank')) return; }
        await transport?.audio?.start({ audible: get().audible });
        // A lane change already releases the previous destination. Flushing
        // this lane here would drop a key played alongside the record click.
        if (!destination || destination.patternId) await get().sendControlMidi(null);
        const lane = destination?.patternId ? { patternId: destination.patternId }
          : destination?.arrange ? { returnLane: true } : { stopLane: true };
        await client.request('sequencer.record', { action: 'start', quantization: BEATS_PER_BAR, ...(nodeId ? { nodeId, ...lane } : {}) });
        set({ recordArmed: false });
        await get().refreshStatus();
      } catch (error) { reportError(error); }
      finally { set({ sequenceBusy: false }); }
    },
    discardRecording() {
      const take = get().engineStatus?.sequencing?.take;
      if (take?.state === 'ready') { set({ committedTake: take.id, recordingTarget: null, recordArmed: false, lastError: null }); void get().sendControlMidi(null); }
    },
    async finishRecording(launch = true) {
      if (get().sequenceBusy || !client) return;
      const target = client;
      set({ sequenceBusy: true });
      try {
        const destination = get().recordingTarget;
        // Schedule replay before polling or saving. The audio callback may be
        // only one sample away from the next bar when it receives this stop.
        const replay = launch && !!destination && !destination.patternId && !destination.arrange;
        await target.request('sequencer.record', { action: 'stop', replay });
        let take: RecordedTake = {};
        for (let i = 0; i < 60; i++) {
          if (client !== target) throw new Error('The engine connection changed.');
          take = await target.request<RecordedTake>('sequencer.take');
          if (take.state === 'ready' || !take.id) break;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (take.id && take.state !== 'ready') throw new Error('The renderer has not finished the take. Resume audio and finish recording again.');
        if (take.id && take.id !== get().committedTake) {
          if (take.incomplete) throw new Error('Recording was interrupted or exceeded capacity. The take is retained in the engine; it has not replaced the arrangement.');
          const label = destination?.arrange ? 'Record arrangement clip' : destination?.patternId ? 'Record into pattern' : destination ? 'Record Live pattern' : 'Record performance';
          if (!await sendTransaction(() => recordingOperations(get().document!, take, destination), label)) return;
          set({ committedTake: take.id });
          set({ recordArmed: false, recordingTarget: null });
          await get().sendControlMidi(null);
        }
        await get().refreshStatus();
      } catch (error) { reportError(error); }
      finally { set({ sequenceBusy: false }); }
    },
    closePattern() { set({ patternNode: null }); },
    selectedIds: [],
    currentGroup: 'root',
    hasClipboard: false,
    audible: false,
    playing: false,
    lastError: null,
    canUndo: false, canRedo: false, undoLabel: '', redoLabel: '', dirty: false,
    recoveryDraft: null, autosavedAt: null, recoveryError: null, recoveryConflict: false,
    audioPeak: null,
    async wrapSampler(id, pitched) {
      let keys = '';
      const ok = await sendTransaction(() => {
        const starter = samplerInstrument(get().document!, get().types, id, pitched);
        keys = starter.keys;
        return starter.ops;
      }, 'Make sampler instrument');
      return ok ? keys : null;
    },
    async addStarterInstrument(kind = 'midi') {
      let groupId = '', sequenceId = '';
      let keyboardId: string | null = null;
      if (await sendTransaction(() => {
        const result = starterInstrument(get().document!, get().types, kind);
        sequenceId = result.ids.sequence;
        groupId = result.ids.group;
        keyboardId = result.ids.keys;
        return result.operations;
      }, kind === 'speech' ? 'Add speech' : 'Add starter instrument')) {
        if (kind === 'speech') { get().openPattern(sequenceId); return null; }
        get().navigateToGroup('root');
        get().select(groupId);
        return keyboardId;
      }
      return null;
    },
    async sendNote(nodeId, note, on, incarnation = get().document?.nodes.find((n) => n.id === nodeId)?.incarnation) {
      const target = client;
      // Resume from the playing gesture, preserving the user's global mute setting.
      const ready = on && target && get().connected
        ? transport?.audio?.start({ audible: get().audible }).then(() => ({ error: undefined }), (error: unknown) => ({ error }))
        : undefined;
      const task = midiQueue.then(async () => {
        const audio = await ready;
        if (audio?.error) throw audio.error;
        const node = get().document?.nodes.find((n) => n.id === nodeId);
        if (!target || target !== client || node?.type !== 'midi.input' || node.incarnation !== incarnation) return;
        // Note-offs must still reach a connected engine while its UI resubscribes.
        if (!get().connected && (on || target.status !== 'connected')) return;
        await target.request('midi.note', { nodeId, incarnation, note, velocity: on ? 100 : 0 });
      });
      midiQueue = task.catch(reportError);
      await midiQueue;
    },
    reportError,
    async undo() { gesture = undefined; await travel('undo'); },
    async redo() { gesture = undefined; await travel('redo'); },
    beginGesture() { gesture = ++gestureCounter; },
    endGesture() { gesture = undefined; },
    hasPendingEdits() { return pendingEdits > 0; },
    async settledDocument() {
      // Wait for edits requested before the save. An unrelated later edit
      // shouldn't delay a download or be marked as part of that download.
      const target = client, failures = failedEdits;
      await transactionQueue;
      const { document, lastError } = get();
      if (client !== target || !document) throw new Error('The project changed. Please try again.');
      if (failedEdits !== failures) throw new Error(lastError ?? 'An edit failed. Check the project and try again.');
      return document;
    },
    markSaved(document) {
      if (get().document !== document) return;
      get().flushRecovery();
      savedKey = history.key(document);
      set({ dirty: false });
    },
    flushRecovery(mode) {
      clearTimeout(recoveryTimer);
      const { document, connected, transportKind, recoveryDraft } = get();
      if (transportKind !== 'local' || !recoverySlot || !connected || !document || recoveryDraft || recoveryReadFailed) return;
      if (!mode && document === autosavedDocument) return;
      try {
        const autosavedAt = recoverySlot.write(document, mode);
        autosavedDocument = document;
        set({ autosavedAt, recoveryError: null, recoveryConflict: false });
      } catch (error) {
        const recoveryConflict = error instanceof RecoveryConflict;
        set({ recoveryConflict, recoveryError: recoveryConflict ? error.message : `Autosave unavailable: ${error instanceof Error ? error.message : String(error)}` });
      }
    },
    async restoreRecovery() {
      const draft = get().recoveryDraft;
      if (draft && await get().loadDocument(JSON.stringify(draft.document))) { set({ dirty: true }); savedKey = 'recovered'; }
    },
    discardRecovery() {
      // Replace in one write so a conflict or quota error preserves the old copy.
      recoveryReadFailed = false;
      set({ recoveryDraft: null });
      get().flushRecovery();
    },

    async connect(kind, opts = {}) {
      // Tear down any existing connection first.
      get().flushRecovery();
      set({ connected: false, audioActivated: false, nativeVst3EditorAvailable: false, nativeOscOutputAvailable: false });
      midi?.close(); midi = undefined;
      set({ midiDevices: [], midiOwnedNodes: [], masterMidiId: null, midiTarget: null, recordArmed: false, recordingTarget: null, committedTake: null, browserMidiEnabled: false, nativeMidiAvailable: false, nativeMidiReason: '' });
      if (transport) await transport.close();
      if (statusTimer) clearInterval(statusTimer);
      clearTimeout(recoveryTimer);
      connectionOptions = opts;
      endpoint = kind === 'local' ? (opts.document ? `local:${opts.document.recoveryKey}` : 'local') : guessWsUrl(opts.wsUrl);
      clearHistory(); historyKey = ''; savedKey = ''; gesture = undefined;
      subscriptionId = undefined; subscriptionSequence = 0n; resynchronizing = false;
      recoveryReadFailed = false;
      autosavedDocument = null;
      recoverySlot = kind === 'local' ? new RecoverySlot(endpoint) : undefined;
      set({ transportKind: kind, wsUrl: kind === 'ws' ? endpoint : get().wsUrl, engineStatus: null, document: null, selected: null, selectedIds: [], currentGroup: 'root', dirty: false, recoveryDraft: null, autosavedAt: null, recoveryError: null, recoveryConflict: false, audible: false, playing: false, audioPeak: null });
      if (recoverySlot) {
        try { set({ recoveryDraft: recoverySlot.read() }); }
        catch (error) { recoveryReadFailed = true; set({ recoveryError: `Cannot read the saved patch: ${String(error)}. Open a patch file to replace it.` }); }
      }

      transport = kind === 'local' ? new LocalEngineTransport(opts.audioContext) : ServerEngineTransport.websocket(endpoint, opts.audioContext);
      set({ samples: new Map(), importingSample: false, samplerDialog: null, waveDialog: null, serverSamples: null });
      const session = new SampleSession(transport, files => { if (samples === session) set({ samples: files }); });
      samples = session;
      const thisTransport = transport;
      transport.onStatus((s) => { if (transport === thisTransport) { if (s === 'closed' || s === 'error') midi?.close(); set({ connectionStatus: s, ...(s !== 'connected' ? { connected: false } : {}) }); } });
      transport.onEvent((event) => { if (transport === thisTransport) applyEvent(event); });
      client = new SqrctlClient(transport, 'client');
      midi = new MidiDevices(client, syncMidi, reportError, data => { void get().sendControlMidi(data); }, handleController);

      try {
        await client.connect();
        const capabilities = await client.hello() as { sampleLibrary?: boolean; presetFormats?: number[]; library?: { id: string; name: string }; midi?: { native: boolean; reason?: string }; plugins?: { vst3Editor?: boolean }; osc?: { output?: boolean } };
        const host = client;
        if (kind === 'ws' && capabilities.sampleLibrary)
          set({ serverSamples: <T>(params: Record<string, unknown>) => host.request<T>('library.samples', params) });
        set({ nativeOscOutputAvailable: !!capabilities.osc?.output });
        set({ nativeVst3EditorAvailable: !!capabilities.plugins?.vst3Editor });
        set({ nativeMidiAvailable: !!capabilities.midi?.native, nativeMidiReason: capabilities.midi?.reason ?? 'Native MIDI is not available on this engine.' });
        set({ presetsSupported: capabilities.presetFormats?.includes(1) ?? false });
        if (kind === 'ws' && capabilities.library) discoverServerLibrary(endpoint, capabilities.library);
        // Registry of node types (stable; used for port handles and validation).
        const types = (await client.types()) as NodeTypeDescriptor[];
        set({
          connected: false,
          transportKind: kind,
          localAudio: !!transport.audio,
          connectionStatus: 'connected',
          types: new Map(types.map((t) => [t.type, t])),
          lastError: null,
        });
        // Restore before exposing the initial document or enabling edits. Keep
        // an incompatible draft intact so a failed load cannot overwrite it.
        const draft = kind === 'local' ? get().recoveryDraft : null;
        if (draft) {
          try {
            await samples.restore(draft.document.nodes);
            await client.loadDocument(draft.document);
            set({ recoveryDraft: null, autosavedAt: draft.savedAt });
          } catch (error) {
            set({ recoveryError: `Cannot load the saved patch: ${error instanceof Error ? error.message : String(error)}` });
          }
        } else if (kind === 'local' && !recoveryReadFailed && opts.document) {
          const response = await fetch(opts.document.url, { cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(15000) });
          if (!response.ok) throw new Error('This project could not be loaded. Your local project has been kept.');
          const project = await response.json();
          await samples.restore(project.nodes);
          await client.loadDocument(project);
        }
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
        if (kind === 'ws') await samples.restore(get().document?.nodes ?? []).catch(reportError);
        // Keep the transport display current, including playback from other clients.
        statusTimer = setInterval(() => void get().refreshStatus(), 100);
        await get().refreshStatus();
        savedKey = get().document ? history.key(get().document!) : '';
        // The host suspends audio during setup even when autoplay is allowed.
        // A blocked resume can stay pending until a gesture, so bound the wait.
        const audio = thisTransport.audio;
        if (audio) {
          const activation = audio.setAudible(true).then(() => {
            if (transport === thisTransport && !get().audioActivated)
              set({ audible: true, audioActivated: true });
          }, () => { /* The activation dialog lets the user retry in a gesture. */ });
          let timer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([activation, new Promise<void>(resolve => { timer = setTimeout(resolve, 300); })]);
          clearTimeout(timer);
        }
        if (transport !== thisTransport || thisTransport.status !== 'connected') return;
        // Opening a second tab must not invalidate the first tab's autosave.
        if (draft && !get().recoveryDraft) autosavedDocument = get().document;
        set({ dirty: false, connected: true });
        get().flushRecovery();
        await get().refreshMidiDevices();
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
      get().stopAudition?.();
      get().flushRecovery();
      midi?.close(); midi = undefined;
      if (statusTimer) clearInterval(statusTimer);
      if (transport) await transport.close();
      transport = null;
      client = null;
      set({ connected: false, localAudio: false, audioActivated: false, playing: false, audible: false, connectionStatus: 'closed', engineStatus: null });
    },
    async reconnect() { try { await get().connect(get().transportKind ?? 'local', connectionOptions); } catch (error) { reportError(error); } },

    async refreshStatus() {
      const target = client, targetTransport = transport;
      if (!target || statusPending === target) return;
      statusPending = target;
      try {
        const status = await target.status_() as StatusResult;
        if (target !== client) return;
        set({ engineStatus: status, ...(typeof status.playing === 'boolean' ? { playing: status.playing } : {}) });
        if (targetTransport?.audio) {
          const stats = await targetTransport.audio.stats();
          if (target === client) set({ audioPeak: stats.peak });
        }
      } catch {
        /* engine may be busy; ignore */
      } finally {
        if (statusPending === target) statusPending = null;
      }
    },

    samples: new Map(), importingSample: false, samplerDialog: null, stopAudition: null, serverSamples: null,
    waveDialog: null,
    async importWave(file, target) {
      const session = samples;
      let selection: WaveSelection | null = null;
      const ok = await sendTransaction(async () => {
        const doc = get().document!;
        set({ importingSample: true });
        try {
          const tempo = waveTempo(doc, get().engineStatus?.tempo);
          const source = file ? { info: await session.import(file, doc.nodes), name: file.name, tempo } : undefined;
          const result = waveImport(doc, get().types, target, source);
          selection = result.selection;
          return result.operations;
        } finally { if (session === samples) set({ importingSample: false }); }
      }, file ? 'Import Wave pattern' : 'Add Wave lane');
      return ok ? selection : null;
    },
    openSampler(id) {
      if (id) get().select(id);
      set({ samplerDialog: id });
    },
    async importSample(file, target) {
      const selection = selectionVersion;
      const id = 'id' in target ? target.id : freshId();
      const session = samples;
      const ok = await sendTransaction(async () => {
        const doc = get().document!;
        const previous = doc.nodes.find(n => n.id === id);
        if ('id' in target && previous?.type !== 'sample') throw new Error('Sampler no longer exists.');
        set({ importingSample: true });
        try {
          const info = await session.import(file, doc.nodes);
          const data = assignSample(previous?.data ?? {}, info);
          if ('id' in target) return [{ op: 'node.data', id, data }];
          const creation = nodeCreation(doc, id, 'sample', target.position, target.parent);
          return [{ ...creation, data }];
        } finally { if (session === samples) set({ importingSample: false }); }
      }, 'id' in target ? 'Load WAV into sampler' : 'Add sampler');
      if (ok && selectionVersion === selection && get().document?.nodes.some(n => n.id === id && n.parent === get().currentGroup))
        get().select(id);
    },
    async createNode(type, position, parent = get().currentGroup, portKind = 'signal', edgeId) {
      const id = freshId();
      const selection = selectionVersion;
      if (await sendTransaction(() => {
        const creation = [nodeCreation(get().document!, id, type, position, parent, portKind)];
        return edgeId ? insertOnConnectionOperations(get().document!, get().types, creation, id, edgeId) : creation;
      }, edgeId ? `Insert ${type} into wire` : `Add ${type}`) && selectionVersion === selection) get().select(parent === get().currentGroup ? id : parent);
    },

    async deleteNode(id) {
      await get().deleteSelection([id]);
    },

    async deleteSelection(ids, edgeIds = []) {
      if (await sendTransaction(() => get().document ? deleteOperations(get().document!, ids, edgeIds) : [], 'Delete selection')) {
        get().selectMany(get().selectedIds.filter((id) => get().document?.nodes.some((n) => n.id === id)));
      }
    },

    async groupSelection(ids) {
      const id = freshId();
      const selection = selectionVersion;
      if (await sendTransaction(() => groupOperations(get().document!, ids, get().types, id).operations, 'Group selection') && selectionVersion === selection) get().select(id);
    },
    async ungroup(id) {
      let ids: string[] = [];
      const parent = get().document?.nodes.find((n) => n.id === id)?.parent;
      if (await sendTransaction(() => { const result = ungroupOperations(get().document!, id, get().types); ids = result.ids; return result.operations; }, 'Ungroup')) {
        if (parent) get().navigateToGroup(parent); get().selectMany(ids);
      }
    },
    async moveSelection(ids, parent) {
      if (await sendTransaction(() => moveOperations(get().document!, ids, parent, get().types), 'Move into group')) { get().navigateToGroup(parent); get().selectMany(ids); }
    },
    async exposeParameter(id, portId) { await sendTransaction(() => exposeOperations(get().document!, id, portId, get().types), `Expose ${portId}`); },
    async editGroupPort(id, port, kind, values) { return sendTransaction(() => editPortOperations(get().document!, id, port, kind, values), 'Edit group port'); },
    async reorderPort(id, direction) {
      await sendTransaction(() => {
        const doc = get().document!, node = doc.nodes.find((n) => n.id === id)!;
        const ports = doc.nodes.filter((n) => n.parent === node.parent && n.type === node.type).sort((a, b) => Number(editorMetadata(a).portOrder ?? 0) - Number(editorMetadata(b).portOrder ?? 0) || a.id.localeCompare(b.id));
        const i = ports.findIndex((p) => p.id === id), j = i + direction;
        if (j < 0 || j >= ports.length) return [];
        [ports[i], ports[j]] = [ports[j], ports[i]];
        return ports.map((p, index) => ({ op: 'node.metadata.set', id: p.id, key: EDITOR_METADATA_KEY, value: { ...editorMetadata(p), portOrder: index } }));
      }, 'Reorder group ports');
    },

    async renameNode(id, name) {
      await sendTransaction([{ op: 'node.rename', id, name }], 'Rename node', gesture);
    },

    async connectPorts(from, output, to, input) {
      await sendTransaction(() => {
        const error = connectionError(get().document!, get().types, from, output, to, input);
        if (error) throw new Error(error);
        return [{ op: 'connect', from, output, to, input }];
      }, 'Connect wire');
    },
    async reconnectEdge(id, from, output, to, input) {
      await sendTransaction(() => {
        const error = connectionError(get().document!, get().types, from, output, to, input, id);
        if (error) throw new Error(error);
        return [{ op: 'disconnect', id }, { op: 'connect', id, from, output, to, input }];
      }, 'Reconnect wire');
    },

    async disconnectEdge(id) {
      await sendTransaction([{ op: 'disconnect', id }], 'Disconnect wire');
    },

    async setParameter(nodeId, portId, values) {
      if (!values.length || values.some((v) => !Number.isFinite(v) || Math.abs(v) > 1e9)) {
        reportError('Parameter values must be finite and between -1e9 and 1e9.');
        return;
      }
      const key = JSON.stringify([nodeId, portId]);
      const version = ++parameterVersion;
      parameterVersions.set(key, version);
      await sendTransaction(() => parameterVersions.get(key) === version ? [{ op: 'parameter.set', nodeId, portId, values }] : [], `Change ${portId}`, gesture);
      if (parameterVersions.get(key) === version) parameterVersions.delete(key);
    },

    async setSliderRange(nodeId, portId, range) {
      await sendTransaction(() => {
        if (!validRange(range)) throw new Error('Slider minimum must be below maximum; step must be positive and no larger than the range. Logarithmic scales require a nonnegative minimum.');
        const node = get().document!.nodes.find((n) => n.id === nodeId)!;
        const meta = editorMetadata(node);
        return [{ op: 'node.metadata.set', id: nodeId, key: EDITOR_METADATA_KEY, value: { ...meta, sliders: { ...meta.sliders, [portId]: range } } }];
      });
    },

    async setNodeData(id, data, expectedData, editGesture) {
      return sendTransaction(() => {
        const current = get().document?.nodes.find((n) => n.id === id);
        if (expectedData !== undefined && JSON.stringify(current?.data) !== expectedData) throw new Error('Settings changed elsewhere. Reload before applying this draft.');
        return [{ op: 'node.data', id, data }];
      }, 'Edit node settings', editGesture);
    },
    async setSongInfo(changes, expected) {
      return sendTransaction(() => songInfoOperations(get().document!.data, changes, expected), 'Edit song info');
    },
    async setMixerTarget(id, target) {
      await sendTransaction(() => {
        const node = get().document!.nodes.find((n) => n.id === id)!;
        return [{ op: 'node.data', id, data: { ...node.data, target } }];
      }, 'Change mixer destination');
    },
    async setMixerSend(source, target, amount, tap = 'out') {
      const gestureId = gesture;
      await sendTransaction(() => setMixerSendOperations(get().document!, source, target, amount, tap), 'Adjust aux send', gestureId);
    },
    async reorderMixer(id, direction) {
      await sendTransaction(() => {
        const channels = mixerChannels(get().document!), i = channels.findIndex((n) => n.id === id), j = i + direction;
        if (i < 0 || j < 0 || j >= channels.length) return [];
        [channels[i], channels[j]] = [channels[j], channels[i]];
        return channels.map((n, mixerOrder) => ({ op: 'node.metadata.set', id: n.id, key: EDITOR_METADATA_KEY, value: { ...editorMetadata(n), mixerOrder } }));
      }, 'Reorder mixer channels');
    },

    async persistPosition(id, position) {
      await get().persistPositions([{ id, position }]);
    },

    async persistPositions(items) {
      // One transaction for many moved nodes; metadata-only, so no audio rebuild.
      if (items.length === 0) return;
      await sendTransaction(() => items.flatMap((it) => {
        const node = get().document?.nodes.find((n) => n.id === it.id);
        return node && !positionLocked(node) ? [positionOp(node, it.position)] : [];
      }), 'Move nodes');
    },

    async nudgeSelection(dx, dy, repeat, grid) {
      const ids = new Set(get().selectedIds), group = get().currentGroup;
      if (!repeat) ++gestureCounter;
      await sendTransaction(() => {
        const nodes = get().document!.nodes.filter(n => n.parent === group && ids.has(n.id) && !positionLocked(n));
        if (!nodes.length) return [];
        // Snap the anchor once and preserve relative offsets in a selection.
        const [x, y] = editorMetadata(nodes[0]).position!;
        const moveX = grid && dx ? snap(x + dx) - x : dx;
        const moveY = grid && dy ? snap(y + dy) - y : dy;
        return nodes.map(n => {
          const p = editorMetadata(n).position!;
          return positionOp(n, [p[0] + moveX, p[1] + moveY]);
        });
      }, 'Move nodes', gestureCounter);
    },

    async lockPositions(ids, locked) {
      const selected = new Set(ids), group = get().currentGroup;
      await sendTransaction(() => get().document!.nodes.flatMap(n => {
        if (n.parent !== group || !selected.has(n.id) || positionLocked(n) === locked) return [];
        const value = { ...editorMetadata(n) };
        if (locked) value.positionLocked = true;
        else delete value.positionLocked;
        return [{ op: 'node.metadata.set', id: n.id, key: EDITOR_METADATA_KEY, value }];
      }), locked ? 'Lock position' : 'Unlock position');
    },

    async arrange(group, selection, spacing, heights) {
      let arranged: Rect[] = [];
      const ok = await sendTransaction(() => {
        const doc = get().document!;
        const nodes = doc.nodes.filter(n => n.parent === group && (!selection || selection.includes(n.id)));
        const rects = autoLayout(doc, get().types, group, { selection, spacing, heights });
        arranged = nodes.map(n => rects.get(n.id)!);
        return nodes.flatMap(n => {
          if (positionLocked(n)) return [];
          const { x, y } = rects.get(n.id)!;
          const saved = editorMetadata(n).position;
          return saved?.[0] === x && saved[1] === y ? [] : [positionOp(n, [x, y])];
        });
      }, selection ? 'Auto Layout Selection' : 'Auto Layout');
      return ok ? arranged : [];
    },

    copySelection(nodeIds) {
      const doc = get().document;
      if (!doc) return;
      const copied = copyGraph(doc, nodeIds, get().types);
      if (!copied) { clipboard = null; set({ hasClipboard: false }); return; }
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
      const selection = selectionVersion;
      if (await sendTransaction(() => {
        const positions = copied.nodes.filter((n) => copied.roots.includes(n.id)).map((n) => editorMetadata(n).position!);
        const offset: [number, number] = position
          ? [position[0] - Math.min(...positions.map((p) => p[0])), position[1] - Math.min(...positions.map((p) => p[1]))]
          : [count * 40, count * 40];
        const result = pasteOperations(get().document!, copied, offset, destination);
        ids = result.ids;
        return result.operations;
      }, 'Paste nodes') && selectionVersion === selection) get().selectMany(ids);
    },

    select(id) {
      get().selectMany(id ? [id] : []);
    },

    selectMany(ids) {
      const unique = [...new Set(ids)].filter((id) => id !== 'root' && get().document?.nodes.some((n) => n.id === id && n.parent === get().currentGroup));
      if (unique.length === get().selectedIds.length && unique.every((id, i) => get().selectedIds[i] === id)) return;
      // Editing other nodes or deselecting must not interrupt the keyboard.
      // Ignore repeated canvas selection notifications after focusing a piano.
      const selected = get().document?.nodes.find(n => n.id === unique.at(-1));
      if (selected && ['sequencer', 'midi.input'].includes(selected.type)) get().selectMidiTarget(selected.id);
      selectionVersion++;
      set({ selectedIds: unique, selected: unique.at(-1) ?? null, samplerDialog: null });
    },

    navigateToGroup(id) {
      if (id === get().currentGroup || !groupPath(get().document, id).length) return;
      selectionVersion++;
      set({ currentGroup: id, selectedIds: [], selected: null });
    },
    async play() {
      if (get().recordArmed) { await get().recordPerformance(get().recordingTarget?.nodeId); return; }
      try { if (client && get().connected) { await transport?.audio?.start({ audible: get().audible }); await client.transport_('play'); set({ playing: true }); await get().refreshStatus(); } } catch (error) { reportError(error); }
    },
    async stop() {
      get().stopAudition?.();
      if (get().sequenceBusy) return;
      set({ sequenceBusy: true });
      try {
        const take = get().engineStatus?.sequencing?.take;
        if (client) await client.transport_('stop');
        set({ playing: false });
        if (get().recordArmed) set({ recordArmed: false, recordingTarget: null });
        set({ sequenceBusy: false });
        if (take && ['pending', 'recording', 'finishing'].includes(take.state)) await get().finishRecording(false);
        await get().refreshStatus();
      } catch (error) { reportError(error); }
      finally { set({ sequenceBusy: false }); }
    },
    async panic() {
      get().stopAudition?.();
      try { if (client) await client.transport_('panic'); } catch (error) { reportError(error); }
    },
    async seek(beat) {
      try {
        if (client && get().connected && Number.isFinite(beat)) {
          await client.transport_('seek', { beat: Math.max(0, beat) });
          await get().refreshStatus();
        }
      } catch (error) { reportError(error); }
    },
    async setTempo(bpm) {
      await sendTransaction([{ op: 'parameter.set', nodeId: 'master', portId: 'bpm', values: [bpm] }]);
    },
    async setAudible(value) {
      if (!value) get().stopAudition?.();
      try {
        const target = transport;
        if (!target?.audio || !get().connected) return;
        await target.audio.setAudible(value);
        if (target === transport && get().connected) set({ audible: value, audioActivated: true, lastError: null });
      } catch (error) { reportError(error); }
    },

    async loadDocument(json) {
      let doc: EngineDocument & { operations?: Operation[]; expectedRevision?: string };
      try { doc = JSON.parse(json); if (!doc || typeof doc !== 'object') throw new Error('Expected a patch JSON object.'); }
      catch (error) { reportError(`Cannot load patch: ${error instanceof Error ? error.message : String(error)}`); return false; }
      // A construction batch (has operations) is applied as a transaction;
      // a saved snapshot (has format) is loaded via document.load.
      if (doc.operations) {
        return sendTransaction(doc.operations, 'Import patch', undefined, true);
      } else if (doc.format) {
        return enqueue(async (target) => {
          replacingDocument = true;
          try {
            await samples.restore(doc.nodes, get().document?.nodes);
            const result = await target.loadDocument(doc) as { revision: string };
            await synchronize(target, result.revision);
          } finally { replacingDocument = false; }
          clearHistory(); historyKey = history.key(get().document!);
          savedKey = historyKey; set({ dirty: false });
          recoveryReadFailed = false;
          set({ recoveryDraft: null });
          get().flushRecovery();
        });
      } else {
        reportError('Unrecognized document format. Expected a saved patch or an operations array.');
        return false;
      }
    },

    saveDocument() {
      return JSON.stringify(get().document ?? { format: 1 }, null, 2);
    },
  };
});
