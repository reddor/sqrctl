import { describe, expect, it } from 'vitest';
import { copyGraph, pasteOperations, groupingError, selectionRoots } from '../src/editor/actions';
import { initialNodeData } from '../src/editor/factories';
import { moveError } from '../src/editor/groupEditing';
import { channelSends, mixerName, mixerPath, mixerSendOperations, mixerTarget } from '../src/editor/mixer';
import type { EngineDocument, EngineNode } from '../src/editor/types';

const node = (id: string, type: string, parent = 'root', name = '', data = {}): EngineNode => ({ id, type, parent, name, data, incarnation: '1', metadata: {}, parameters: {} });
const fixture = (): EngineDocument => ({ format: 1, revision: '0', nextId: '10', data: {}, nodes: [
  node('root', 'group', '', 'Root'), node('master', 'master'), node('mixer-sum', 'mixer.sum'),
  node('group', 'group', 'root', 'Bass'), node('nested', 'group', 'group'),
  node('instrument', 'instrument', 'group'), node('voice-group', 'group', 'instrument'),
  node('channel', 'mixer.channel', 'nested'), node('bus', 'mixer.channel', 'group', 'Bus'),
  node('external', 'mixer.channel', 'root', 'Reverb'),
  node('send', 'mixer.sendto', 'nested', '', { target: 'bus' }),
  node('fxsend', 'mixer.sendto', 'nested', '', { target: 'external' }),
], connections: [{ id: 'wire', from: 'channel', output: 'out', to: 'send', input: 'in' }] });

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
    channel.name = ''; channel.parent = 'root';
    expect(mixerName(doc, channel)).toMatch(/^Channel /);
  });
  it('duplicates every channel and remaps copied destinations while retaining external sends', () => {
    const doc = fixture();
    doc.nodes.find((n) => n.id === 'channel')!.data.target = 'bus';
    const clipboard = copyGraph(doc, ['group'], new Map())!;
    const pasted = pasteOperations(doc, clipboard, [40, 40]);
    const nodes = pasted.operations.filter((op) => op.op === 'node.create');
    const bus = nodes.find((op) => op.name === 'Bus')!;
    const channel = nodes.find((op) => op.type === 'mixer.channel' && op.name === '')!;
    const internalSend = nodes.find((op) => op.type === 'mixer.sendto' && op.data?.target === bus.id)!;
    expect(nodes.filter((n) => n.type === 'mixer.channel')).toHaveLength(2);
    expect(channel.id).not.toBe('channel'); expect(bus.id).not.toBe('bus');
    expect(channel.data?.target).toBe(bus.id);
    expect(internalSend).toBeDefined();
    expect(nodes.some((op) => op.type === 'mixer.sendto' && op.data?.target === 'external')).toBe(true);
    expect(pasted.operations.some((op) => op.op === 'connect' && op.from === channel.id && op.to === internalSend.id)).toBe(true);
    expect(doc.nodes.find((n) => n.id === 'channel')!.data.target).toBe('bus');
  });
  it('pasting after an external target was deleted leaves that send unassigned', () => {
    const doc = fixture(), clipboard = copyGraph(doc, ['group'], new Map())!;
    doc.nodes = doc.nodes.filter((n) => n.id !== 'external');
    const pasted = pasteOperations(doc, clipboard, [0, 0]);
    expect(pasted.operations.some((op) => op.op === 'node.create' && op.type === 'mixer.sendto' && op.data?.target === '')).toBe(true);
  });
  it('protects the singleton and rejects creating or moving mixer nodes into nested voice groups', () => {
    const doc = fixture();
    expect(selectionRoots(doc, ['mixer-sum'])).toHaveLength(0);
    expect(groupingError(doc, ['mixer-sum'])).toMatch(/root/);
    expect(() => initialNodeData('mixer.sum', doc, 'root')).toThrow(/permanent/);
    expect(() => initialNodeData('mixer.channel', doc, 'voice-group')).toThrow(/outside instruments/);
    expect(() => initialNodeData('mixer.sendto', doc, 'voice-group')).toThrow(/outside instruments/);
    expect(moveError(doc, ['channel'], 'voice-group')).toMatch(/outside instruments/);
    expect(initialNodeData('mixer.channel', doc, 'nested')).toEqual({ target: 'mixer-sum' });
  });
  it('creates a silent post-fader send in the source group and discovers both tap positions', () => {
    const doc = fixture(), ops = mixerSendOperations(doc, 'channel', 'external', 'new-send', [20, 50]);
    expect(ops[0]).toMatchObject({ op: 'node.create', parent: 'nested', parameters: { gain: [0] }, data: { target: 'external' } });
    expect(ops[1]).toMatchObject({ from: 'channel', output: 'out', to: 'new-send' });
    expect(channelSends(doc, 'channel')[0].node.id).toBe('send');
    doc.connections[0].output = 'pre';
    expect(channelSends(doc, 'channel')[0].edge.output).toBe('pre');
    expect(mixerTarget(doc.nodes.find((n) => n.id === 'bus')!)).toBe('mixer-sum');
  });
});
