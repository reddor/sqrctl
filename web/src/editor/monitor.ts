import { useEffect } from 'react';
import { create } from 'zustand';
import { useEditor } from './store';
import { emptyMidiHistory, updateMidiHistory, type MidiCapture, type MidiHistory } from './midiWaterfall';

export interface ConnectionReading {
  id: string; kind: 'signal' | 'midi'; available: boolean; ready: boolean; channels: number; voice: boolean;
  peak: number; rms: number; value: number; events: number; message: number;
  peaks?: number[]; rmsChannels?: number[]; clips?: number;
}
export interface ConnectionScope { id: string; sampleRate: number; samples: number[][] }
export interface MonitorResponse { available: boolean; reason?: string; frame?: string; limited?: boolean; edges?: ConnectionReading[]; scope?: ConnectionScope | null; midi?: MidiCapture | null }
interface MonitorState {
  readings: Record<string, ConnectionReading & { active: boolean }>;
  scope: ConnectionScope | null; reason: string; limited: boolean; running: boolean;
  graphIds: string[]; mixerIds: string[];
  midi: MidiHistory | null;
}
export const useConnectionMonitor = create<MonitorState>(() => ({ readings: {}, scope: null, midi: null, reason: '', limited: false, running: false, graphIds: [], mixerIds: [] }));

// The graph contributes its visible wires, but does not own the shared poller.
export function useGraphConnections(ids: string[]) {
  const key = ids.join('\n');
  useEffect(() => {
    useConnectionMonitor.setState({ graphIds: key ? key.split('\n') : [] });
    return () => { useConnectionMonitor.setState({ graphIds: [] }); };
  }, [key]);
}

// Separate from the document store: samples never rebuild the graph or enter history.
// Mount once at app level so mixer meters keep running in Arrange and Live.
export function useLiveConnections() {
  const connected = useEditor((s) => s.connected), transport = useEditor((s) => s.transportKind);
  const selected = useEditor((s) => s.selectedConnection);
  const ids = useConnectionMonitor((s) => s.graphIds);
  const mixerIds = useConnectionMonitor((s) => s.mixerIds);
  const key = ids.join('\n'), mixerKey = mixerIds.join('\n');
  useEffect(() => {
    let closed = false, timer: ReturnType<typeof setTimeout>;
    let frame: string | undefined, advanced = 0;
    const events = new Map<string, { count: number; time: number }>();
    let midi = emptyMidiHistory();
    useConnectionMonitor.setState({ readings: {}, scope: null, midi: null, reason: '', running: false, limited: ids.length + mixerIds.length > 256 });
    const poll = async () => {
      let delay = 80;
      try {
        if (globalThis.document.visibilityState === 'hidden') return;
        const requested = [...new Set([...(selected ? [selected] : []), ...mixerIds, ...ids])];
        const edges = requested.slice(0, 256);
        const result = await useEditor.getState().readConnections(edges, selected ?? '');
        if (closed) return;
        const now = performance.now();
        if (result.frame !== frame) { frame = result.frame; advanced = now; }
        const running = result.available && !!Number(frame) && now - advanced < 400;
        const readings: MonitorState['readings'] = {};
        for (const edge of result.edges ?? []) {
          const previous = events.get(edge.id);
          const time = edge.events > 0 && edge.events !== previous?.count ? now : previous?.time ?? -Infinity;
          events.set(edge.id, { count: edge.events, time });
          readings[edge.id] = { ...edge, active: running && edge.available && edge.ready && (edge.kind === 'midi' ? now - time < 240 : edge.peak > 1e-5) };
        }
        if (result.midi?.id === selected) midi = updateMidiHistory(midi, result.midi);
        else midi = emptyMidiHistory();
        useConnectionMonitor.setState({ readings, scope: running ? result.scope ?? null : null, midi: result.midi?.id === selected ? midi : null, running,
          reason: result.available ? '' : result.reason ?? 'Monitoring is unavailable on this engine.', limited: !!result.limited || requested.length > 256 });
        if (!result.available) delay = 2000;
      } catch (error) {
        midi = emptyMidiHistory();
        if (!closed) useConnectionMonitor.setState({ readings: {}, scope: null, midi: null, running: false, reason: error instanceof Error ? error.message : 'Monitoring is unavailable.' });
        delay = 2000;
      } finally { if (!closed) timer = setTimeout(() => void poll(), delay); }
    };
    if (connected && (ids.length || mixerIds.length)) void poll();
    return () => { closed = true; clearTimeout(timer); };
  }, [connected, transport, key, mixerKey, selected]);
}
