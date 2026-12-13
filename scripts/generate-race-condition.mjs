// node scripts/generate-race-condition.mjs [--render]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { score, scenes, bpm } from './songs/race-condition-score.mjs';
import { instruments } from './songs/race-condition-voices.mjs';
import { renderSong } from './songs/render-song.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const slug = 'race-condition', title = 'Race Condition';
const beats = scenes.length * 32, tailBeats = 8, length = beats + tailBeats;
const nodes = [], connections = [], editor = 'org.example.editor';
const array = v => Array.isArray(v) ? v : [v];

// A string denotes a signal (node or node:output), numbers are literal defaults.
// Several signals on the same input are summed by SQRCTL.
function node(parent, id, type, name, inputs = {}, data = {}, meta = {}) {
  const parameters = {};
  for (const [input, value] of Object.entries(inputs)) {
    const values = array(value);
    if (typeof values[0] === 'string') {
      for (const source of values) {
        const [from, output = 'out'] = source.split(':');
        connections.push({ id: 'rc-' + (connections.length + 1), from, output, to: id, input });
      }
    } else {
      assert(values.every(Number.isFinite), id + ' / ' + input);
      parameters[input] = values;
    }
  }
  nodes.push({ id, type, parent, name, incarnation: String(nodes.length + 1), parameters, data,
    metadata: Object.keys(meta).length ? { [editor]: meta } : {} });
  return id;
}
const group = (id, name, x, y, inputs) => node('root', id, 'group', name, inputs, {}, { position: [x * 390, y * 140] });
const number = n => String(n).padStart(2, '0');
const sendNames = ['hall', 'taps', 'room'];
function strip(parent, index, name, source, target, gain, pan = 0, amounts = {}) {
  const sends = {}, levels = {};
  for (const [key, level] of Object.entries(amounts)) {
    assert(sendNames.includes(key));
    sends[key + '-send'] = 'out';
    levels['send:' + key + '-send'] = level;
  }
  return node(parent, parent + '-strip', 'mixer.channel', number(index) + ' · ' + name,
    { ...(source ? { in: source } : {}), gain, pan, ...levels }, { target, sends }, { mixerOrder: index });
}
const output = (parent, source) => node(parent, parent + '-out', 'group.output', 'Audio',
  { in: source }, { port: 'audio', kind: 'signal' });
const addTo = parent => (id, type, inputs, data, name) =>
  node(parent, parent + '-' + id, type, name || id.replaceAll('-', ' '), inputs, data);
let lane = 70;
function curve(parent, id, label, pairs, idle) {
  const name = number(lane++) + ' · ' + label;
  const points = pairs.map(([bar, value]) => ({ beat: bar * 4, values: array(value) }));
  assert(points[0].beat === 0 && points.every((p, i) => p.beat <= length && (!i || p.beat > points[i - 1].beat)), name);
  return node(parent, parent + '-' + id, 'automation', name, {}, {
    patterns: [{ id, name: label, length, loop: false, interpolation: 'linear', points }],
    clips: [{ id, pattern: id, beat: 0, length, loop: false }], slots: [], idle: array(idle),
  });
}

node('', 'root', 'group', title);
const parts = score();
for (const [i, { id, name, bus, level, pan, sends, voices, build }] of instruments.entries()) {
  const track = number(i + 1) + ' · ' + name;
  group(id, track, i % 4, Math.floor(i / 4));
  const seq = node(id, id + '-notes', 'sequencer', track, {}, parts[id]);
  const synth = node(id, id + '-voice', 'instrument', name, { midi: seq }, { voices, pitchBendRange: 2 });
  const add = addTo(synth), post = addTo(id);
  const note = add('key', 'note');
  const pitch = note + ':pitch', gate = note + ':gate', velocity = note + ':velocity';
  const env = (key, attack, decay, sustain, release, decayCurve = -.52, attackCurve = 0) =>
    add(key, 'adsr.curved', { gate, attack, decay, sustain, release, attackCurve, decayCurve, releaseCurve: -.55 });
  const hit = (key, decay, decayCurve = -.6, attack = .0008) =>
    add(key, 'envelope.percussive', { trigger: gate, attack, decay, decayCurve });
  const times = (key, a, b) => add(key, 'multiply', { a, b });
  const plus = (key, a, b) => add(key, 'add', { a, b });
  const finish = (source, shape) => {
    const gain = times('touch', shape, velocity);
    output(synth, add('amplifier', 'gain', { in: source, gain }));
    return synth + ':audio';
  };
  const motion = (...args) => curve(id, ...args);
  const audio = build({ add, post, pitch, gate, velocity, env, hit, times, plus, finish, motion });
  const balance = id === 'bits' ? motion('scan', 'Packets · scan', [
    [0, pan], [4, .69], [8, -.61], [15, .55], [22, -.45], [31, .62], [39, -.54],
    [45, .64], [55, -.57], [62, .62], [63.5, 0], [64, 0], [67, -.56], [74, .66],
    [81, -.68], [86, .59], [90, -.45], [93, 0],
  ], pan) : pan;
  const channel = strip(id, i + 1, name, audio, bus === 'mixer-sum' ? bus : bus + '-strip', level, balance, sends);
  if (id === 'kick') output(id, channel);
}

// Group the processing as well as the instruments. The kick's post-fader tap
// drives two different recovery times, leaving the drum and FX tails alone.
for (const [i, [id, name, threshold, ratio, attack, release, makeup]] of [
  ['drums', 'Battery', -12, 2.2, .019, .085, .8],
  ['low', 'Low end', -22, 4, .0015, .075, 0],
  ['music', 'Ensemble', -17, 2.3, .003, .13, 0],
  ['air', 'Sound design', -16, 1.8, .026, .18, .4],
].entries()) {
  const duck = id === 'low' || id === 'music';
  group(id, number(21 + i) + ' · ' + name, i, 5.65, duck ? { key: 'kick:audio' } : {});
  const fx = addTo(id), input = strip(id, i + 21, name, null, '', 1);
  const detector = duck ? { sidechain: fx('detector', 'group.input', {}, { port: 'key', kind: 'signal' }) } : {};
  output(id, fx('pressure', 'compressor', { in: input, ...detector, threshold, ratio, attack, release, knee: 6, makeup }));
}

for (const [i, [id, name, highpass, lowpass, gain]] of [
  ['hall', 'Turbine hall', 235, 5700, .85],
  ['taps', '3 + 5 echo', 410, 3600, .68],
  ['room', 'Steel chamber', 300, 8500, .65],
].entries()) {
  group(id, number(25 + i) + ' · ' + name, i, 7.1);
  const fx = addTo(id);
  const send = fx('send', 'mixer.sendto', {}, {}, name);
  const dry = fx('rolloff', 'filter.svf', { in: send, cutoff: highpass }, { mode: 'highpass' });
  let wet;
  if (id === 'taps') {
    wet = fx('repeats', 'delay', { in: dry, seconds: [45 / bpm, 75 / bpm], feedback: [.46, .38] });
  } else {
    const hall = id === 'hall';
    const feed = hall ? fx('predelay', 'delay', { in: dry, seconds: [.031, .046], feedback: 0 }) : dry;
    wet = fx('space', 'reverb', { in: feed, decay: hall ? 6.1 : .68, damping: hall ? .46 : .34, mix: 1 });
  }
  const tone = fx('distance', 'filter.svf', { in: wet, cutoff: lowpass });
  strip(id, 25 + i, name, tone, 'score-strip', gain, 0, id === 'taps' ? { hall: .35 } : {});
}

// Duck the complete ensemble, including the returns, under the isolated
// transmission. Its dry signal still passes through Mixer Sum and the master.
const scoreBus = group('score', '28 · Scene levels', 3, 7.1, { stems: ['drums:audio', 'low:audio', 'music:audio', 'air:audio'] });
const feed = addTo(scoreBus)('input', 'group.input', {}, { port: 'stems', kind: 'signal' });
const shape = curve(scoreBus, 'shape', 'Scene levels', [
  [0, .66], [3, .6], [8, .75], [15.6, .8], [16, .86], [23.86, .84], [24, .93],
  [32, .91], [39.62, .96], [39.71, .04], [39.96, .04], [40, .49], [44, .54], [47.9, .65],
  [48, .72], [52, .78], [56, .84], [63.45, .94], [63.48, 0], [63.989, 0], [64, 1],
  [72, 1], [79.89, .93], [80, 1], [87.52, 1], [87.55, 0], [87.985, 0], [88, 1],
  [89, .9], [90, .64], [93, .6], [95, .53], [97.8, 0],
], 1);
strip(scoreBus, 28, 'Scene levels', feed, 'mixer-sum', shape);
const sum = node('root', 'mixer-sum', 'mixer.sum', 'Mix', {}, {}, { position: [0, 1220] });

// Re-read a live slice of the mix, with four-millisecond crossfades between
// taps. The taps all listen to the original signal, so no feedback accumulates.
const glitch = group('glitch', 'Packet loss', 1, 8.7, { mix: sum });
const buffer = addTo(glitch);
const dry = buffer('input', 'group.input', {}, { port: 'mix', kind: 'signal' });
let spliced = dry;
for (const tap of [1, 2, 3]) {
  const points = [[0, 0]];
  // [bar, sixteenth, fragment length in 32nds, number of repeats]
  for (const [bar, step, size, repeats] of [
    [15, 12, 1, 3], [23, 10, 2, 1], [31, 12, 1, 2], [55, 12, 1, 3],
    [67, 10, 1, 2], [71, 12, 1, 3], [79, 10, 2, 1], [83, 12, 1, 2], [86, 10, 1, 3],
  ]) {
    if (tap % size || tap > repeats * size) continue;
    const start = bar + step / 16 + tap / 32, end = start + size / 32;
    // Keep earlier taps selected while switching to the next one.
    const release = tap < repeats * size ? end + .003 : end;
    points.push([start - .001, 0], [start + .001, 1], [release - .001, 1], [release + .001, 0]);
  }
  const repeat = buffer('tap-' + tap, 'delay', { in: dry, seconds: tap * 60 / bpm / 8, feedback: 0 });
  const mix = curve(glitch, 'repeat-' + tap, 'Replay · ' + tap + '/32', points, 0);
  spliced = buffer('splice-' + tap, 'crossfade', { a: spliced, b: repeat, mix });
}
// Increasing the delay time just before the two blackouts pulls the pitch down.
const seconds = curve(glitch, 'brake', 'Clock · slowdown', [
  [0, .002], [39.34, .002], [39.67, .57], [39.9, .002], [87.33, .002], [87.53, .36], [87.8, .002],
], .002);
const tape = buffer('tape', 'delay', { in: spliced, seconds, feedback: 0 });
const slowed = buffer('subsonic', 'filter.svf', { in: tape, cutoff: 37 }, { mode: 'highpass' });
const mix = curve(glitch, 'drop', 'Clock · splice', [
  [0, 0], [39.33, 0], [39.34, 1], [39.62, 1], [39.7, 0], [87.32, 0], [87.33, 1], [87.52, 1], [87.55, 0],
], 0);
output(glitch, buffer('stop', 'crossfade', { a: spliced, b: slowed, mix }));

const bus = group('print', 'Master dynamics', 2, 8.7, { mix: 'glitch:audio' });
const fx = addTo(bus);
const input = fx('input', 'group.input', {}, { port: 'mix', kind: 'signal' });
const clean = fx('rumble', 'dc.block', { in: input, cutoff: 17 });
const glue = fx('glue', 'compressor', { in: clean, threshold: -11, ratio: 1.7, knee: 7, attack: .028, release: .16, makeup: .65 });
const color = fx('iron', 'saturator', { in: glue, drive: 3, mix: .2, trim: -.3 });
output(bus, fx('ceiling', 'limiter', { in: color, ceiling: -1.45, release: .078 }, { lookaheadMs: 5 }));
node('root', 'master', 'master', title + ' · ' + bpm, { audio: 'print:audio', bpm }, {}, { position: [1170, 1220] });

const document = {
  format: 1, revision: '0', nextId: String(nodes.length + connections.length + 1),
  data: {
    title, bpm, beats, tailBeats, durationSeconds: length * 60 / bpm, timeSignature: '4/4', key: 'D minor',
    description: 'Two clocks converge. An original cinematic electronic score in twelve scenes. Choose Arrange, return to beat zero and press Play.',
    sections: scenes.map((name, i) => ({ name, beat: i * 32, length: 32 })),
  }, nodes, connections,
};
assert.deepEqual(new Set(Object.keys(parts)), new Set(instruments.map(t => t.id)));
assert.equal(new Set(nodes.map(n => n.id)).size, nodes.length);
assert(nodes.length <= 512 && connections.length <= 2048);
assert(Buffer.byteLength(JSON.stringify(document)) < 1024 * 1024 - 1024);
const patchPath = path.join(root, 'examples', slug + '.json');
fs.writeFileSync(patchPath, JSON.stringify(document, null, 2) + '\n');
console.log(`${title} · ${nodes.length} nodes, ${connections.length} wires, ${lane - 70} automation lanes, ${length * 60 / bpm}s`);
if (process.argv.includes('--render')) renderSong({ root, slug, patchPath, document });
