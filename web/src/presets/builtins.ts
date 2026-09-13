import type { Preset } from './model';
import { readPreset } from './model';
import feedbackDelay from './feedback-delay.json';
import factoryLibrary from './library.json';
import { EDITOR_METADATA_KEY } from '../editor/types';
const n = (id: string, type: string, parent: string, name: string, x: number, y: number, data = {}, parameters = {}): Preset['graph']['nodes'][number] => ({ id, type, parent, name, data, parameters, metadata: { [EDITOR_METADATA_KEY]: { position: [x, y] } } });
const edge = (id: string, from: string, output: string, to: string, input: string) => ({ id, from, output, to, input });
const make = (id: string, title: string, description: string, tags: string[], context: Preset['requirements']['context'], nodes: Preset['graph']['nodes'], connections: Preset['graph']['connections']): Preset => ({ format: 'sqrctl.preset', version: 1, id, revision: '1', title, description, tags, assets: [], requirements: { nodeTypes: Object.fromEntries(nodes.map((node) => [node.type, 1])), context }, graph: { root: nodes[0].id, nodes, connections } });
export const starterSynthPreset = make('sqrctl.starter-synth', 'Starter synth', 'An eight-voice sine synthesizer with an ADSR envelope. Connect MIDI and audio at its public ports.', ['instrument', 'synth'], 'outside-instrument', [
  n('synth', 'instrument', '', 'Starter synth', 0, 0, { voices: 8 }),
  n('note', 'note', 'synth', 'Voice', 40, 100),
  n('osc', 'oscillator', 'synth', 'Oscillator', 430, 100, { wave: 'sine' }, { amplitude: [0.12] }),
  n('env', 'adsr', 'synth', 'Envelope', 430, 340, {}, { attack: [0.01], decay: [0.1], sustain: [0.7], release: [0.2] }),
  n('gain', 'gain', 'synth', 'Voice level', 840, 140),
  n('send', 'group.output', 'synth', 'Audio', 1230, 140, { port: 'audio', kind: 'signal' }),
], [edge('a', 'note', 'pitch', 'osc', 'frequency'), edge('b', 'note', 'gate', 'env', 'gate'), edge('c', 'osc', 'out', 'gain', 'in'), edge('d', 'env', 'out', 'gain', 'gain'), edge('e', 'gain', 'out', 'send', 'in')]);
export const gainPreset = make('sqrctl.level', 'Level control', 'A signal utility with an exposed gain control. Works at root or inside an instrument.', ['effect', 'utility'], 'any', [
  { ...n('level', 'group', '', 'Level control', 0, 0), metadata: { [EDITOR_METADATA_KEY]: { position: [0, 0], sliders: { level: { min: 0, max: 2, step: 0.01 } } } } },
  n('input', 'group.input', 'level', 'Signal', 0, 60, { port: 'in', kind: 'signal' }),
  n('control', 'group.input', 'level', 'Level', 0, 240, { port: 'level', kind: 'signal' }, { default: [1] }),
  n('gain', 'gain', 'level', 'Gain', 400, 60),
  n('output', 'group.output', 'level', 'Signal', 800, 60, { port: 'out', kind: 'signal' }),
], [edge('a', 'input', 'out', 'gain', 'in'), edge('b', 'control', 'out', 'gain', 'gain'), edge('c', 'gain', 'out', 'output', 'in')]);
export const feedbackDelayPreset = readPreset(feedbackDelay);
export const builtins = [starterSynthPreset, gainPreset, feedbackDelayPreset, ...factoryLibrary.map(readPreset)];
