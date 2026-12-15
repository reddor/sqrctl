// node scripts/generate-night-ferry.mjs [--render]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createSongGraph } from './songs/song-graph.mjs';
import { renderSong } from './songs/render-song.mjs';
import { bpm, beats, sections, score } from './songs/night-ferry-score.mjs';
import { instruments } from './songs/night-ferry-voices.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const slug = 'night-ferry', title = 'Night Ferry', tailBeats = 8;
const { node, group, strip, number, output, addTo, curve, instrument, nodes, connections } =
  createSongGraph('nf', beats + tailBeats, ['plate', 'tape', 'sky']);
const banks = score();
node('', 'root', 'group', title);
for (const [i, part] of instruments.entries()) {
  const { id, name, bus, level, pan, sends } = part;
  const label = number(i + 1) + ' · ' + name;
  group(id, label, i % 5, Math.floor(i / 5));
  const { audio, motion } = instrument(part, label, banks[id]);
  const position = id === 'vox' ? motion('pan', 'Vapour · position', [[0, .21], [17, .24], [21, -.18],
    [25, .31], [29, -.25], [33, .28], [41, -.28], [48, .16], [54, -.23], [59, .25], [67, -.24],
    [72, .08], [73, -.13], [74, .22], [76, -.11], [78, .17], [85, -.16], [93, .26], [101, -.16]], pan) : pan;
  const channel = strip(id, i + 1, name, audio, bus ? bus + '-strip' : 'mixer-sum', level, position, sends);
  if (id === 'kick') output(id, channel);
}

// Fast recovery for the syncopated sub. The sustained parts and long reverb
// take the longest to recover. With the kick out, the bridge opens up.
const buses = [
  ['kit', 'Tops', -14, 2.45, .012, .091],
  ['bottom', 'Bass', -18.7, 6, .0014, .027],
  ['chops', 'Offbeats', -14, 3, .004, .047],
  ['swell', 'Tide', -21, 4.5, .002, .061],
  ['front', 'Melody', -13, 1.95, .008, .041],
];
let channel = instruments.length + 1;
for (const [i, [id, name, threshold, ratio, attack, release]] of buses.entries()) {
  group(id, number(channel) + ' · ' + name, i, 4.65, i ? { pulse: 'kick:audio' } : {});
  const fx = addTo(id);
  const source = strip(id, channel++, name, null, '', 1);
  const sidechain = i ? fx('key', 'group.input', {}, { port: 'pulse', kind: 'signal' }) : source;
  const compressed = fx('compression', 'compressor', { in: source, sidechain, threshold, ratio, attack, release, knee: 6 });
  output(id, compressed);
}

// Short bright plate, asymmetric filtered repeats, slow modulated hall.
for (const [i, [id, name, cutoff, level]] of [
  ['plate', 'Drum plate', 355, .98], ['tape', 'Dotted echo', 343, .79], ['sky', 'Sea mist', 335, .91],
].entries()) {
  group(id, number(channel) + ' · ' + name, i, 6.1);
  const fx = addTo(id);
  const source = fx('send', 'mixer.sendto', {}, {}, name);
  const feed = fx('clear', 'filter.svf', { in: source, cutoff }, { mode: 'highpass' });
  let wet;
  if (id === 'plate') {
    const walls = fx('early', 'delay', { in: feed, seconds: [.0091, .0149], feedback: .28 });
    const room = fx('plate', 'reverb', { in: walls, decay: .96, mix: .8, damping: .23 });
    wet = fx('polish', 'filter.svf', { in: room, cutoff: 9600 });
  } else if (id === 'tape') {
    const repeats = fx('heads', 'delay', { in: feed, seconds: [45 / bpm, 30 / bpm], feedback: [.386, .317] });
    const tone = fx('dark', 'filter.svf', { in: repeats, cutoff: 3260 });
    const gain = curve(id, 'throws', 'Echo · throws', [[0, 1.21], [7, 1.09], [8, .83], [16, .69], [23.38, 1.21],
      [24, .81], [30.63, .76], [31.37, 1.33], [32, .94], [39.5, .81], [40, .9], [47.25, 1.26], [48, .65],
      [54.6, .79], [55.35, 1.31], [56, 1.09], [63, 1.19], [68, .69], [71.07, 1.01], [71.67, .23],
      [72, .93], [79.47, 1.24], [80, .93], [87, .83], [94.81, .89], [95.5, 1.34], [96, .74], [104, 1.14], [110, 1.18]], .94);
    wet = fx('return', 'gain', { in: tone, gain });
  } else {
    const drift = fx('drift', 'lfo', { frequency: [.17, .23], depth: [.0024, .0017], offset: [.041, .058] });
    const pre = fx('predelay', 'delay', { in: feed, seconds: drift, feedback: .08 });
    const cloud = fx('bloom', 'reverb', { in: pre, decay: 4.96, damping: .39, mix: 1 });
    wet = fx('mist', 'filter.svf', { in: cloud, cutoff: 5870 });
  }
  strip(id, channel++, name, wet, id === 'sky' ? 'swell-strip' : 'mixer-sum', level, 0, id === 'tape' ? { sky: .49 } : {});
}

const sum = node('root', 'mixer-sum', 'mixer.sum', 'Mix',
  { in: buses.map(([id]) => id + ':audio') }, {}, { position: [1170, 854] });
const master = group('print', 'Night Ferry · master', 3, 7.65, { in: sum });
const fx = addTo(master);
const audio = fx('input', 'group.input', {}, { port: 'in', kind: 'signal' });
const clear = fx('subsonic', 'filter.svf', { in: audio, cutoff: 21, q: .68 }, { mode: 'highpass' });
// A little extra width above the bass. The difference cancels in a mono sum.
const flipped = fx('swap', 'channel.map', { in: clear }, { channels: [1, 0] });
const invert = fx('invert', 'gain', { in: flipped, gain: -1 });
const difference = fx('sides', 'filter.svf', { in: [clear, invert], cutoff: 235 }, { mode: 'highpass' });
const width = fx('width', 'gain', { in: difference, gain: .118 });
const low = fx('shelf', 'filter', { in: clear, cutoff: 2700 });
const subtract = fx('subtract', 'gain', { in: low, gain: -1 });
const air = fx('air', 'gain', { in: [clear, subtract], gain: .237 });
const gain = curve(master, 'scene', 'Master · transitions', [
  [0, .24], [.13, .75], [4, .78], [7.6, .82], [8, .86], [16, .91], [31.62, .91], [31.78, .53], [31.994, .94],
  [47.8, .94], [48, .91], [55.46, .89], [55.74, .51], [56, .64], [61, .69], [64, .73], [67, .78],
  [70, .83], [71.44, .9], [71.65, .046], [71.946, .046], [71.998, .969], [80, .965], [95.52, .962],
  [95.79, .51], [95.998, .915], [104, .84], [107.8, .76], [108, .78], [110.68, .74], [111.89, .48],
  [112.82, .18], [113.48, .033], [113.86, 0],
], 1);
const level = fx('level', 'gain', { in: [clear, width, air], gain });
const glue = fx('glue', 'compressor', { in: level, threshold: -11.4, ratio: 1.55, attack: .027, release: .16, knee: 7, makeup: 1.18 });
const tape = fx('tape', 'saturator', { in: glue, drive: 3.9, mix: .26, trim: -.48 });
const dc = fx('clean', 'dc.block', { in: tape, cutoff: 7 });
output(master, fx('ceiling', 'limiter', { in: dc, ceiling: -1.56, release: .078 }, { lookaheadMs: 5 }));
node('root', 'master', 'master', title, { audio: 'print:audio', bpm }, {}, { position: [1560, 1071] });

const document = {
  format: 1, revision: '0', nextId: String(nodes.length + connections.length + 1),
  data: {
    title, bpm, beats, tailBeats, durationSeconds: (beats + tailBeats) * 60 / bpm, key: 'F# minor',
    timeSignature: '4/4', sections,
    description: 'Deep house in F# minor. A tine piano hands a four-note hook to a bending unison lead. Play from beat zero or launch the eight-bar rows in Live.',
  }, nodes, connections,
};
assert.deepEqual(new Set(Object.keys(banks)), new Set(instruments.map(p => p.id)));
assert.equal(new Set(nodes.map(n => n.id)).size, nodes.length);
assert(nodes.length <= 512 && connections.length <= 2048);
assert(Buffer.byteLength(JSON.stringify(document)) < 1024 * 1024 - 1024);
const patchPath = fileURLToPath(new URL(`../examples/${slug}.json`, import.meta.url));
fs.writeFileSync(patchPath, JSON.stringify(document, null, 2) + '\n');
console.log(`${title} · ${nodes.length} nodes, ${connections.length} wires, ${document.data.durationSeconds}s`);
if (process.argv.includes('--render')) renderSong({ root, slug, patchPath, document });
