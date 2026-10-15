import { describe, expect, it } from 'vitest';
import { initialNodeData } from '../src/editor/factories';
import { oscOutputConfig } from '../src/editor/osc';
import type { EngineDocument, EngineNode } from '../src/editor/types';

describe('OSC output setup', () => {
  const node: EngineNode = { id: 'instrument', type: 'instrument', parent: 'root', incarnation: '2', name: '', parameters: {}, data: {}, metadata: {} };
  const document: EngineDocument = { format: 1, revision: '0', nextId: '3', connections: [], data: {}, nodes: [
    { ...node, id: 'root', parent: '', type: 'group' }, node,
    { ...node, id: 'group', type: 'group' }, { ...node, id: 'nested', parent: 'instrument', type: 'group' },
  ] };
  it('starts disabled on loopback and preserves saved destination and format', () => {
    expect(initialNodeData('osc.output', document, 'root')).toEqual(oscOutputConfig({}));
    expect(oscOutputConfig({ host: '192.168.1.5', port: 7000, address: '/cue', enabled: true, format: 'int', mode: 'trigger' }))
      .toEqual({ host: '192.168.1.5', port: 7000, address: '/cue', enabled: true, format: 'int', mode: 'trigger', rate: 60 });
  });
  it('allows ordinary groups and excludes voice-local destinations', () => {
    expect(initialNodeData('osc.output', document, 'group')).toBeDefined();
    expect(() => initialNodeData('osc.output', document, 'instrument')).toThrow(/outside the instrument/);
    expect(() => initialNodeData('osc.output', document, 'nested')).toThrow(/outside the instrument/);
  });
});
