import type { EngineDocument } from './types';
import { inInstrument } from './mixer';
import { isPattern } from './patterns';
import { initialBank } from './sequencing';

export function initialNodeData(type: string, doc: EngineDocument, parent: string, portKind: 'signal' | 'midi' = 'signal'): Record<string, unknown> | undefined {
  if (type === 'master') throw new Error('Every patch already has its permanent master node.');
  if (type === 'osc.output') {
    if (inInstrument(doc, parent)) throw new Error('Add OSC output outside the instrument, or inside a regular group.');
    return { host: '127.0.0.1', port: 9001, address: '/value', mode: 'continuous', rate: 60, format: 'float', enabled: false };
  }
  if (type === 'mixer.sum') throw new Error('Every patch already has its permanent Mixer Sum.');
  if (type.startsWith('mixer.') && inInstrument(doc, parent)) throw new Error('Mixer nodes must be outside instruments.');
  if (['midi.note', 'midi.arpeggiator', 'vst3'].includes(type) && inInstrument(doc, parent)) throw new Error('Add MIDI generators and VST3 plugins outside the instrument, or inside a regular group.');
  if (type === 'mixer.channel') return { target: 'mixer-sum' };
  if (type === 'mixer.sendto') return {};
  if (type === 'channel.map') return { channels: [0] };
  if (type === 'sequencer.wave' && inInstrument(doc, parent)) throw new Error('Add Wave lanes outside instruments.');
  if (type === 'sequencer.speech' && inInstrument(doc, parent)) throw new Error('Add speech lanes outside instruments.');
  if (isPattern(type) || type === 'sequencer.wave') return initialBank(type);
  if (type === 'group.input' || type === 'group.output') {
    if (parent === 'root') throw new Error('Open a group or instrument before adding a group port.');
    const prefix = `${portKind === 'midi' ? 'midi-' : ''}${type === 'group.input' ? 'input' : 'output'}`;
    const used = new Set(doc.nodes.filter((n) => n.parent === parent && n.type === type).map((n) => n.data.port));
    let number = 1;
    while (used.has(`${prefix}-${number}`)) number++;
    return { port: `${prefix}-${number}`, kind: portKind };
  }
}
