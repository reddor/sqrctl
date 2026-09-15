import { describe, expect, it } from 'vitest';
import { copyGraph, pasteOperations, groupingError, selectionRoots } from '../src/editor/actions';
import { initialNodeData } from '../src/editor/factories';
import { moveError } from '../src/editor/groupEditing';
import { mixerAuxBuses, mixerName, mixerPath, setMixerSendOperations } from '../src/editor/mixer';
import type { EngineDocument, EngineNode } from '../src/editor/types';

const node = (id: string, type: string, parent = 'root', name = '', data = {}, parameters = {}): EngineNode => ({ id, type, parent, name, data, incarnation: '1', metadata: {}, parameters });
const fixture = (): EngineDocument => ({ format: 1, revision: '0', nextId: '10', data: {}, nodes: [
  node('root', 'group', '', 'Root'), node('master', 'master'), node('mixer-sum', 'mixer.sum'),
  node('group', 'group', 'root', 'Bass'), node('nested', 'group', 'group'),
  node('instrument', 'instrument', 'group'), node('voice-group', 'group', 'instrument'),
  node('channel', 'mixer.channel', 'nested', '', { target: 'bus', sends: { aux: 'pre', external: 'out' } }, { 'send:aux': [.5], 'send:external': [.25] }),
  node('bus', 'mixer.channel', 'group', 'Bus'), node('aux', 'mixer.sendto', 'group', 'Room'),
  node('external', 'mixer.sendto', 'root', 'Delay'), node('control', 'constant', 'nested'),
], connections: [{ id: 'wire', from: 'control', output: 'out', to: 'channel', input: 'send:aux' }] });

describe('global mixer', () => {
  it('inherits the nearest named group live and keeps explicit names independent', () => {
    const doc = fixture(), channel = doc.nodes.find((n) => n.id === 'channel')!;
    expect(mixerName(doc, channel)).toBe('Bass');
    doc.nodes.find((n) => n.id === 'group')!.name = 'Lead';
    expect(mixerName(doc, channel)).toBe('Lead');
    doc.nodes.find((n) => n.id === 'nested')!.name = 'Layer';
    expect(mixerName(doc, channel)).toBe('Layer');
    expect(mixerPath(doc, channel)).toBe('Lead / Layer');
    channel.name = 'Sub'; expect(mixerName(doc, channel)).toBe('Sub');
    channel.name = ''; channel.parent = 'root'; expect(mixerName(doc, channel)).toMatch(/^Channel /);
  });
  it('duplicates channels and remaps aux amounts, taps, and control wires while retaining external sends', () => {
    const doc = fixture(), pasted = pasteOperations(doc, copyGraph(doc, ['group'], new Map())!, [40, 40]);
    const nodes = pasted.operations.filter((op) => op.op === 'node.create');
    const bus = nodes.find((op) => op.name === 'Bus')!, aux = nodes.find((op) => op.name === 'Room')!;
    const channel = nodes.find((op) => op.type === 'mixer.channel' && op.name === '')!;
    expect(nodes.filter((n) => n.type === 'mixer.channel')).toHaveLength(2);
    expect(channel.id).not.toBe('channel'); expect(bus.id).not.toBe('bus');
    expect(channel.data?.target).toBe(bus.id);
    expect(channel.data?.sends).toEqual({ [aux.id as string]: 'pre', external: 'out' });
    expect(channel.parameters).toEqual({ [`send:${aux.id}`]: [.5], 'send:external': [.25] });
    expect(pasted.operations.some((op) => op.op === 'connect' && op.to === channel.id && op.input === `send:${aux.id}`)).toBe(true);
    expect(doc.nodes.find((n) => n.id === 'channel')!.parameters['send:aux']).toEqual([.5]);
  });
  it('drops sends whose external bus was deleted before pasting', () => {
    const doc = fixture(), clipboard = copyGraph(doc, ['group'], new Map())!;
    doc.nodes = doc.nodes.filter((n) => n.id !== 'external');
    const pasted = pasteOperations(doc, clipboard, [0, 0]);
    const channel = pasted.operations.find((op) => op.op === 'node.create' && op.type === 'mixer.channel' && !op.name)!;
    if (channel.op !== 'node.create') throw new Error('Missing copied channel');
    expect(channel.parameters).not.toHaveProperty('send:external');
    expect(channel.data?.sends).not.toHaveProperty('external');
  });
  it('protects the singleton and keeps channels and aux buses outside instruments', () => {
    const doc = fixture();
    expect(selectionRoots(doc, ['mixer-sum'])).toHaveLength(0);
    expect(groupingError(doc, ['mixer-sum'])).toMatch(/root/);
    expect(() => initialNodeData('mixer.sum', doc, 'root')).toThrow(/permanent/);
    expect(() => initialNodeData('mixer.channel', doc, 'voice-group')).toThrow(/outside instruments/);
    expect(() => initialNodeData('mixer.sendto', doc, 'voice-group')).toThrow(/outside instruments/);
    expect(moveError(doc, ['channel'], 'voice-group')).toMatch(/outside instruments/);
    expect(initialNodeData('mixer.sendto', doc, 'nested')).toEqual({});
  });
  it('creates no sender nodes and uses live scalar parameters for configured aux sends', () => {
    const doc = fixture();
    expect(mixerAuxBuses(doc).map((n) => n.id)).toEqual(['aux', 'external']);
    expect(setMixerSendOperations(doc, 'channel', 'aux', .8, 'pre')).toEqual([
      { op: 'parameter.set', nodeId: 'channel', portId: 'send:aux', values: [.8] },
    ]);
    const ops = setMixerSendOperations(doc, 'bus', 'aux', .3);
    expect(ops[0]).toMatchObject({ op: 'node.data', id: 'bus', data: { sends: { aux: 'out' } } });
    expect(ops[1]).toMatchObject({ op: 'parameter.set', nodeId: 'bus', portId: 'send:aux', values: [.3] });
    expect(() => setMixerSendOperations(doc, 'bus', 'aux', 1.1)).toThrow(/0 and 1/);
    expect(() => setMixerSendOperations(doc, 'bus', 'channel', .5)).toThrow(/aux bus/);
    expect(setMixerSendOperations(doc, 'bus', 'aux', 0)).toEqual([]);
  });
});
