// node scripts/generate-someone-else-is-here.mjs [--render]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createSongGraph } from './songs/song-graph.mjs';
import { renderSong } from './songs/render-song.mjs';
import { bpm, beats, sections, score } from './songs/someone-else-is-here-score.mjs';
import { instruments } from './songs/someone-else-is-here-voices.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const slug = 'someone-else-is-here', title = 'Someone Else Is Here';
const tailBeats = 8, durationSeconds = (beats + tailBeats) * 60 / bpm;
const { node, group, strip, number, output, addTo, curve, instrument, nodes, connections } =
  createSongGraph('se', beats + tailBeats, ['well', 'reflection', 'tile']);
const banks = score();
node('', 'root', 'group', title);
for (const [i, part] of instruments.entries()) {
  const { id, name, bus, level, pan, sends } = part;
  const label = number(i + 1) + ' · ' + name;
  group(id, label, i % 4, Math.floor(i / 4));
  const { audio, motion } = instrument(part, label, banks[id]);
  const position = Array.isArray(pan) ? motion('pan', name + ' · position', pan, pan[0][1]) : pan;
  const channel = strip(id, i + 1, name, audio, bus ? bus + '-strip' : 'mixer-sum', level, position, sends);
  if (id === 'foot') output(id, channel);
}

// Keep the kick and its noise transient outside the compressors. The steam
// takes almost a full beat to return, while the bass clears much sooner.
const buses = [
  ['keys', 'Arpeggios', -16, 2, .009, .084],
  ['mains', 'Power', -23, 4.5, .002, .082],
  ['static', 'Whiteout', -27, 7, .0015, .14],
  ['pit', 'Chamber', -14, 1.8, .012, .22],
];
for (const [i, [id, name, threshold, ratio, attack, release]] of buses.entries()) {
  group(id, number(17 + i) + ' · ' + name, i, 4.6, { key: 'foot:audio' });
  const add = addTo(id);
  const sidechain = add('detector', 'group.input', {}, { port: 'key', kind: 'signal' });
  const source = strip(id, 17 + i, name, null, '', 1);
  output(id, add('duck', 'compressor', { in: source, sidechain, threshold, ratio, knee: 7, attack, release }));
}

for (const [i, [id, name, cutoff, level]] of [
  ['well', 'Lift shaft', 196, .91], ['reflection', 'Ghost notes', 325, .72], ['tile', 'Early reflections', 345, .74],
].entries()) {
  group(id, number(21 + i) + ' · ' + name, i, 6);
  const add = addTo(id);
  const send = add('send', 'mixer.sendto', {}, {}, name);
  const feed = add('clear', 'filter.svf', { in: send, cutoff }, { mode: 'highpass' });
  let wet;
  if (id === 'well') {
    const drift = add('drift', 'lfo', { frequency: [.13, .17], depth: [.002, .0013], offset: [.041, .063] });
    const far = add('predelay', 'delay', { in: feed, seconds: drift, feedback: 0 });
    const space = add('concrete', 'reverb', { in: far, decay: 7.7, damping: .43, mix: 1 });
    wet = add('distant', 'filter.svf', { in: space, cutoff: 4100 });
  } else if (id === 'reflection') {
    const repeats = add('echo', 'delay', { in: feed, seconds: [45 / bpm, 60 / bpm], feedback: [.41, .32] });
    const color = add('haze', 'filter.svf', { in: repeats, cutoff: 2800 });
    const gain = curve(id, 'presence', 'Reflections · distance', [
      [0, 1], [8, .78], [16, .69], [24, .38], [39, .24], [40, 1.1],
      [46, 1.2], [53, .9], [54, .23], [72, .36], [79, .19], [80, 1.09], [88, 1.17],
    ], .76);
    wet = add('return', 'gain', { in: color, gain });
  } else {
    const slap = add('walls', 'delay', { in: feed, seconds: [.011, .018], feedback: .26 });
    wet = add('depth', 'reverb', { in: slap, decay: .84, damping: .32, mix: .75 });
  }
  strip(id, 21 + i, name, wet, 'mixer-sum', level, 0, id === 'reflection' ? { well: .34 } : {});
}

const sum = node('root', 'mixer-sum', 'mixer.sum', 'Mix',
  { in: buses.map(([id]) => id + ':audio') }, {}, { position: [1170, 840] });
const final = group('final', 'Print', 2, 7.55, { in: sum });
const fx = addTo(final);
const input = fx('input', 'group.input', {}, { port: 'in', kind: 'signal' });
const filtered = fx('subsonic', 'filter.svf', { in: input, cutoff: 23, q: .68 }, { mode: 'highpass' });
const contour = curve(final, 'dynamics', 'Picture cuts', [
  [0, .38], [1.5, .54], [8.8, .63], [14, .67], [18, .72], [23.84, .77], [24, .79],
  [30, .81], [39.75, .89], [39.985, .19], [40, .39], [42, .48], [46.5, .59],
  [51, .72], [53.35, .81], [53.71, .045], [53.98, .045], [54, .93],
  [61.9, .9], [62, .8], [65, .88], [66, .95], [74, .94], [79.816, .99], [79.856, .025], [79.986, .025], [80, .36],
  [81, .48], [85, .45], [87, .35], [89.75, 0],
], 1);
const level = fx('shape', 'gain', { in: filtered, gain: contour });
const glue = fx('bus', 'compressor', { in: level, threshold: -12, ratio: 1.7, attack: .032, release: .19, knee: 8, makeup: 1.25 });
const tape = fx('oxide', 'saturator', { in: glue, drive: 4, mix: .21, trim: -.35 });
output(final, fx('ceiling', 'limiter', { in: tape, ceiling: -1.55, release: .085 }, { lookaheadMs: 6 }));
node('root', 'master', 'master', title, { audio: 'final:audio', bpm }, {}, { position: [1170, 1060] });

const document = {
  format: 1, revision: '0', nextId: String(nodes.length + connections.length + 1),
  data: {
    title, bpm, beats, tailBeats, durationSeconds, key: 'E minor', timeSignature: '4/4', sections,
    description: 'A dark office, a second cursor and an elevator that should be empty. A seven-step arpeggio slips across the pulse. Choose Arrange and play from beat zero.',
  }, nodes, connections,
};
assert.deepEqual(new Set(Object.keys(banks)), new Set(instruments.map(p => p.id)));
assert.equal(new Set(nodes.map(n => n.id)).size, nodes.length);
assert(nodes.length <= 512 && connections.length <= 2048);
assert(Buffer.byteLength(JSON.stringify(document)) < 1024 * 1024 - 1024);
const patchPath = fileURLToPath(new URL(`../examples/${slug}.json`, import.meta.url));
fs.writeFileSync(patchPath, JSON.stringify(document, null, 2) + '\n');
console.log(`${title} · ${nodes.length} nodes, ${connections.length} wires, ${durationSeconds}s`);
if (process.argv.includes('--render')) renderSong({ root, slug, patchPath, document });
