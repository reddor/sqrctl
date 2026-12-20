import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { stable } from '../editor/history';
import { patternError } from '../editor/patterns';
import type { EngineNode } from '../editor/types';

type Draft = Record<string, unknown>;

// One request in flight, with the latest local draft retained while it runs.
// Acknowledgements advance the base, never replace newer edits or local undo.
export function usePatternSync(node: EngineNode | undefined, data: Draft, gesture: number,
  build: (node: EngineNode, draft: Draft) => Draft, reload: (node: EngineNode) => void) {
  const base = useRef(JSON.stringify(node?.data)), saved = useRef(stable(data));
  const latest = useRef({ node, data, gesture, build });
  // Once a drag has reached the engine, finish that same undo entry before
  // sending the next gesture. This includes snapping back on Escape while a
  // request is still in flight or the trailing update is throttled.
  const sent = useRef<{ gesture: number; data: Draft } | null>(null);
  const trailing = useRef<typeof latest.current | null>(null);
  const previous = latest.current;
  if (previous.gesture !== gesture && previous.gesture === sent.current?.gesture && previous.data !== sent.current.data) {
    if (previous.node && !patternError(previous.node.type, previous.data)) trailing.current = previous;
  }
  latest.current = { node, data, gesture, build };
  const flight = useRef<Promise<boolean> | null>(null);
  const [pending, setPending] = useState(false), [error, setError] = useState('');
  const [, refresh] = useState(0);
  const source = JSON.stringify(node?.data), key = stable(data);
  const invalid = node ? patternError(node.type, data) : null;
  const dirty = key !== saved.current, stale = source !== base.current && !pending;
  const connected = useEditor(s => s.connected), armed = useEditor(s => s.recordArmed);
  const take = useEditor(s => s.engineStatus?.sequencing?.take);
  const recording = !!take && ['pending', 'recording', 'finishing'].includes(take.state);
  const acknowledge = (current: EngineNode, draft: Draft) => {
    base.current = JSON.stringify(current.data); saved.current = stable(draft); setError(''); refresh(v => v + 1);
  };
  const accept = (current: EngineNode, draft: Draft) => {
    trailing.current = null; sent.current = null;
    acknowledge(current, draft);
  };
  const flush = (): Promise<boolean> => {
    if (flight.current) return flight.current;
    const run = async () => {
      while (trailing.current || stable(latest.current.data) !== saved.current) {
        const { node: original, data: draft, gesture: editGesture, build: makeData } = trailing.current ?? latest.current;
        trailing.current = null;
        if (stable(draft) === saved.current) continue;
        const state = useEditor.getState();
        const current = state.document?.nodes.find(n => n.id === original?.id && n.incarnation === original.incarnation);
        const activeTake = state.engineStatus?.sequencing?.take;
        const reason = !current ? 'This pattern is no longer available.' : !state.connected ? 'Reconnect to sync these edits.'
          : state.recordArmed || activeTake && ['pending', 'recording', 'finishing'].includes(activeTake.state) ? 'Finish recording to sync these edits.'
          : JSON.stringify(current.data) !== base.current ? 'This node changed elsewhere. Reload its settings before syncing.'
          : patternError(current.type, draft);
        if (reason || !current) { setError(reason ?? 'Could not sync the pattern.'); return false; }
        const next = makeData(current, draft);
        sent.current = { gesture: editGesture, data: draft };
        const ok = await state.setNodeData(current.id, next, base.current, editGesture);
        const committed = useEditor.getState().document?.nodes.find(n => n.id === current.id && n.incarnation === current.incarnation);
        if (!ok || !committed || stable(committed.data) !== stable(next)) {
          setError(useEditor.getState().lastError ?? 'Settings changed while syncing. Your edits are kept here; reload to continue.');
          return false;
        }
        acknowledge(committed, draft);
        if (stable(latest.current.data) !== saved.current) await new Promise(resolve => setTimeout(resolve, 60));
      }
      return true;
    };
    setPending(true); setError('');
    flight.current = run().catch((e: unknown) => { setError(e instanceof Error ? e.message : String(e)); return false; })
      .finally(() => { flight.current = null; setPending(false); });
    return flight.current;
  };
  const flushRef = useRef(flush); flushRef.current = flush;
  useEffect(() => {
    if (node && source !== base.current && !dirty && !flight.current) reload(node);
  }, [source, dirty, pending]);
  useEffect(() => {
    if (!dirty || stale || pending || error || !connected || recording || armed || !node || invalid) return;
    const timer = setTimeout(() => { void flushRef.current(); }, 70);
    return () => clearTimeout(timer);
  }, [dirty, stale, pending, error, connected, recording, armed, invalid]);
  return { dirty, stale, pending, error, flush, accept };
}
