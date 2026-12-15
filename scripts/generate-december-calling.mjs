// node scripts/generate-december-calling.mjs [--render]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createSongGraph } from './songs/song-graph.mjs';
import { renderSong } from './songs/render-song.mjs';
import { bpm, beats, sections, score, fills } from './songs/december-calling-score.mjs';
import { instruments } from './songs/december-calling-voices.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const slug = 'december-calling', title = 'December Calling', tailBeats = 8;
const { node, group, strip, number, output, addTo, curve, instrument, nodes, connections } =
  createSongGraph('dc', beats + tailBeats, ['plate', 'echo', 'hall']);
const banks = score();
node('', 'root', 'group', title);
for (const [i, part] of instruments.entries()) {
  const { id, name, bus, level, pan, sends } = part;
  const label = number(i + 1) + ' · ' + name;
  group(id, label, i % 4, Math.floor(i / 4));
  const { audio, motion } = instrument(part, label, banks[id]);
  const position = id === 'tom' ? motion('pan', 'Toms · across the kit', [[0, -.33],
    ...fills.flatMap(([bar, offset]) => {
      const t = bar + offset / 4;
      return [[t, -.43], [t + .19, .39]];
    })], pan) : pan;
  strip(id, i + 1, name, audio, bus + '-strip', level, position, sends);
}

const buses = [
  ['kit', 'Drum machine', -12.4, 2.35, .014, .12],
  ['band', 'Backing', -12, 1.77, .028, .22],
  ['tune', 'Melody', -14, 2.02, .014, .15],
];
let channel = instruments.length + 1;
for (const [i, [id, name, threshold, ratio, attack, release]] of buses.entries()) {
  group(id, number(channel) + ' · ' + name, i, 4.65);
  const fx = addTo(id);
  const source = strip(id, channel++, name, null, '', 1);
  output(id, fx('compression', 'compressor', { in: source, sidechain: source, threshold, ratio, attack, release, knee: 6 }));
}

// A bright, short plate for the backbeat, staggered tape repeats and a longer
// modulated hall. The echo feeds the hall as well as the dry mix.
for (const [i, [id, name, cutoff, level]] of [
  ['plate', 'Studio plate', 219, .95], ['echo', 'Phone echo', 410, .82], ['hall', 'Winter garden', 276, .93],
].entries()) {
  group(id, number(channel) + ' · ' + name, i, 6);
  const fx = addTo(id);
  const send = fx('send', 'mixer.sendto', {}, {}, name);
  const feed = fx('cut', 'filter.svf', { in: send, cutoff }, { mode: 'highpass' });
  let wet;
  if (id === 'plate') {
    const walls = fx('reflections', 'delay', { in: feed, seconds: [.0171, .0235], feedback: .32 });
    const room = fx('plate', 'reverb', { in: walls, decay: .81, damping: .24, mix: .8 });
    wet = fx('top', 'filter.svf', { in: room, cutoff: 8640 });
  } else if (id === 'echo') {
    const repeats = fx('heads', 'delay', { in: feed, seconds: [30 / bpm, 45 / bpm], feedback: [.24, .32] });
    const dark = fx('dark', 'filter.svf', { in: repeats, cutoff: 3560 });
    const gain = curve(id, 'return', 'Echo · replies', [[0, 1], [7, 1.09], [8, .77], [22.9, .78], [23.68, 1.15],
      [24, .91], [31, 1.09], [32, .86], [39.6, 1.12], [40, .79], [48, .99], [55.8, 1.3], [56, 1.02],
      [64, .81], [71.57, 1.14], [72, .79], [87, .78], [88, 1], [101, 1.18], [104, 1.08]], .91);
    wet = fx('level', 'gain', { in: dark, gain });
  } else {
    const drift = fx('flutter', 'lfo', { frequency: [.219, .173], depth: [.0019, .0027], offset: [.041, .053] });
    const pre = fx('predelay', 'delay', { in: feed, seconds: drift, feedback: .08 });
    const space = fx('hall', 'reverb', { in: pre, decay: 3.75, damping: .38, mix: 1 });
    wet = fx('soften', 'filter.svf', { in: space, cutoff: 6220 });
  }
  strip(id, channel++, name, wet, 'mixer-sum', level, 0, id === 'echo' ? { hall: .43 } : {});
}

const sum = node('root', 'mixer-sum', 'mixer.sum', 'Mix',
  { in: buses.map(([id]) => id + ':audio') }, {}, { position: [1170, 662] });
const master = group('print', title + ' · master', 3, 6, { in: sum });
const fx = addTo(master);
const input = fx('input', 'group.input', {}, { port: 'in', kind: 'signal' });
const clear = fx('subsonic', 'filter.svf', { in: input, cutoff: 25, q: .68 }, { mode: 'highpass' });
const gain = curve(master, 'scene', 'Master · level', [[0, .7], [7, .77], [8, .82], [16, .84], [23.74, .84], [24, .65],
  [31.9, .69], [32, .74], [40, .85], [48, .78], [55.74, .78], [56, .6], [60, .65], [64, .73], [72, .86], [80, .89],
  [88, .8], [96, .72], [101.75, .64], [102, .63], [103.5, .6], [104.6, .35], [105.46, .06], [105.86, 0]], 1);
const level = fx('level', 'gain', { in: clear, gain });
const glue = fx('glue', 'compressor', { in: level, threshold: -11.2, ratio: 1.63, attack: .024, release: .148, knee: 6, makeup: 1.35 });
const tape = fx('tape', 'saturator', { in: glue, drive: 4.2, mix: .35, trim: -.65 });
const dc = fx('clean', 'dc.block', { in: tape, cutoff: 7 });
output(master, fx('ceiling', 'limiter', { in: dc, ceiling: -1.65, release: .087 }, { lookaheadMs: 5 }));
node('root', 'master', 'master', title, { audio: 'print:audio', bpm }, {}, { position: [1170, 1040] });

const document = {
  format: 1, revision: '0', nextId: String(nodes.length + connections.length + 1),
  data: {
    title, bpm, beats, tailBeats, durationSeconds: (beats + tailBeats) * 60 / bpm, key: 'D major',
    timeSignature: '4/4', sections,
    description: 'A winter synth-pop instrumental. A glass bell calls, a warm lead answers and a choir joins the last refrain. Play from beat zero or launch an eight-bar row in Live.',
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
