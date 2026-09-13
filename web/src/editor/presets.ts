import { freshId } from './actions';
import { EDITOR_METADATA_KEY, type EngineDocument, type Operation } from './types';

export function starterInstrument(doc: EngineDocument) {
  const ids = Object.fromEntries(['instrument', 'keys', 'sequence', 'note', 'osc', 'env', 'gain', 'send'].map((key) => [key, freshId()]));
  const ops: Operation[] = [];
  const add = (id: string, type: string, parent: string, x: number, y: number, name: string, data = {}, parameters = {}) => ops.push({ op: 'node.create', id, type, parent, name, data, parameters, metadata: { [EDITOR_METADATA_KEY]: { position: [x, y] } } });
  const wire = (from: string, output: string, to: string, input: string) => ops.push({ op: 'connect', from, output, to, input });
  const y = 100 + doc.nodes.filter((n) => n.parent === 'root').length * 80;
  add(ids.instrument, 'instrument', 'root', 500, y, 'Starter synth', { voices: 8 });
  add(ids.keys, 'midi.input', 'root', 80, y, 'Keyboard');
  add(ids.sequence, 'sequencer', 'root', 80, y + 150, 'Melody', { notes: [60, 64, 67, 72, 67, 64, 62, 67], beatsPerStep: 0.25, gate: 0.7, loop: true });
  add(ids.note, 'note', ids.instrument, 40, 100, 'Voice');
  add(ids.osc, 'oscillator', ids.instrument, 430, 100, 'Oscillator', { wave: 'sine' }, { amplitude: [0.12] });
  add(ids.env, 'adsr', ids.instrument, 430, 340, 'Envelope', {}, { attack: [0.01], decay: [0.1], sustain: [0.7], release: [0.2] });
  add(ids.gain, 'gain', ids.instrument, 840, 140, 'Voice level');
  add(ids.send, 'group.output', ids.instrument, 1230, 140, 'Audio', { port: 'audio', kind: 'signal' });
  const out = doc.nodes.find((n) => n.type === 'audio.output' && n.parent === 'root')?.id ?? freshId();
  if (!doc.nodes.some((n) => n.id === out)) add(out, 'audio.output', 'root', 900, y, 'Output');
  wire(ids.keys, 'out', ids.instrument, 'midi'); wire(ids.sequence, 'out', ids.instrument, 'midi');
  wire(ids.note, 'pitch', ids.osc, 'frequency'); wire(ids.note, 'gate', ids.env, 'gate');
  wire(ids.osc, 'out', ids.gain, 'in'); wire(ids.env, 'out', ids.gain, 'gain');
  wire(ids.gain, 'out', ids.send, 'in'); wire(ids.instrument, 'audio', out, 'in');
  return { operations: ops, ids };
}
