import { freshId } from './actions';
import { EDITOR_METADATA_KEY, type EngineDocument, type Operation } from './types';
import { starterSynthPreset } from '../presets/builtins';

export function starterInstrument(doc: EngineDocument) {
  const ids = Object.fromEntries(['instrument', 'keys', 'sequence', 'note', 'osc', 'env', 'gain', 'send'].map((key) => [key, freshId()]));
  const ops: Operation[] = [];
  const add = (id: string, type: string, parent: string, x: number, y: number, name: string, data = {}, parameters = {}) => ops.push({ op: 'node.create', id, type, parent, name, data, parameters, metadata: { [EDITOR_METADATA_KEY]: { position: [x, y] } } });
  const wire = (from: string, output: string, to: string, input: string) => ops.push({ op: 'connect', from, output, to, input });
  const y = 100 + doc.nodes.filter((n) => n.parent === 'root').length * 80;
  const presetIds: Record<string, string> = { synth: ids.instrument, note: ids.note, osc: ids.osc, env: ids.env, gain: ids.gain, send: ids.send };
  for (const node of starterSynthPreset.graph.nodes) {
    ops.push({ op: 'node.create', ...structuredClone(node), id: presetIds[node.id], parent: node.id === 'synth' ? 'root' : presetIds[node.parent],
      ...(node.id === 'synth' ? { metadata: { [EDITOR_METADATA_KEY]: { position: [500, y] } } } : {}) });
  }
  add(ids.keys, 'midi.input', 'root', 80, y, 'Keyboard');
  add(ids.sequence, 'sequencer', 'root', 80, y + 150, 'Melody', { notes: [60, 64, 67, 72, 67, 64, 62, 67], beatsPerStep: 0.25, gate: 0.7, loop: true });
  const out = doc.nodes.find((n) => n.type === 'audio.output' && n.parent === 'root')?.id ?? freshId();
  if (!doc.nodes.some((n) => n.id === out)) add(out, 'audio.output', 'root', 900, y, 'Output');
  wire(ids.keys, 'out', ids.instrument, 'midi'); wire(ids.sequence, 'out', ids.instrument, 'midi');
  for (const edge of starterSynthPreset.graph.connections) wire(presetIds[edge.from], edge.output, presetIds[edge.to], edge.input);
  wire(ids.instrument, 'audio', out, 'in');
  return { operations: ops, ids };
}
