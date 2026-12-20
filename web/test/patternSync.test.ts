// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditor } from '../src/editor/store';
import { usePatternDraft } from '../src/ui/usePatternDraft';
import { usePatternSync } from '../src/ui/usePatternSync';
import type { EngineDocument, EngineNode } from '../src/editor/types';

let root: Root, history: ReturnType<typeof usePatternDraft>, sync: ReturnType<typeof usePatternSync>;
const initial = useEditor.getState();
const data = { length: 4, notes: [{ beat: 0, duration: 1, note: 60, velocity: 100, channel: 0 }] };
let requests: { data: Record<string, unknown>; finish: () => void; gesture?: number }[];
function Harness() {
  const node = useEditor(s => s.document!.nodes[0]);
  history = usePatternDraft(() => node.data);
  sync = usePatternSync(node, history.data, history.gesture, (_, draft) => draft, current => {
    history.reset(current.data); sync.accept(current, current.data);
  });
  return null;
}
const change = (length: number) => act(() => history.change({ ...data, length }));
const advance = (ms = 70) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const finish = (index: number) => act(async () => { requests[index].finish(); });
beforeEach(() => {
  vi.useFakeTimers(); requests = [];
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node: EngineNode = { id: 'seq', incarnation: '1', type: 'sequencer', parent: 'root', name: '', metadata: {}, parameters: {}, data };
  const document: EngineDocument = { nodes: [node], connections: [], data: {}, revision: '0', nextId: '1', format: 1 };
  useEditor.setState({ document, connected: true, recordArmed: false, engineStatus: null, setNodeData: async (_, next, expected, gesture) => new Promise(resolve => {
    expect(expected).toBe(JSON.stringify(useEditor.getState().document!.nodes[0].data));
    requests.push({ data: next, gesture, finish: () => {
      const current = useEditor.getState().document!;
      useEditor.setState({ document: { ...current, nodes: [{ ...current.nodes[0], data: next }] } });
      resolve(true);
    } });
  }) });
  root = createRoot(window.document.createElement('div'));
  act(() => root.render(createElement(Harness)));
});
afterEach(() => { act(() => root.unmount()); useEditor.setState(initial, true); vi.useRealTimers(); });

describe('live pattern synchronization', () => {
  it('coalesces edits, stays editable during a request and flushes the newest draft without losing undo', async () => {
    act(() => history.begin());
    change(5); await advance(30); change(6); await advance(40);
    expect(requests).toHaveLength(1); expect(requests[0].data.length).toBe(6);
    change(8); expect(history.data.length).toBe(8);
    await finish(0);
    expect(history.data.length).toBe(8); expect(sync.stale).toBe(false);
    await advance(60);
    expect(requests).toHaveLength(2); expect(requests[1].data.length).toBe(8);
    expect(requests[1].gesture).toBe(requests[0].gesture);
    await finish(1); act(() => history.end());
    expect(sync.dirty).toBe(false);
    act(() => history.undo()); expect(history.data.length).toBe(4);
    await advance(); await finish(2);
    expect(useEditor.getState().document!.nodes[0].data.length).toBe(4);
    act(() => history.redo()); expect(history.data.length).toBe(8);
  });
  it('flush waits for edits made during a slow save before allowing navigation', async () => {
    change(5); await advance(); change(9);
    let done = false;
    void sync.flush().then(ok => { done = ok; });
    await finish(0); expect(done).toBe(false);
    await advance(60); await finish(1);
    expect(done).toBe(true); expect(sync.dirty).toBe(false);
  });
  it('finishes a canceled drag before saving an immediate second drag', async () => {
    act(() => history.begin());
    change(6); await advance();
    change(4); act(() => history.end());
    act(() => history.begin()); change(7);
    await finish(0); await advance(60);
    expect(requests[1].data.length).toBe(4);
    expect(requests[1].gesture).toBe(requests[0].gesture);
    await finish(1); await advance(60);
    expect(requests[2].data.length).toBe(7);
    expect(requests[2].gesture).not.toBe(requests[0].gesture);
    await finish(2); act(() => history.end());
    act(() => history.undo()); expect(history.data.length).toBe(4);
  });
  it('retains conflicting or disconnected drafts and adopts external edits only when clean', async () => {
    const external = (length: number) => act(() => {
      const current = useEditor.getState().document!;
      useEditor.setState({ document: { ...current, nodes: [{ ...current.nodes[0], data: { ...data, length } }] } });
    });
    external(7); expect(history.data.length).toBe(7);
    change(8); external(9);
    await advance(); expect(requests).toHaveLength(0);
    await act(async () => { expect(await sync.flush()).toBe(false); });
    expect(history.data.length).toBe(8); expect(sync.error).toMatch(/elsewhere/);
  });
  it('does not send invalid notes and recovers when they are corrected', async () => {
    change(0); await advance(); expect(requests).toHaveLength(0);
    change(2); await advance(); expect(requests).toHaveLength(1);
    await finish(0); expect(sync.dirty).toBe(false);
  });
});
