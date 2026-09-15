import type { EngineDocument } from './types';
import { inInstrument } from './mixer';

export function initialNodeData(type: string, doc: EngineDocument, parent: string): Record<string, unknown> | undefined {
  if (type === 'master') throw new Error('Every patch already has its permanent master node.');
  if (type === 'mixer.sum') throw new Error('Every patch already has its permanent Mixer Sum.');
  if (type.startsWith('mixer.') && inInstrument(doc, parent)) throw new Error('Mixer nodes must be outside instruments.');
  if (type === 'mixer.channel') return { target: 'mixer-sum' };
  if (type === 'mixer.sendto') return { target: '' };
  if (type === 'channel.map') return { channels: [0] };
  if (type === 'sequencer') return { notes: [60, 64, 67, 72], beatsPerStep: 0.25, gate: 0.75, loop: true };
  if (type === 'automation') return { length: 4, loop: true, points: [{ beat: 0, values: [0] }, { beat: 2, values: [1] }, { beat: 4, values: [0] }] };
  if (type === 'group.input' || type === 'group.output') {
    if (parent === 'root') throw new Error('Open a group or instrument before adding a group port.');
    const prefix = type === 'group.input' ? 'input' : 'output';
    const used = new Set(doc.nodes.filter((n) => n.parent === parent && n.type === type).map((n) => n.data.port));
    let number = 1;
    while (used.has(`${prefix}-${number}`)) number++;
    return { port: `${prefix}-${number}`, kind: 'signal' };
  }
}
