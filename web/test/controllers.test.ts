import { describe, expect, it } from 'vitest';
import { controllerDelta, detectController, learnController, matchesController, parseControllerBindings, replaceControllerBinding } from '../src/core/controllers';
import { packMidi } from '../src/core/midi';
import { controllerParameters, controllerParameterValues } from '../src/editor/controllerParameters';
import type { EngineDocument, EngineNode, NodeTypeDescriptor } from '../src/editor/types';

const packed = (...bytes: number[]) => packMidi(new Uint8Array(bytes))!;

describe('controller profiles and mapping', () => {
  it('recognizes MPK IV ports without classifying older models or other vendors as AKAI', () => {
    for (const name of ['MPK mini IV MIDI Port', 'AKAI MPK Mini 4', 'mpk-mini-mk4']) expect(detectController({ name }).id).toBe('akai-mpk-mini-iv');
    for (const name of ['MPK mini III', 'MPK mini Play', 'MPK mini Plus', 'Arturia MiniLab 3']) expect(detectController({ name }).id).toBe('generic');
    const profile = detectController({ name: 'MPK mini IV' });
    for (const name of ['MPK mini IV DAW Port', 'MPK mini IV Software Control Port']) expect(profile.portRole({ name })).toBe('control');
    for (const name of ['MPK mini IV Plugin Port', 'MPK mini IV DIN Port', 'MIDIIN2 (MPK mini IV)']) expect(profile.portRole({ name })).toBe('auxiliary');
    expect(profile.portRole({ name: 'MPK mini IV MIDI Port' })).toBe('performance');
  });
  it('learns transport presses, consumes both note-off encodings, and distinguishes port and channel', () => {
    const binding = learnController('playStop', 'control', packed(0x92, 76, 127))!;
    expect(binding).toMatchObject({ kind: 'note', number: 76, channel: 2 });
    for (const data of [packed(0x92, 76, 0), packed(0x82, 76, 64)]) expect(matchesController(binding, 'control', data)).toBe(true);
    expect(matchesController(binding, 'performance', packed(0x92, 76, 127))).toBe(false);
    expect(matchesController(binding, 'control', packed(0x91, 76, 127))).toBe(false);
    expect(matchesController(binding, 'control', packed(0xb2, 76, 127))).toBe(false);
    for (const data of [packed(0x82, 76, 127), packed(0x92, 76, 0), packed(0xb2, 76, 0), packed(0xf8)]) expect(learnController('playStop', 'control', data)).toBeUndefined();
  });
  it('accepts CC zero when learning knobs but not notes, pressure, clock, or channel-mode messages', () => {
    expect(learnController('knob1', 'performance', packed(0xb3, 24, 0))).toMatchObject({ kind: 'cc', number: 24, channel: 3 });
    for (const data of [packed(0x90, 60, 127), packed(0xd0, 127), packed(0xf8), packed(0xb0, 123, 0)]) expect(learnController('knob1', 'performance', data)).toBeUndefined();
  });
  it('reassigns conflicting controls and validates saved mappings', () => {
    const first = learnController('knob1', 'performance', packed(0xb0, 24, 0))!;
    const second = { ...first, target: 'knob2' as const };
    expect(replaceControllerBinding([first], second)).toEqual([second]);
    const stored = [first, second, { ...first, channel: 16 }, { ...first, mode: '__proto__' }, { ...first, number: 256 }, { ...first, target: 'knob9' }, null];
    expect(parseControllerBindings(JSON.stringify(stored))).toEqual([second]);
    for (const json of ['{', '{}', 'null', null]) expect(parseControllerBindings(json)).toEqual([]);
  });
  it('decodes each explicitly selected relative convention including neutral and acceleration', () => {
    for (const [mode, up, down, neutral] of [
      ['relative-twos-complement', 1, 127, 0], ['relative-offset', 65, 63, 64], ['relative-sign', 1, 65, 64],
    ] as const) {
      expect(controllerDelta(up, mode)).toBe(1);
      expect(controllerDelta(down, mode)).toBe(-1);
      expect(controllerDelta(neutral, mode)).toBe(0);
    }
    expect(controllerDelta(125, 'relative-twos-complement')).toBe(-3);
  });
});

describe('controller parameters', () => {
  const node: EngineNode = { id: 'filter', type: 'filter', parent: 'root', incarnation: '1', name: '', metadata: {}, data: {}, parameters: {} };
  const port = { id: 'cutoff', kind: 'signal' as const, default: [1000] };
  it('uses curved slider ranges and preserves stereo offsets', () => {
    expect(controllerParameterValues(node, port, [1000], 0, 'absolute')).toEqual([0]);
    expect(controllerParameterValues(node, port, [1000], 127, 'absolute')).toEqual([20000]);
    const middle = controllerParameterValues(node, port, [1000, 1100], 64, 'absolute');
    expect(middle[0]).toBeGreaterThan(500); expect(middle[0]).toBeLessThan(1000);
    expect(middle[1] - middle[0]).toBeCloseTo(100);
  });
  it('moves coarse ranges on each encoder tick and clamps endpoints', () => {
    const notes = { ...node, type: 'midi.note' }, pitch = { ...port, id: 'note' };
    expect(controllerParameterValues(notes, pitch, [60], 1, 'relative-twos-complement')).toEqual([61]);
    expect(controllerParameterValues(notes, pitch, [0], 127, 'relative-twos-complement')).toEqual([0]);
    expect(controllerParameterValues(notes, pitch, [127], 1, 'relative-twos-complement')).toEqual([127]);
    expect(controllerParameterValues(notes, pitch, [60], 0, 'relative-twos-complement')).toEqual([60]);
  });
  it('resolves selected parameters, excluding MIDI and audio input while keeping wired slots stable', () => {
    const types = new Map<string, NodeTypeDescriptor>([['filter', { type: 'filter', version: 1, inputs: [{ ...port, id: 'in' }, { id: 'midi', kind: 'midi' }, port], outputs: [] }]]);
    const document: EngineDocument = { format: 1, revision: '1', nextId: '3', data: {}, nodes: [node], connections: [{ id: 'wire', from: 'lfo', output: 'out', to: node.id, input: port.id }] };
    expect(controllerParameters(document, node.id, types)).toEqual([{ node, port, connected: true }]);
    expect(controllerParameters(document, 'deleted', types)).toEqual([]);
  });
});
