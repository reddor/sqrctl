// Keep the reusable effect and its playable demonstration in sync.
import fs from 'node:fs';
const key = 'org.example.editor';
const n = (id, type, parent, name, x, y, parameters = {}, data = {}) => ({ id, type, parent, name, parameters, data, metadata: { [key]: { position: [x, y] } } });
let nextEdge = 0;
const wire = (from, output, to, input) => ({ id: `echo-wire-${++nextEdge}`, from, output, to, input });
const nodes = [
  n('echo', 'group', '', 'Feedback delay', 0, 0),
  n('input', 'group.input', 'echo', 'Dry signal', -420, 0, {}, { port: 'in' }),
  n('time', 'group.input', 'echo', 'Echo time (seconds)', 0, -150, { default: [0.3, 0.45] }, { port: 'seconds' }),
  n('repeats', 'group.input', 'echo', 'Repeat level (below 1)', 1260, 400, { default: [0.5] }, { port: 'repeats' }),
  n('wet', 'group.input', 'echo', 'Wet level', 420, -150, { default: [0.5] }, { port: 'wet' }),
  n('sum', 'add', 'echo', '1 · Dry + feedback return', 0, 0),
  n('delay', 'delay', 'echo', '2 · Audible echo time', 420, 0, { feedback: [0] }),
  n('wet-gain', 'gain', 'echo', '3 · Wet level', 840, 0),
  n('return-gain', 'gain', 'echo', '4 · Quieter on each repeat', 840, 300),
  n('memory', 'feedback', 'echo', '5 · Return after 32 samples', 420, 350, {}, { channels: 2 }),
  n('output', 'group.output', 'echo', 'Dry + echoes', 1260, 0, {}, { port: 'out' }),
];
nodes[0].metadata[key].sliders = { seconds: { min: 0.01, max: 2, step: 'any', scale: 'logarithmic' }, repeats: { min: 0, max: 0.95, step: 0.01, scale: 'linear' }, wet: { min: 0, max: 1, step: 'any', scale: 'power' } };
for (const node of nodes.filter(n => n.type.startsWith('group.'))) {
  node.data.kind = 'signal';
  const range = nodes[0].metadata[key].sliders[node.data.port];
  if (range) node.metadata[key].sliders = { default: range };
}
for (const [i, id] of ['input', 'time', 'repeats', 'wet'].entries()) nodes.find((n) => n.id === id).metadata[key].portOrder = i;
const connections = [wire('input', 'out', 'sum', 'a'), wire('memory', 'out', 'sum', 'b'), wire('sum', 'out', 'delay', 'in'),
  wire('time', 'out', 'delay', 'seconds'), wire('delay', 'out', 'wet-gain', 'in'), wire('wet', 'out', 'wet-gain', 'gain'),
  wire('delay', 'out', 'return-gain', 'in'), wire('repeats', 'out', 'return-gain', 'gain'), wire('return-gain', 'out', 'memory', 'in'),
  wire('input', 'out', 'output', 'in'), wire('wet-gain', 'out', 'output', 'in')];
const preset = { format: 'sqrctl.preset', version: 1, id: 'sqrctl.feedback-delay', revision: '2', title: 'Feedback delay',
  description: 'Stereo echoes with an explicit feedback loop. Connect in and out. Seconds sets left/right echo times, repeats sets the return gain (keep below 1), and wet sets the echo level. Double-click to follow the numbered nodes: delay → repeat gain → 32-sample feedback → dry + return. Internal delay feedback is zero.',
  tags: ['effect', 'delay', 'feedback', 'example'], assets: [], requirements: { nodeTypes: Object.fromEntries(nodes.map((n) => [n.type, 1])), context: 'any' },
  graph: { root: 'echo', nodes, connections } };
fs.writeFileSync(new URL('../web/src/presets/feedback-delay.json', import.meta.url), JSON.stringify(preset, null, 2) + '\n');

const demoNodes = [
  n('pattern', 'sequencer', 'root', 'One pluck every four beats', 0, 160, {}, { notes: [60, -1, -1, -1, 67, -1, -1, -1], beatsPerStep: 1, gate: 0.08, loop: true }),
  n('pluck', 'instrument', 'root', 'Plucked tone', 400, 160, {}, { voices: 4 }),
  n('voice', 'note', 'pluck', 'Voice', 0, 0),
  n('osc', 'oscillator', 'pluck', 'Sine', 400, 0, { amplitude: [0.18] }),
  n('env', 'adsr', 'pluck', 'Short pluck', 400, 200, { attack: [0.002], decay: [0.06], sustain: [0], release: [0.04] }),
  n('level', 'gain', 'pluck', 'Envelope level', 800, 0),
  n('voice-out', 'group.output', 'pluck', 'Audio', 1200, 0, {}, { port: 'audio' }),
  ...structuredClone(nodes).map((node) => node.id === 'echo' ? { ...node, parent: 'root', metadata: { [key]: { ...node.metadata[key], position: [800, 160] } } } : node),
  n('echo-motion', 'automation', 'root', 'Echo level over eight beats', 400, 430, {}, { length: 8, loop: true, points: [{ beat: 0, values: [0.35] }, { beat: 4, values: [0.7] }, { beat: 8, values: [0.35] }] }),
  n('audio-out', 'audio.output', 'root', 'Listen: dry, then echoes', 1200, 160),
];
const demoConnections = [...connections, wire('pattern', 'out', 'pluck', 'midi'), wire('voice', 'pitch', 'osc', 'frequency'),
  wire('voice', 'gate', 'env', 'gate'), wire('osc', 'out', 'level', 'in'), wire('env', 'out', 'level', 'gain'),
  wire('level', 'out', 'voice-out', 'in'), wire('pluck', 'audio', 'echo', 'in'), wire('echo-motion', 'out', 'echo', 'wet'), wire('echo', 'out', 'audio-out', 'in')];
// A snapshot loads as a complete patch, replacing the editor's starter graph.
const document = { format: 1, revision: '0', nextId: String(demoNodes.length + 2),
  data: { title: 'Feedback delay', description: 'Press Play and enable Audible (local engine). A short pluck repeats through a stereo delay. Double-click Feedback delay to inspect the numbered loop. Set repeats to 0 for one echo, 0.5 for fading repeats. The automation output controls wet level through an ordinary wire.' },
  nodes: [n('root', 'group', '', 'Root', 0, 0), n('master', 'master', 'root', 'Master', 1500, 160, { bpm: [100] }), ...demoNodes].map((node, i) => ({ ...node, incarnation: String(i) })), connections: demoConnections };
fs.writeFileSync(new URL('../examples/feedback-delay.json', import.meta.url), JSON.stringify(document, null, 2) + '\n');
