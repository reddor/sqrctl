import { initialBank, newPattern } from '../src/editor/sequencing';
import type { EngineNode } from '../src/editor/types';

export function lane(id: string, type = 'sequencer'): EngineNode {
  const data = initialBank(type);
  if (type === 'sequencer') {
    const pattern = newPattern(type);
    pattern.notes = [{ beat: 0, duration: .5, note: 60, velocity: 100, channel: 0 }];
    data.patterns.push(pattern);
    data.slots.push(pattern.id);
  }
  return { id, type, parent: 'root', name: id, incarnation: '1', data, metadata: {}, parameters: {} };
}
