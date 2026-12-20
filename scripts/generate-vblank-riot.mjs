// node scripts/generate-vblank-riot.mjs [--deep] [--render | --sync]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bpm, scenes, score } from './songs/vblank-riot-score.mjs';
import { instruments } from './songs/vblank-riot-voices.mjs';
import { deepKick } from './songs/vblank-riot-kick.mjs';
import { createSongGraph } from './songs/song-graph.mjs';
import { renderSong } from './songs/render-song.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const deep = process.argv.includes('--deep');
const title = deep ? 'VBLANK RIOT (Deep Kick Mix)' : 'VBLANK RIOT';
const slug = deep ? 'vblank-riot-deep' : 'vblank-riot';
const beats = scenes.length * 32, lookaheadMs = 4;
const { node, group, number, strip, output, curve, addTo, instrument, nodes, connections } =
  createSongGraph('vr', beats, ['hall', 'room', 'taps']);

node('', 'root', 'group', title);
const parts = score(deep);
for (const [i, original] of instruments.entries()) {
  const part = deep && original.id === 'kick' ? deepKick : original;
  const { id, name, bus, level, pan, sends } = part;
  const track = number(i + 1) + ' · ' + name;
  group(id, track, i % 4, Math.floor(i / 4));
  const { audio, motion } = instrument(part, track, parts[id]);
  const position = id === 'chip' ? motion('scan', 'Copper · pan', [[0,-.35], [2,.47], [4,-.54], [7,.44], [32,.36],
    [36,-.42], [40,.38], [59,-.55], [63,.48], [68,-.46], [72,.51], [76,-.38], [79,.48], [88,-.28], [96,.33],
    [104,-.46], [106,.45], [108,-.31], [111,.54], [120,-.3], [128,.42], [142,-.62], [142.4,.63]], pan) : pan;
  let source = audio;
  if (deep && id === 'bass') {
    // Let the new kick own the sub during the long overlapping bass notes.
    const cutoff = motion('space', 'Undertow · kick space', [
      [0, 20], [3.95, 20], [4, 115], [7, 115], [8, 92], [55.6, 92],
      [56, 20], [63.94, 20], [64, 117], [76, 117], [80, 92], [103.6, 92],
      [104, 20], [107.96, 20], [108, 117], [112, 92],
    ], 92);
    source = addTo(id)('space-filter', 'filter.svf', { in: audio, cutoff, q: .64 }, { mode: 'highpass' });
  }
  strip(id, i + 1, name, source, bus === 'mixer-sum' ? bus : bus + '-strip', level, position, sends);
  if (id === 'kick') output(id, 'kick-voice:punch');
}

// Three filtered stereo returns. The dotted echo feeds the long reverb.
for (const [i, [id, name, hp, lp, level]] of [
  ['hall', 'Exhibition hall', 280, 5400, .78],
  ['room', 'Concrete walls', 425, 8700, .64],
  ['taps', '3 + 5 ticks', 360, 4050, .77],
].entries()) {
  group(id, number(20 + i) + ' · ' + name, i, 5.3);
  const fx = addTo(id);
  const send = fx('send', 'mixer.sendto', {}, {}, name);
  const thin = fx('low-cut', 'filter.svf', { in: send, cutoff: hp }, { mode: 'highpass' });
  let wet;
  if (id === 'taps') {
    wet = fx('echo', 'delay', { in: thin, seconds: [45 / bpm, 75 / bpm], feedback: [.41, .34] });
  } else {
    const hall = id === 'hall';
    const feed = hall ? fx('predelay', 'delay', { in: thin, seconds: [.031, .042], feedback: 0 }) : thin;
    wet = fx('space', 'reverb', { in: feed, mix: 1, decay: hall ? 4.65 : .52, damping: hall ? .44 : .29 });
  }
  const tone = fx('high-cut', 'filter.svf', { in: wet, cutoff: lp });
  strip(id, 20 + i, name, tone, 'air-strip', level, 0, id === 'taps' ? { hall: .3 } : {});
}
const port = (fx, name) => fx(name, 'group.input', {}, { port: name, kind: 'signal' });
for (const [i, [id, name, threshold, ratio, attack, release]] of [
  ['beat', 'Drum kit', -6, 2, .021, .075],
  ['music', 'Synths', -12, 3.2, .0007, .067],
  ['air', 'Space', -9, 2.4, .001, .088],
].entries()) {
  group(id, number(23 + i) + ' · ' + name, i, 6.65, i ? { key: 'kick:audio' } : {});
  const fx = addTo(id), input = strip(id, 23 + i, name, null, '', 1);
  const key = i ? { sidechain: port(fx, 'key') } : {};
  output(id, fx('pressure', 'compressor', { in: input, ...key, threshold, ratio, attack, release, knee: 4 }));
}

// Cut the music and both reverbs under the radio ID. Pull the bass out
// of the builds just before the kick lands at full bandwidth.
group('show', '26 · Blanking interval', 3, 6.65, { mix: ['beat:audio', 'music:audio', 'air:audio'] });
const scene = addTo('show');
const cutoff = curve('show', 'filter', 'Bass cut', [
  [0,24], [4,27], [6.9,450], [7.6,22], [15.2,22], [15.92,196], [16,22],
  [22.9,22], [23.8,380], [23.99,22], [37,22], [39.5,450], [39.85,22],
  [54.6,22], [55.47,345], [55.8,22], [72.7,22], [76,181], [78.9,655], [79.7,22],
  [95,22], [95.75,255], [95.95,22], [103.5,22], [104,64], [108,35], [111.5,450], [111.95,22],
  [126,22], [127.8,220], [127.99,22], [138.7,22], [139.75,373], [139.95,22],
], 22);
const carved = scene('sweep', 'filter.svf', { in: port(scene, 'mix'), cutoff, q: .68 }, { mode: 'highpass' });
const levels = curve('show', 'brightness', 'Scene cuts', [
  [0,.69], [1,.51], [4,.55], [5,.73], [6.94,.97], [6.99,0], [7.988,0], [8,1], [15.89,1], [15.93,0], [15.99,0], [16,1],
  [23.75,1], [23.81,.1], [23.96,.1], [24,1], [39.48,1], [39.51,0], [39.99,0], [40,1],
  [55.45,1], [55.5,0], [55.99,0], [56,.63], [57,.45], [59,.51], [63.96,.65], [64,.8], [72,.91], [78.94,1], [78.99,0], [79.99,0], [80,1],
  [95.73,1], [95.78,0], [95.99,0], [96,1], [103.46,1], [103.51,0], [103.99,0], [104,.6],
  [108,.78], [111.46,1], [111.51,0], [111.99,0], [112,1], [139.73,1], [139.79,0], [139.99,0], [140,1],
  [141,.9], [142.35,.76], [143.5,.18], [143.85,0],
], 1);
strip('show', 26, 'Blanking interval', carved, 'mixer-sum', levels);
const sum = node('root', 'mixer-sum', 'mixer.sum', 'Mix', {}, {}, { position: [0, 1150] });
group('print', 'Pressing', 1, 8.2, { mix: sum });
const master = addTo('print');
const clean = master('dc', 'dc.block', { in: port(master, 'mix'), cutoff: 11 });
const glue = master('glue', 'compressor', { in: clean, threshold: -6, ratio: 1.65, knee: 4, attack: .023, release: .106 });
const color = master('desk', 'saturator', { in: glue, drive: 3.6, mix: .75, trim: .6 });
const ac = master('coupling', 'dc.block', { in: color, cutoff: 8 });
output('print', master('ceiling', 'limiter', { in: ac, ceiling: -1.45, release: .055 }, { lookaheadMs }));
node('root', 'master', 'master', title + ' · ' + bpm, { audio: 'print:audio', bpm }, {}, { position: [780, 1150] });

const document = {
  format: 1, revision: '0', nextId: String(nodes.length + connections.length + 1),
  data: {
    title, bpm, beats, tailBeats: 0, durationSeconds: beats * 60 / bpm, timeSignature: '4/4', key: 'G minor',
    description: '192 BPM gabber for a Stroboholics demo. Every eight bars is ten seconds. Play from beat zero in Arrange.',
    sections: scenes.map((name, i) => ({ name, beat: i * 32, length: 32 })),
  }, nodes, connections,
};
assert.deepEqual(new Set(Object.keys(parts)), new Set(instruments.map(p => p.id)));
assert.equal(new Set(nodes.map(n => n.id)).size, nodes.length);
assert(nodes.length <= 512 && connections.length <= 2048);
assert(Buffer.byteLength(JSON.stringify(document)) < 1024 * 1024 - 1024);
const patchPath = path.join(root, 'examples', slug + '.json');
fs.writeFileSync(patchPath, JSON.stringify(document, null, 2) + '\n');
console.log(title, nodes.length, 'nodes,', connections.length, 'connections,', document.data.durationSeconds, 'seconds');
if (process.argv.includes('--render')) renderSong({ root, slug, patchPath, document });

// A demo can read one array per effect without parsing the synth graph.
// Section boundaries follow the grid. Triggers include the limiter delay.
if (process.argv.includes('--render') || process.argv.includes('--sync')) {
  const sampleRate = 48000, framesPerBeat = sampleRate * 60 / bpm;
  const latencyFrames = lookaheadMs * sampleRate / 1000;
  const triggers = {};
  for (const id of ['kick', 'back', 'snare', 'stab', 'hoover', 'lead', 'radio', 'crash', 'boom']) {
    const { clips, patterns } = parts[id];
    const hits = clips.flatMap(clip => patterns.find(p => p.id === clip.pattern).notes.map(n =>
      Math.round((clip.beat + n.beat) * framesPerBeat) + latencyFrames));
    triggers[id] = [...new Set(hits)]; // one cue per chord
  }
  const sync = {
    title, bpm, sampleRate, framesPerBeat, latencyFrames, totalFrames: beats * framesPerBeat,
    sections: document.data.sections.map(({ name, beat }) => ({ name, frame: beat * framesPerBeat })),
    triggers,
  };
  fs.mkdirSync(path.join(root, 'out'), { recursive: true });
  fs.writeFileSync(path.join(root, 'out', slug + '-sync.json'), JSON.stringify(sync, null, 2) + '\n');
}
