// node scripts/generate-validation.mjs [--render]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSongGraph } from './songs/song-graph.mjs';
import { renderSong } from './songs/render-song.mjs';
import { score, scenes, beats, bpm } from './songs/validation-score.mjs';
import { instruments, speech } from './songs/validation-voices.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const title = 'Validation', slug = 'validation';
const graph = createSongGraph('va', beats, ['room', 'taps']);
const { node, nodes, connections, group, number, strip, output, instrument, addTo, curve } = graph;
const banks = score();
node('', 'root', 'group', title);
let index = 0;
function channel(id, name, inputs) {
  const label = number(++index) + ' · ' + name;
  group(id, label, (index - 1) % 4, Math.floor((index - 1) / 4) * 1.6, inputs);
  return label;
}
const port = (fx, key) => fx(key, 'group.input', {}, { port: key, kind: 'signal' });
for (const [id, name, level, pan] of [['female', 'Female TTS', 1.52, -.062], ['male', 'Male TTS', 1.83, .062]]) {
  const track = channel(id, name);
  const audio = speech(graph, id, track, banks[id]);
  strip(id, index, name, audio, 'voices-strip', level, pan, { room: .19, taps: .21 });
}
for (const part of instruments) {
  const { id, name, level, pan, sends } = part;
  const track = channel(id, name);
  const { audio } = instrument(part, track, banks[id]);
  const target = ['grind', 'sub', 'answer'].includes(id) ? 'synths-strip' : 'mixer-sum';
  strip(id, index, name, audio, target, level, pan, sends);
  if (id === 'kick') output(id, 'kick-voice:duck');
}

for (const [id, name] of [['room', 'Short room'], ['taps', 'Stereo repeat']]) {
  channel(id, name);
  const fx = addTo(id);
  const send = fx('send', 'mixer.sendto', {}, {}, name);
  const thin = fx('low-cut', 'filter.svf', { in: send, cutoff: 380 }, { mode: 'highpass' });
  const taps = id === 'taps';
  const wet = taps
    ? fx('delay', 'delay', { in: thin, seconds: [45 / bpm, 75 / bpm], feedback: [.34, .27] })
    : fx('walls', 'reverb', { in: thin, decay: .79, damping: .39, mix: 1 });
  const tone = fx('high-cut', 'filter.svf', { in: wet, cutoff: taps ? 3480 : 8100 });
  const amount = taps ? curve(id, 'amount', 'Word repeats', [
    [0, .39], [6.4, .44], [7, .83], [8, .51], [31, .51], [32, .91], [40, .79], [44, .44],
    [46.9, .14], [48, .55], [71, .53], [72, 1.39], [74.9, 1.13], [75, .1], [76, .42],
    [80, .57], [99, .48], [100, 1.3], [102.4, 1.71],
  ], .54) : .74;
  strip(id, index, name, tone, 'mixer-sum', amount, 0, taps ? { room: .32 } : {});
}

channel('voices', 'Duet');
const voice = addTo('voices');
const duet = strip('voices', index, 'Duet', null, '', 1);
output('voices', voice('pair', 'compressor', { in: duet, threshold: -8.7, ratio: 3, attack: .003, release: .088 }));

// Keep the low bass pumping through the words, duck the competing harmonics.
channel('synths', 'Pump', { duck: 'kick:audio', words: 'voices:audio' });
const fx = addTo('synths');
const raw = strip('synths', index, 'Pump', null, '', 1);
const depth = fx('depth', 'gain', { in: port(fx, 'duck'), gain: -.93 });
const pulse = fx('pulse', 'add', { a: depth, b: 1 });
const low = fx('low', 'filter.svf', { in: raw, cutoff: 145, q: .62 });
const high = fx('high', 'add', { a: raw, b: fx('invert', 'gain', { in: low, gain: -1 }) });
const room = fx('speech-space', 'compressor', { in: high, sidechain: port(fx, 'words'),
  threshold: -16, ratio: 2.45, knee: 5, attack: .006, release: .082 });
output('synths', fx('bounce', 'gain', { in: [low, room], gain: pulse }));

const sum = node('root', 'mixer-sum', 'mixer.sum', 'Mix', { in: ['voices:audio', 'synths:audio'] }, {}, { position: [0, 960] });
group('print', 'Pressing', 1, 6.85, { mix: sum });
const master = addTo('print');
const input = master('dc', 'dc.block', { in: port(master, 'mix'), cutoff: 12 });
const level = curve('print', 'cuts', 'Cuts and tail', [
  [0, 1], [7.8, 1], [7.86, 0], [7.995, 0], [8, 1], [31.95, 1], [32, .97], [36, .97], [40, 1],
  [47.64, 1], [47.71, 0], [47.994, 0], [48, 1], [79.42, 1], [79.48, 0], [79.994, 0],
  [80, 1], [102.8, 1], [103.9, 0],
], 1);
const cut = master('edit', 'gain', { in: input, gain: level });
const glue = master('glue', 'compressor', { in: cut, threshold: -7.9, ratio: 1.67, knee: 4, attack: .024, release: .089, makeup: .2 });
const heat = master('drive', 'saturator', { in: glue, drive: 2.8, mix: .38, trim: -.3 });
const clean = master('coupling', 'dc.block', { in: heat, cutoff: 8 });
output('print', master('ceiling', 'limiter', { in: clean, ceiling: -1.5, release: .059 }, { lookaheadMs: 4 }));
node('root', 'master', 'master', title + ' · ' + bpm, { audio: 'print:audio', bpm }, {}, { position: [780, 960] });

const document = {
  format: 1, revision: '0', nextId: String(nodes.length + connections.length + 1),
  data: {
    title, bpm, beats, durationSeconds: beats * 60 / bpm, timeSignature: '4/4', key: 'B minor',
    description: 'An electro-house duet for two speech sequencers and a pumping saw bass. Play from beat zero in Arrange.',
    sections: scenes.map((name, i) => ({ name, beat: i * 32, length: 32 })),
  }, nodes, connections,
};
assert.equal(new Set(nodes.map(n => n.id)).size, nodes.length);
assert.equal(new Set(connections.map(c => c.id)).size, connections.length);
assert(Buffer.byteLength(JSON.stringify(document)) < 1024 * 1024 - 1024);
const patchPath = path.join(root, 'examples', slug + '.json');
fs.writeFileSync(patchPath, JSON.stringify(document, null, 2) + '\n');
console.log(title, nodes.length, 'nodes,', connections.length, 'connections,', document.data.durationSeconds, 'seconds');
if (process.argv.includes('--render')) renderSong({ root, slug, patchPath, document });
