import { describe, it, expect, afterEach } from 'vitest';
import { recordingOperations, type PatternBank, type RecordingTarget } from '../src/editor/sequencing';
import type { EngineDocument, StatusResult } from '../src/editor/types';
import { useEditor } from '../src/editor/store';

const existing = { beat: 0, duration: .5, note: 60, velocity: 80, channel: 0 };
const bank: PatternBank = { patterns: [{ id: 'p', name: 'Melody', length: 4, loop: true, notes: [existing] }], slots: ['p', null, null], clips: [{ id: 'c', pattern: 'p', beat: 8, length: 4 }] };
const doc: EngineDocument = { format: 1, revision: '1', nextId: '3', data: {}, connections: [], nodes: [{ id: 'seq', type: 'sequencer', name: 'Lead', incarnation: '1', parent: 'root', parameters: {}, metadata: {}, data: bank }] };
const target = { nodeId: 'seq', incarnation: '1' };
const take = { id: 'take', state: 'ready', start: 10, end: 15, notes: [{ beat: 4.25, duration: .75, note: 67, velocity: 93, channel: 2 }] };
const result = (destination: RecordingTarget, captured = take) => {
  const operation = recordingOperations(doc, captured, destination)[0];
  if (operation.op !== 'node.data') throw Error('Expected node data');
  return operation.data as PatternBank;
};
const initial = useEditor.getState();
afterEach(() => useEditor.setState(initial));
describe('MIDI recording destinations', () => {
  it('requires insertion or explicit discard before replacing a retained take', async () => {
    useEditor.setState({ document: doc, connected: true, selected: 'seq', workspace: 'patch', playing: false,
      engineStatus: { sequencing: { lanes: {}, take: { id: 'retained', state: 'ready', mode: 'notes', incomplete: false } } } as StatusResult });
    await useEditor.getState().toggleRecord();
    expect(useEditor.getState().recordArmed).toBe(false);
    expect(useEditor.getState().lastError).toContain('retained take');
    useEditor.getState().discardRecording();
    await useEditor.getState().toggleRecord();
    expect(useEditor.getState()).toMatchObject({ committedTake: 'retained', recordArmed: true, playing: false });
  });
  it('overdubs into the selected pattern with loop-relative timing and preserves clips', () => {
    const data = result({ ...target, patternId: 'p' });
    expect(data.patterns).toHaveLength(1);
    expect(data.patterns[0].notes).toEqual([existing, { ...take.notes[0], beat: .25 }]);
    expect(data.slots).toEqual(bank.slots); expect(data.clips).toEqual(bank.clips);
    expect(bank.patterns[0].notes).toEqual([existing]);
  });
  it('puts a new bar-length pattern in exactly the requested empty Live slot', () => {
    const data = result({ ...target, slot: 2 });
    expect(data.slots).toEqual(['p', null, 'take']);
    expect(data.patterns[1]).toMatchObject({ id: 'take', length: 8, loop: true, notes: take.notes });
    expect(data.clips).toEqual(bank.clips);
  });
  it('places an Arrange take on the recording bar, without changing any Live slots', () => {
    const data = result({ ...target, arrange: true }, { ...take, start: .00003, end: 8.00003000001 });
    expect(data.patterns[1]).toMatchObject({ id: 'take', length: 8, notes: take.notes });
    expect(data.clips[0]).toMatchObject({ pattern: 'take', beat: 0, length: 8, loop: true });
    expect(data.clips[1]).toEqual(bank.clips[0]);
    expect(data.slots).toEqual(bank.slots);
  });
  it('finds a free bar for the entire recorded clip without overwriting existing clips', () => {
    const data = result({ ...target, arrange: true }, { ...take, start: 4, end: 9 });
    expect(data.clips[0]).toEqual(bank.clips[0]);
    expect(data.clips[1]).toMatchObject({ pattern: 'take', beat: 12, length: 8 });
    expect(bank.clips).toHaveLength(1);
    expect(recordingOperations(doc, { ...take, notes: [] }, { ...target, arrange: true })).toEqual([]);
  });
  it('retains takes if the destination was replaced or occupied, and ignores empty takes', () => {
    expect(() => result({ ...target, incarnation: '2' })).toThrow('replaced');
    expect(() => result({ ...target, slot: 0 })).toThrow('no longer empty');
    expect(() => result({ ...target, patternId: 'gone' })).toThrow('removed');
    expect(recordingOperations(doc, { ...take, notes: [] }, { ...target, slot: 1 })).toEqual([]);
  });
  it('arms and disarms the selected pattern without starting playback or changing its content', async () => {
    useEditor.setState({ document: doc, connected: true, selected: 'seq', workspace: 'patch', playing: false });
    await useEditor.getState().toggleRecord();
    expect(useEditor.getState()).toMatchObject({ recordArmed: true, playing: false, recordingTarget: { ...target, patternId: 'p' }, document: doc });
    await useEditor.getState().toggleRecord();
    expect(useEditor.getState()).toMatchObject({ recordArmed: false, playing: false, recordingTarget: null });
  });
  it('arms arrangement capture in Live, even when a MIDI lane is selected', async () => {
    useEditor.setState({ document: doc, connected: true, selected: 'seq', midiTarget: 'seq', workspace: 'live', playing: false });
    await useEditor.getState().toggleRecord();
    expect(useEditor.getState()).toMatchObject({ recordArmed: true, playing: false, recordingTarget: null });
  });
  it('arms a new timeline pattern on the selected MIDI lane in Arrange and pins that destination', async () => {
    useEditor.setState({ document: doc, connected: true, midiTarget: 'seq', workspace: 'arrange', playing: false });
    await useEditor.getState().toggleRecord();
    useEditor.getState().setWorkspace('live');
    expect(useEditor.getState()).toMatchObject({ recordArmed: true, playing: false, recordingTarget: { ...target, arrange: true } });
    await useEditor.getState().toggleRecord();
    expect(useEditor.getState().recordingTarget).toBeNull();
  });
});
