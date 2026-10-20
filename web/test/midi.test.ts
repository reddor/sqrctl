import { describe, it, expect, vi } from 'vitest';
import { MidiDevices, packMidi, midiBytes, type MidiDevice } from '../src/core/midi';
import { editSliderValues } from '../src/editor/parameters';
import type { SqrctlClient } from '../src/core/client';
import type { EngineDocument } from '../src/editor/types';

function fixture() {
  const input = Object.assign(new EventTarget(), { id: 'in', name: 'Keyboard', type: 'input', state: 'connected', open: vi.fn(async () => {}), close: vi.fn(async () => {}) });
  const output = Object.assign(new EventTarget(), { id: 'out', name: 'Synth', type: 'output', state: 'connected', open: vi.fn(async () => {}), close: vi.fn(async () => {}), send: vi.fn(), clear: vi.fn() });
  const access = { inputs: new Map([['in', input]]), outputs: new Map([['out', output]]), onstatechange: null as null | (() => void) };
  vi.stubGlobal('navigator', { requestMIDIAccess: vi.fn(async () => access) });
  const client = { request: vi.fn(async () => ({ owner: 'page' })), sendMidi: vi.fn(async () => {}) };
  const error = vi.fn();
  const midi = new MidiDevices(client as unknown as SqrctlClient, vi.fn(), error);
  const device = (direction: 'input' | 'output'): MidiDevice => ({ id: direction === 'input' ? 'in' : 'out', name: direction, direction, provider: 'browser' });
  return { midi, input, output, access, client, error, device };
}
describe('MIDI devices', () => {
  it('opens a separate control port, consumes mapped keys, and never plays control notes', async () => {
    const { client, input, access } = fixture();
    const controlPort = Object.assign(new EventTarget(), { id: 'control', name: 'MPK mini IV Software Control Port', type: 'input', state: 'connected', open: vi.fn(async () => {}), close: vi.fn(async () => {}) });
    access.inputs.set('control', controlPort);
    const notes = vi.fn(), controls = vi.fn((_data: number, source: string) => source === 'performance');
    const midi = new MidiDevices(client as unknown as SqrctlClient, vi.fn(), vi.fn(), notes, controls);
    await midi.enable(); await midi.setMaster('in'); await midi.setController('control');
    const send = (port: EventTarget, bytes: number[]) => port.dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array(bytes) }));
    send(controlPort, [0x90, 76, 127]);
    expect(controls).toHaveBeenLastCalledWith(0x7f4c90, 'control');
    expect(notes).not.toHaveBeenCalled();
    send(input, [0xb0, 24, 127]); expect(notes).not.toHaveBeenCalled();
    controls.mockReturnValue(false);
    send(input, [0x90, 60, 100]); expect(notes).toHaveBeenLastCalledWith(0x643c90);
    await expect(midi.bind('keys', '1', { id: 'control', name: '', provider: 'browser', direction: 'input' }, false)).rejects.toThrow('MIDI control input');
    await expect(midi.setMaster('control')).rejects.toThrow('control input');
    await expect(midi.setController('in')).rejects.toThrow('already used');
    controlPort.state = 'disconnected'; access.onstatechange!();
    expect(midi.controllerId).toBeNull(); expect(midi.masterId).toBe('in');
    const count = controls.mock.calls.length;
    send(controlPort, [0x90, 76, 127]); expect(controls).toHaveBeenCalledTimes(count);
    midi.close();
  });
  it('serializes port selection and drops an open that completes after close', async () => {
    const { client, input, access } = fixture();
    let finish!: () => void;
    input.open.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    const midi = new MidiDevices(client as unknown as SqrctlClient, vi.fn(), vi.fn());
    await midi.enable();
    const first = midi.setMaster('in');
    const second = midi.setController('in');
    await Promise.resolve(); finish(); await first;
    await expect(second).rejects.toThrow('already used');
    await midi.setMaster(null);
    const pending = midi.setController('in');
    await Promise.resolve(); midi.close(); finish(); await pending;
    expect(midi.controllerId).toBeNull(); expect(midi.masterId).toBeNull();
    expect(access.onstatechange).toBeNull();
  });
  it('uses a master keyboard without a node binding and releases it on unplug', async () => {
    const { client, access, input, device } = fixture();
    const control = vi.fn(), changed = vi.fn();
    const midi = new MidiDevices(client as unknown as SqrctlClient, changed, vi.fn(), control);
    await midi.enable(); await midi.setMaster('in');
    expect(midi.masterId).toBe('in');
    input.dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array([0x92, 64, 85]) }));
    expect(control).toHaveBeenLastCalledWith(0x554092);
    expect(client.request).not.toHaveBeenCalled();
    await expect(midi.bind('keys', '1', device('input'), false)).rejects.toThrow('master keyboard');
    input.state = 'disconnected'; access.onstatechange!();
    expect(control).toHaveBeenLastCalledWith(null);
    expect(midi.masterId).toBeNull();
    const count = control.mock.calls.length;
    input.dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array([0x90, 60, 100]) }));
    expect(control).toHaveBeenCalledTimes(count);
  });
  it('keeps node input assignments exclusive and closes the master listener', async () => {
    const { midi, input, device } = fixture();
    await midi.enable(); await midi.bind('keys', '1', device('input'), false);
    await expect(midi.setMaster('in')).rejects.toThrow('Release this keyboard');
    await midi.release('keys'); await midi.setMaster('in');
    midi.close(); expect(midi.masterId).toBeNull(); expect(input.close).toHaveBeenCalled();
  });
  it('validates short messages and preserves their actual output length', () => {
    for (const bytes of [[0x90, 60, 100], [0xc0, 7], [0xd0, 24], [0xf8], [0xf2, 1, 2]]) {
      expect(midiBytes(packMidi(new Uint8Array(bytes))!)).toEqual(bytes);
    }
    for (const bytes of [[60, 100], [0x90, 60], [0x90, 255, 20], [0xf0, 1, 0xf7], [0xf4]]) expect(packMidi(new Uint8Array(bytes))).toBeUndefined();
  });
  it('forwards browser input only while bound and releases on unplug', async () => {
    const { midi, input, access, client, device } = fixture();
    await midi.enable(); await midi.bind('keys', '1', device('input'), false);
    const event = () => Object.assign(new Event('midimessage'), { data: new Uint8Array([0x90, 60, 100]) });
    input.dispatchEvent(event()); await Promise.resolve();
    expect(client.sendMidi).toHaveBeenCalledWith('keys', '1', [{ data: 0x643c90 }]);
    input.state = 'disconnected'; access.onstatechange!();
    input.dispatchEvent(event());
    expect(client.sendMidi).toHaveBeenCalledTimes(1);
    expect(client.request).toHaveBeenLastCalledWith('device.unregister', { nodeId: 'keys' });
    expect(midi.ownedNodes).toEqual([]);
  });
  it('sends output, panics on release, and ignores a deleted or recreated endpoint', async () => {
    const { midi, output, device } = fixture();
    await midi.enable(); await midi.bind('out', '1', device('output'), false);
    midi.event({ v: 1, kind: 'event', event: 'midi.output', nodeId: 'out', data: 0x07c0 });
    expect(output.send).toHaveBeenLastCalledWith([0xc0, 7]);
    midi.reconcile({ nodes: [{ id: 'out', incarnation: '2', data: { available: true, owner: 'page', deviceKey: 'browser:output:out' } }] } as unknown as EngineDocument);
    expect(output.clear).toHaveBeenCalled(); expect(output.close).toHaveBeenCalled();
    const count = output.send.mock.calls.length;
    midi.event({ v: 1, kind: 'event', event: 'midi.output', nodeId: 'out', data: 0x07c0 });
    expect(output.send).toHaveBeenCalledTimes(count);
  });
  it('retains the working input on a failed replacement and closes after takeover', async () => {
    const { midi, client, input, device } = fixture();
    await midi.enable(); await midi.bind('keys', '1', device('input'), false);
    client.request.mockRejectedValueOnce(new Error('Device belongs to another session'));
    await expect(midi.bind('keys', '1', device('input'), false)).rejects.toThrow('another session');
    expect(midi.ownedNodes).toEqual(['keys']); expect(input.close).not.toHaveBeenCalled();
    midi.event({ v: 1, kind: 'event', event: 'device.released', nodeId: 'keys' });
    expect(input.close).toHaveBeenCalled(); expect(midi.ownedNodes).toEqual([]);
  });
  it('does not open devices after the connection closes during permission request', async () => {
    const { midi, device, input } = fixture();
    const pending = midi.enable(); midi.close(); await pending;
    await expect(midi.bind('keys', '1', device('input'), false)).rejects.toThrow('connection changed');
    expect(input.open).not.toHaveBeenCalled();
  });
});
describe('stereo parameter gestures', () => {
  const range = { min: -10, max: 10, step: 'any' as const };
  it('duplicates mono before changing only the selected side', () => {
    expect(editSliderValues([1], 2, 0, true, false, range)).toEqual([2, 1]);
    expect(editSliderValues([1], 2, 0, false, true, range)).toEqual([1, 2]);
  });
  it('moves both channels without losing their offset, including a right-side drag', () => {
    expect(editSliderValues([1, 3], 2, 0, false, false, range)).toEqual([2, 4]);
    expect(editSliderValues([1, 3], 2, 1, false, false, range)).toEqual([0, 2]);
  });
  it('collapses to the left value, clamps linked motion and preserves wider channel vectors', () => {
    expect(editSliderValues([1, 3], 8, 0, true, true, range)).toEqual([1]);
    expect(editSliderValues([1, 3], 10, 0, false, false, range)).toEqual([10, 10]);
    expect(editSliderValues([1, 3, 5], 2, 1, true, false, range)).toEqual([1, 2, 5]);
  });
});
