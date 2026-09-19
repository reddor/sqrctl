import { describe, expect, it } from 'vitest';
import { initialNodeData } from '../src/editor/factories';
import { descriptorFor } from '../src/editor/ports';
import { categoryOf } from '../src/ui/nodeColors';
import { sliderRange } from '../src/editor/parameters';
import type { EngineDocument, EngineNode } from '../src/editor/types';

const node = (id: string, type: string, parent: string, data = {}): EngineNode => ({ id, type, parent, data, incarnation: id, parameters: {}, metadata: {}, name: '' });
const fixture = (): EngineDocument => ({ format: 1, revision: '1', nextId: '10', data: {}, connections: [], nodes: [node('root', 'group', ''), node('group', 'group', 'root'), node('instrument', 'instrument', 'root')] });

describe('MIDI building blocks', () => {
  it('uses MIDI integer ranges and positive beat durations for generator controls', () => {
    const generator = node('generator', 'midi.note', 'root');
    for (const id of ['note', 'velocity']) expect(sliderRange(generator, { id, kind: 'signal' })).toEqual({ min: 0, max: 127, step: 1 });
    expect(sliderRange(node('arp', 'midi.arpeggiator', 'root'), { id: 'rate', kind: 'signal' })).toMatchObject({ min: 1 / 64, max: 64, scale: 'logarithmic' });
  });
  it('creates MIDI group ports with unique IDs and exposes their types at both boundaries', () => {
    const doc = fixture();
    doc.nodes.push(node('input', 'group.input', 'group', initialNodeData('group.input', doc, 'group', 'midi')));
    doc.nodes.push(node('output', 'group.output', 'group', initialNodeData('group.output', doc, 'group', 'midi')));
    expect(initialNodeData('group.input', doc, 'group', 'midi')).toEqual({ port: 'midi-input-2', kind: 'midi' });
    const group = descriptorFor(doc, doc.nodes[1], new Map())!;
    expect(group.inputs[0]).toMatchObject({ id: 'midi-input-1', kind: 'midi' });
    expect(group.outputs[0]).toMatchObject({ id: 'midi-output-1', kind: 'midi' });
    expect(descriptorFor(doc, doc.nodes[3], new Map())!.outputs[0].kind).toBe('midi');
    expect(descriptorFor(doc, doc.nodes[4], new Map())!.inputs[0].kind).toBe('midi');
    expect(initialNodeData('group.input', doc, 'group')).toEqual({ port: 'input-1', kind: 'signal' });
  });
  it('places generators outside voice scopes and categorizes all MIDI processors', () => {
    const doc = fixture();
    doc.nodes.push(node('nested', 'group', 'instrument'));
    for (const type of ['midi.note', 'midi.arpeggiator']) {
      expect(() => initialNodeData(type, doc, 'nested')).toThrow(/outside the instrument/);
      expect(() => initialNodeData(type, doc, 'group')).not.toThrow();
    }
    for (const type of ['midi.note', 'midi.arpeggiator', 'midi.chord', 'midi.to_float']) expect(categoryOf(type).name).toBe('MIDI');
  });
});
