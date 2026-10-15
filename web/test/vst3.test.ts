import { describe, expect, it } from 'vitest';
import { descriptorFor } from '../src/editor/ports';
import { sliderRange } from '../src/editor/parameters';
import { initialNodeData } from '../src/editor/factories';
import type { EngineDocument, EngineNode } from '../src/editor/types';
import { vst3Key } from '../src/editor/vst3';

describe('native VST3 editor', () => {
  const plugin: EngineNode = { id: 'plugin', type: 'vst3', parent: 'root', incarnation: '3', name: '', metadata: {},
    data: { plugin: 'installed-id', controls: [{ id: 4294967294, name: 'Mix', default: .75 }] }, parameters: {} };
  const doc: EngineDocument = { format: 1, revision: '1', nextId: '4', connections: [], data: {}, nodes: [
    { ...plugin, id: 'root', parent: '', type: 'group', data: {} },
    { ...plugin, id: 'instrument', type: 'instrument', data: {} }, plugin,
  ] };
  it('keeps MIDI, stereo audio and unsigned VST parameter IDs distinct in restored documents', () => {
    const descriptor = descriptorFor(doc, plugin, new Map())!;
    expect(descriptor.inputs).toEqual([
      { id: 'in', kind: 'signal', default: [0, 0] }, { id: 'midi', kind: 'midi' },
      { id: 'p4294967294', kind: 'signal', label: 'Mix', default: [.75] },
    ]);
    expect(sliderRange(plugin, descriptor.inputs[2])).toEqual({ min: 0, max: 1, step: 'any' });
  });
  it('prevents per-voice plugin instances inside engine instruments', () => {
    expect(() => initialNodeData('vst3', doc, 'instrument')).toThrow(/outside the instrument/);
    expect(initialNodeData('vst3', doc, 'root')).toBeUndefined();
  });
  it('translates browser keys to Steinberg codes instead of Windows keyCode values', () => {
    expect(vst3Key('ArrowUp')).toEqual({ character: 0, keyCode: 12 });
    expect(vst3Key('a')).toEqual({ character: 97, keyCode: 145 });
    expect(vst3Key('A')).toEqual({ character: 65, keyCode: 145 });
    expect(vst3Key('é')).toEqual({ character: 233, keyCode: 0 });
    expect(vst3Key('F12').keyCode).toBe(51);
    expect(vst3Key('F24').keyCode).toBe(76);
    expect(vst3Key('Meta').keyCode).toBe(77);
  });
});
