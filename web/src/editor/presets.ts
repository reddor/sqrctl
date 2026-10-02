import { freshId } from './actions';
import { EDITOR_METADATA_KEY, type EngineDocument, type Operation, type NodeTypeDescriptor } from './types';
import { starterSynthPreset } from '../presets/builtins';
import { initialBank } from './sequencing';
import { layoutDocument } from './layout';
import { editorMetadata } from './parameters';

export function starterInstrument(doc: EngineDocument, types = new Map<string, NodeTypeDescriptor>()) {
  const ids = Object.fromEntries(['instrument', 'keys', 'sequence', 'channel'].map((key) => [key, freshId()]));
  const ops: Operation[] = [];
  const add = (id: string, type: string, parent: string, x: number, y: number, name: string, data = {}, parameters = {}) => ops.push({ op: 'node.create', id, type, parent, name, data, parameters, metadata: { [EDITOR_METADATA_KEY]: { position: [x, y] } } });
  const wire = (from: string, output: string, to: string, input: string) => ops.push({ op: 'connect', from, output, to, input });
  const layout = layoutDocument(doc, types);
  const existing = doc.nodes.filter(n => n.parent === 'root');
  // Freeze unsaved source positions before adding cards changes auto-layout.
  // In particular Mixer Sum must not slide over the playable keyboard.
  for (const node of existing) {
    const rect = layout.get(node.id);
    if (rect && node.id !== 'master' && !editorMetadata(node).position) ops.push({ op: 'node.metadata.set', id: node.id, key: EDITOR_METADATA_KEY, value: { ...editorMetadata(node), position: [rect.x, rect.y] } });
  }
  const y = Math.max(20, ...existing.map(node => { const rect = layout.get(node.id); return rect ? rect.y + rect.height : 0; })) + 80;
  const presetIds = Object.fromEntries(starterSynthPreset.graph.nodes.map(node => [node.id, node.id === starterSynthPreset.graph.root ? ids.instrument : freshId()]));
  for (const node of starterSynthPreset.graph.nodes) {
    ops.push({ op: 'node.create', ...structuredClone(node), id: presetIds[node.id], parent: node.id === starterSynthPreset.graph.root ? 'root' : presetIds[node.parent],
      ...(node.id === starterSynthPreset.graph.root ? { metadata: { ...structuredClone(node.metadata), [EDITOR_METADATA_KEY]: { ...editorMetadata(node), position: [500, y] } } } : {}) });
  }
  add(ids.keys, 'midi.input', 'root', 80, y, 'Keyboard');
  const bank = initialBank('sequencer');
  bank.clips = [{ id: freshId(), pattern: bank.patterns[0].id, beat: 0, length: 16, loop: true }];
  add(ids.sequence, 'sequencer', 'root', 80, y + 320, 'Melody', bank);
  wire(ids.keys, 'out', ids.sequence, 'in'); wire(ids.sequence, 'out', ids.instrument, 'midi');
  for (const edge of starterSynthPreset.graph.connections) wire(presetIds[edge.from], edge.output, presetIds[edge.to], edge.input);
  add(ids.channel, 'mixer.channel', 'root', 920, y, starterSynthPreset.title);
  wire(ids.instrument, 'audio', ids.channel, 'in');
  return { operations: ops, ids };
}
