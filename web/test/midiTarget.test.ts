import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditor } from '../src/editor/store';
import type { EngineDocument, EngineNode } from '../src/editor/types';

const node = (id: string, type: string, parent = 'root'): EngineNode => ({
  id, type, parent, incarnation: id, name: id, parameters: {}, metadata: {}, data: {},
});
const document: EngineDocument = {
  format: 1, revision: '1', nextId: '10', data: {}, connections: [],
  nodes: [node('root', 'group', ''), node('keys', 'midi.input'), node('other-keys', 'midi.input'),
    node('seq', 'sequencer'), node('motion', 'automation'), node('gain', 'gain'),
    node('synth', 'instrument'), node('osc', 'oscillator', 'synth')],
};
const initial = useEditor.getState();
const send = vi.fn(async (_data: number | null) => {});

beforeEach(() => {
  send.mockClear();
  useEditor.setState({ ...initial, document, connected: true, masterMidiId: 'keyboard', midiTarget: 'keys', sendControlMidi: send });
});
afterEach(() => useEditor.setState(initial));

describe('master MIDI destination', () => {
  it('keeps the destination and held notes while selecting controls or clearing selection', () => {
    for (const selection of [['gain'], [], ['keys', 'gain'], ['gain', 'synth']]) {
      useEditor.getState().selectMany(selection);
      expect(useEditor.getState().midiTarget).toBe('keys');
      expect(useEditor.getState().selectedIds).toEqual(selection);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the destination when navigating into an instrument and between workspaces', () => {
    useEditor.getState().navigateToGroup('synth');
    useEditor.getState().select('osc');
    for (const view of ['arrange', 'live', 'patch'] as const) useEditor.getState().setWorkspace(view);
    useEditor.getState().navigateToGroup('root');
    expect(useEditor.getState()).toMatchObject({ midiTarget: 'keys', selected: null, currentGroup: 'root' });
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the destination while opening and closing automation', () => {
    useEditor.getState().openPattern('motion');
    expect(useEditor.getState()).toMatchObject({ midiTarget: 'keys', patternNode: 'motion' });
    useEditor.getState().closePattern();
    expect(useEditor.getState().midiTarget).toBe('keys');
    expect(send).not.toHaveBeenCalled();
  });

  it('switches to newly selected MIDI inputs and sequencers, then stays there', () => {
    for (const id of ['other-keys', 'seq', 'keys']) {
      useEditor.getState().select(id);
      expect(useEditor.getState().midiTarget).toBe(id);
      useEditor.getState().select('gain');
      expect(useEditor.getState().midiTarget).toBe(id);
    }
    expect(send.mock.calls).toEqual([[null], [null], [null]]);
  });

  it('does not steal piano focus back on repeated canvas selection notifications', () => {
    useEditor.getState().select('seq');
    useEditor.getState().selectMidiTarget('keys');
    send.mockClear();
    useEditor.getState().selectMany(['seq']);
    expect(useEditor.getState()).toMatchObject({ selected: 'seq', midiTarget: 'keys' });
    expect(send).not.toHaveBeenCalled();
  });

  it('ignores non-MIDI Live lanes and stale destinations without releasing notes', () => {
    for (const id of ['motion', 'gain', 'missing']) useEditor.getState().selectMidiTarget(id);
    expect(useEditor.getState().midiTarget).toBe('keys');
    expect(send).not.toHaveBeenCalled();
  });

  it('switches to a sequencer opened outside the current canvas', () => {
    useEditor.getState().navigateToGroup('synth');
    useEditor.getState().openPattern('seq');
    expect(useEditor.getState()).toMatchObject({ midiTarget: 'seq', patternNode: 'seq', currentGroup: 'synth' });
    expect(send.mock.calls).toEqual([[null]]);
  });

  it('releases the previous destination only when explicitly switching or clearing it', () => {
    useEditor.getState().selectMidiTarget('keys');
    expect(send).not.toHaveBeenCalled();
    useEditor.getState().selectMidiTarget('seq');
    expect(useEditor.getState().midiTarget).toBe('seq');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith(null);
    useEditor.getState().selectMidiTarget(null);
    expect(useEditor.getState().midiTarget).toBeNull();
    expect(send).toHaveBeenCalledTimes(2);
  });
});
