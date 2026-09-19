// Original synthwave composition. No samples or external assets; run from any directory.
// node scripts/generate-afterimage.mjs [--render]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bpm = 100, beats = 256, tail = 8, seconds = (beats + tail) * 60 / bpm;
const nodes = [], connections = [], key = 'org.example.editor';
const params = values => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Array.isArray(v) ? v : [v]]));
function node(id, type, name, parameters = {}, data = {}, parent = 'root', position) {
  const n = { id, type, name, parent, parameters: params(parameters), data, metadata: {} };
  if (position) n.metadata[key] = { position };
  nodes.push(n);
  return id;
}
function wire(from, to, input = 'in', output = 'out') {
  connections.push({ id: `afterimage-wire-${connections.length + 1}`, from, output, to, input });
}
const note = (beat, duration, pitch, velocity = 90) => ({ beat, duration, note: pitch, velocity, channel: 0 });
const pattern = (id, name, length, notes) => ({ id, name, length, loop: true, notes: notes.sort((a, b) => a.beat - b.beat || a.note - b.note) });
const clip = (pattern, bar, bars, suffix = '') => ({ id: `${pattern}-${bar}${suffix}`, pattern, beat: bar * 4, length: bars * 4, offset: 0, loop: true, transpose: 0 });
function automation(id, name, points, idle, to, input, parent = 'root', position) {
  node(id, 'automation', name, {}, {
    patterns: [{ id: 'song', name, length: beats + tail, loop: false, interpolation: 'linear', points: points.map(([beat, value]) => ({ beat, values: Array.isArray(value) ? value : [value] })) }],
    slots: [], clips: [{ id: 'song', pattern: 'song', beat: 0, length: beats + tail, offset: 0, loop: false }], idle: [idle],
  }, parent, position);
  wire(id, to, input);
}

node('root', 'group', 'Afterimage', {}, {}, '');
node('master', 'master', 'Master · 100 BPM', { bpm }, {}, 'root', [1800, 420]);
node('mixer-sum', 'mixer.sum', 'Mix', {}, {}, 'root', [1000, 420]);
node('drums-bus', 'mixer.channel', '11 · Drums', { gain: 1 }, { target: 'mixer-sum' }, 'root', [560, 0]);
node('music-bus', 'mixer.channel', '12 · Synths', { gain: 1 }, { target: '' }, 'root', [560, 400]);
node('duck', 'compressor', 'Kick breathes through the synths', { threshold: -16, ratio: 2.8, knee: 6, attack: .004, release: .24 }, {}, 'root', [800, 620]);
wire('music-bus', 'duck'); wire('duck', 'mixer-sum');

node('hall-send', 'mixer.sendto', 'Hall', {}, {}, 'root', [560, 880]);
node('hall-lowcut', 'filter.svf', 'Keep the reverb clear', { cutoff: 330 }, { mode: 'highpass' }, 'root', [840, 900]);
node('hall', 'reverb', 'Midnight hall', { decay: 3.6, damping: .64, mix: 1 }, {}, 'root', [1100, 900]);
node('hall-return', 'mixer.channel', '13 · Hall return', { gain: .66 }, { target: 'mixer-sum' }, 'root', [1420, 900]);
wire('hall-send', 'hall-lowcut'); wire('hall-lowcut', 'hall'); wire('hall', 'hall-return');
node('echo-send', 'mixer.sendto', 'Echo', {}, {}, 'root', [560, 1220]);
node('echo', 'delay', 'Dotted eighth / quarter echo', { seconds: [.45, .6], feedback: [.34, .29] }, {}, 'root', [840, 1220]);
node('echo-tone', 'filter.svf', 'Dark echo', { cutoff: 2800 }, {}, 'root', [1100, 1220]);
node('echo-return', 'mixer.channel', '14 · Echo return', { gain: .65 }, { target: 'mixer-sum', sends: { 'hall-send': 'out' } }, 'root', [1420, 1220]);
nodes.at(-1).parameters['send:hall-send'] = [.2];
wire('echo-send', 'echo'); wire('echo', 'echo-tone'); wire('echo-tone', 'echo-return');

node('mix-dc', 'dc.block', 'Clean subsonics', { cutoff: 22 });
node('mix-glue', 'compressor', 'Gentle mix glue', { threshold: -13, ratio: 1.5, knee: 9, attack: .025, release: .18, makeup: 1.5 });
node('mix-tape', 'saturator', 'Soft tape colour', { drive: 2, trim: -1, mix: .16 });
node('mix-level', 'gain', 'Song fade', { gain: 1.2 });
node('mix-limit', 'limiter', 'Output ceiling · -1 dBFS', { ceiling: -1, release: .12 });
wire('mixer-sum', 'mix-dc'); wire('mix-dc', 'mix-glue'); wire('mix-glue', 'mix-tape');
wire('mix-tape', 'mix-level'); wire('mix-level', 'mix-limit'); wire('mix-limit', 'master', 'audio');
automation('song-fade', '90 · Fade in / dissolve', [[0, 0], [2, 1.2], [244, 1.2], [252, .8], [260, .16], [264, 0]], 0, 'mix-level', 'gain', 'root', [1200, 1580]);

// Each part is an inspectable group with its pattern bank, synth and mixer channel.
let partIndex = 0;
function part(id, title, { level = .1, wave = 'saw', voices = 4, attack = .003, decay = .25, sustain = .35, release = .2,
  cutoff = 2200, q = .707, mode = 'lowpass', detune = 0, second = .45, sub = 0, filterDepth = 0,
  filterDecay = .24, hall = 0, echo = 0, pan = 0, drums = false, pitchDrop = 0, body = 0, width = .5, chorus = false } = {}) {
  const order = ++partIndex, label = `${String(order).padStart(2, '0')} · ${title}`;
  node(id, 'group', label, {}, {}, 'root', [0, (order - 1) * 220]);
  const synth = `${id}-synth`, ch = `${id}-channel`;
  node(synth, 'instrument', title, {}, { voices }, id, [360, 0]);
  const add = (suffix, type, name, p = {}, d = {}) => node(`${id}-${suffix}`, type, name, p, d, synth);
  const w = (a, b, input = 'in', output = 'out') => wire(`${id}-${a}`, `${id}-${b}`, input, output);
  add('note', 'note', 'Pitch / gate / velocity');
  add('env', 'adsr', 'Amplitude contour', { attack, decay, sustain, release });
  w('note', 'env', 'gate', 'gate');
  const noisy = wave === 'noise';
  add('osc', noisy ? 'noise' : wave === 'pulse' ? 'pulse' : 'oscillator', 'Main oscillator',
    { amplitude: [level, level], ...(wave === 'pulse' ? { width } : {}) }, wave === 'saw' ? { wave } : {});
  if (!noisy) {
    if (detune) {
      add('tune-a', 'multiply', 'Slow stereo beating', { b: [2 ** (-detune / 1200), 2 ** (detune / 1200)] });
      w('note', 'tune-a', 'a', 'pitch'); w('tune-a', 'osc', 'frequency');
      add('osc-b', 'oscillator', 'Second saw', { amplitude: level * second }, { wave: 'saw' });
      add('tune-b', 'multiply', 'Opposite detune', { b: [2 ** (detune * .7 / 1200), 2 ** (-detune * .8 / 1200)] });
      w('note', 'tune-b', 'a', 'pitch'); w('tune-b', 'osc-b', 'frequency');
    } else w('note', 'osc', 'frequency', 'pitch');
    if (pitchDrop) {
      add('pitch-env', 'adsr', 'Kick pitch fall', { attack: 0, decay: .038, sustain: 0, release: .01 });
      add('pitch-depth', 'gain', 'Pitch fall in Hz', { gain: pitchDrop });
      w('note', 'pitch-env', 'gate', 'gate'); w('pitch-env', 'pitch-depth'); w('pitch-depth', 'osc', 'frequency');
    }
    if (sub) {
      add('sub', 'oscillator', 'Sine foundation', { amplitude: sub });
      w('note', 'sub', 'frequency', 'pitch');
    }
  }
  if (body) add('body', 'oscillator', 'Snare body', { frequency: 185, amplitude: body });
  add('filter', 'filter.svf', 'Tone', { cutoff, q }, { mode });
  w('osc', 'filter');
  if (detune) w('osc-b', 'filter');
  if (filterDepth) {
    add('filter-env', 'adsr', 'Filter pluck', { attack: .003, decay: filterDecay, sustain: .06, release: .2 });
    add('filter-depth', 'gain', 'Envelope opens the filter', { gain: filterDepth });
    add('filter-base', 'add', 'Cutoff plus envelope', { b: cutoff });
    w('note', 'filter-env', 'gate', 'gate'); w('filter-env', 'filter-depth');
    w('filter-depth', 'filter-base', 'a'); w('filter-base', 'filter', 'cutoff');
  }
  add('velocity', 'gain', 'Velocity envelope');
  w('env', 'velocity'); w('note', 'velocity', 'gain', 'velocity');
  add('amp', 'gain', 'Voice amplitude'); w('filter', 'amp');
  if (body) w('body', 'amp'); // Keep the low snare body out of the noise high-pass.
  if (sub) w('sub', 'amp');
  w('velocity', 'amp', 'gain');
  add('output', 'group.output', 'Audio', {}, { port: 'audio' }); w('amp', 'output');
  node(ch, 'mixer.channel', label, { gain: 1, pan, 'send:hall-send': hall, 'send:echo-send': echo },
    { target: drums ? 'drums-bus' : 'music-bus', sends: { 'hall-send': 'out', 'echo-send': 'out' } }, id, [740, 0]);
  nodes.at(-1).metadata[key].mixerOrder = order;
  if (chorus) {
    node(`${id}-ensemble`, 'delay', 'Slow stereo ensemble', { seconds: [.015, .021], feedback: .06 }, {}, id, [700, 300]);
    node(`${id}-ensemble-lfo`, 'lfo', 'Ensemble drift', { frequency: .23, depth: [.0018, .0024], offset: [.015, .021] }, {}, id, [360, 300]);
    node(`${id}-ensemble-mix`, 'crossfade', 'Ensemble blend', { mix: .22 }, {}, id, [1000, 0]);
    wire(synth, `${id}-ensemble`, 'in', 'audio'); wire(`${id}-ensemble-lfo`, `${id}-ensemble`, 'seconds');
    wire(synth, `${id}-ensemble-mix`, 'a', 'audio'); wire(`${id}-ensemble`, `${id}-ensemble-mix`, 'b');
    wire(`${id}-ensemble-mix`, ch);
  } else wire(synth, ch, 'in', 'audio');
  return { id, synth, ch, label, bank(patterns, clips, slots = patterns.map(p => p.id)) {
    // Short placements retain the harmony's global eight-bar phase.
    for (const c of clips) c.offset = c.beat % patterns.find(p => p.id === c.pattern).length;
    node(`${id}-sequence`, 'sequencer', label, {}, { patterns, slots, clips }, id, [0, 0]);
    wire(`${id}-sequence`, synth, 'midi');
  } };
}

const kick = part('kick', 'Velvet kick', { wave: 'sine', level: .39, voices: 2, attack: .001, decay: .22, sustain: 0, release: .045, cutoff: 2200, pitchDrop: 125, drums: true });
node('kick-sidechain', 'group.output', 'Kick detector', {}, { port: 'detector' }, 'kick', [760, 260]);
wire(kick.synth, 'kick-sidechain', 'in', 'audio'); wire('kick', 'duck', 'sidechain', 'detector');
const snare = part('snare', 'Dusty snare', { wave: 'noise', level: .32, body: .12, voices: 3, attack: .001, decay: .15, sustain: 0, release: .05, cutoff: 850, mode: 'highpass', hall: .2, drums: true });
const hat = part('hat', 'Closed hats', { wave: 'noise', level: .18, voices: 2, attack: .001, decay: .043, sustain: 0, release: .02, cutoff: 7200, mode: 'highpass', pan: .16, hall: .045, drums: true });
const openHat = part('open-hat', 'Open hats', { wave: 'noise', level: .13, voices: 2, attack: .002, decay: .22, sustain: 0, release: .07, cutoff: 6500, mode: 'highpass', pan: -.2, hall: .09, drums: true });
const bass = part('bass', 'Night drive bass', { wave: 'pulse', width: .42, level: .10, sub: .105, voices: 2, attack: .008, decay: .19, sustain: .58, release: .085, cutoff: 320, filterDepth: 1000, filterDecay: .17, q: .8 });
const chords = part('chords', 'Polaroid chords', { level: .12, voices: 12, detune: 7, attack: .012, decay: .42, sustain: .32, release: .22, cutoff: 800, filterDepth: 2400, filterDecay: .36, hall: .18, echo: .08, chorus: true });
const pad = part('pad', 'Horizon pad', { level: .042, voices: 12, detune: 10, second: .65, attack: .85, decay: 1.2, sustain: .8, release: 1.5, cutoff: 1250, hall: .42, chorus: true });
const arp = part('arp', 'Passing lights', { wave: 'pulse', width: .28, level: .10, voices: 3, attack: .004, decay: .18, sustain: .08, release: .16, cutoff: 1000, filterDepth: 2100, filterDecay: .14, pan: -.24, hall: .2, echo: .38 });
const lead = part('lead', 'Afterimage theme', { level: .23, voices: 3, detune: 4, second: .24, attack: .024, decay: .32, sustain: .62, release: .24, cutoff: 2700, filterDepth: 1300, filterDecay: .38, pan: .08, hall: .24, echo: .28 });
const bell = part('bell', 'Distant glints', { wave: 'sine', level: .08, voices: 3, attack: .006, decay: .65, sustain: 0, release: .65, cutoff: 4800, pan: .3, hall: .45, echo: .48 });

// Eight-bar harmonic cycle: Amaj9 — C#m9 — Emaj9 — B6(add9).
// Close upper voices move gently while the bass supplies the changing roots.
const harmony = [
  { name: 'Amaj9', root: 33, chord: [57, 59, 61, 64, 68], pad: [45, 52, 56, 61], arp: [64, 68, 71, 73, 76, 73, 71, 68] },
  { name: 'C#m9', root: 37, chord: [56, 59, 61, 63, 64], pad: [49, 56, 59, 64], arp: [63, 64, 68, 71, 75, 71, 68, 64] },
  { name: 'Emaj9', root: 40, chord: [56, 59, 63, 66, 68], pad: [52, 59, 63, 68], arp: [63, 66, 68, 71, 75, 71, 68, 66] },
  { name: 'B6(add9)', root: 35, chord: [54, 59, 61, 63, 68], pad: [47, 54, 61, 63], arp: [61, 63, 66, 68, 73, 68, 66, 63] },
];
const chordPattern = (id, title, hits) => pattern(id, title, 32, harmony.flatMap((h, i) => hits.flatMap(([b, d, v]) => h.chord.map((p, j) => note(i * 8 + b + j * .007, d, p, v + [0, -9, -4, -6, 2][j])))));
const keysMain = chordPattern('keys-main', 'Polaroid · syncopated ninths', [[0, 1.15, 91], [1.5, .72, 80], [2.75, .78, 86], [4, .95, 88], [5.5, .62, 79], [6.5, .38, 75], [7.25, .58, 84]]);
const keysSparse = chordPattern('keys-intro', 'Through the haze', [[0, 2.8, 69], [4.5, 2.1, 63]]);
const keysBreak = chordPattern('keys-break', 'Under the surface', [[0, 3, 72], [4, 2.8, 65]]);
const finalChord = pattern('keys-end', 'Home lights · C#m9', 8, [56, 59, 61, 63, 64].map((p, i) => note(i * .012, 5.6, p, 66 - i * 2)));
chords.bank([keysMain, keysSparse, keysBreak, finalChord], [clip('keys-intro', 0, 8), clip('keys-main', 8, 24), clip('keys-break', 32, 8), clip('keys-main', 40, 20), clip('keys-intro', 60, 2), clip('keys-end', 62, 2)]);

const padMain = pattern('pad-cycle', 'Horizon · eight-bar changes', 32, harmony.flatMap((h, i) => h.pad.map((p, j) => note(i * 8 + j * .02, 7.65, p, 70 - j * 3))));
const padEnd = pattern('pad-end', 'C#m9 · dissolve', 8, [49, 56, 59, 63, 64].map(p => note(0, 6, p, 59)));
pad.bank([padMain, padEnd], [clip('pad-cycle', 0, 62), clip('pad-end', 62, 2)]);
const bassPattern = (id, title, busy) => pattern(id, title, 32, harmony.flatMap((h, i) => {
  const hits = busy ? [[0, .65, 0], [.75, .44, 0], [1.5, .37, 12], [2, .65, 0], [3, .37, 7], [3.5, .35, 12], [4, .66, 0], [4.75, .44, 0], [5.5, .4, 12], [6, .63, 0], [7, .35, 7], [7.5, .36, i === 3 ? 2 : 12]] : [[0, 1.3, 0], [2, .7, 0], [3.5, .35, 12], [4, 1.3, 0], [6, .65, 0], [7.5, .34, 7]];
  return hits.map(([b, d, shift], j) => note(i * 8 + b, d, h.root + shift, [106, 84, 91, 99, 81, 88][j % 6]));
}));
bass.bank([bassPattern('bass-main', 'Root / octave engine', true), bassPattern('bass-light', 'Cruising', false), pattern('bass-end', 'Last C#', 8, [note(0, 4, 37, 83)])],
  [clip('bass-light', 8, 8), clip('bass-main', 16, 16), clip('bass-light', 36, 4), clip('bass-main', 40, 16), clip('bass-light', 56, 4), clip('bass-end', 62, 2)]);

// Drums have alternating accents, occasional anticipation, and one-bar transition fills.
const drumPattern = (id, title, bars, hits, pitch) => pattern(id, title, bars * 4, Array.from({ length: bars }, (_, bar) => hits(bar).map(([b, v, d = .22]) => note(bar * 4 + b, d, pitch, v))).flat());
const kickMain = drumPattern('kick-main', 'Four on the floor', 4, b => [[0, 114], [1, 99], [2, 109], [3, 101], ...(b === 3 ? [[3.5, 72, .18]] : [])], 33);
const kickLight = drumPattern('kick-light', 'Half-lit streets', 4, b => [[0, 108], [2, 103], ...(b % 2 ? [[3.5, 76]] : [])], 33);
kick.bank([kickMain, kickLight], [clip('kick-light', 8, 8), clip('kick-main', 16, 15), clip('kick-light', 31, 1), clip('kick-main', 40, 15), clip('kick-light', 55, 5)]);
const snareMain = drumPattern('snare-main', 'Backbeat / ghost', 4, b => [[1.018, 99], [3.018, 105], ...(b === 1 ? [[2.78, 34, .08]] : []), ...(b === 3 ? [[3.72, 47, .1]] : [])], 38);
const snareFill = pattern('snare-fill', 'Turn the corner', 4, [[1.018, 93], [2.5, 55], [3, 83], [3.5, 67], [3.75, 91]].map(([b, v]) => note(b, .16, 38, v)));
const snareBuild = pattern('snare-build', 'Coming back into focus', 16, Array.from({ length: 26 }, (_, i) => {
  const b = i < 8 ? i : i < 20 ? 8 + (i - 8) * .5 : 14 + (i - 20) * .25;
  return note(b, .12, 38, Math.min(92, 34 + i * 2));
}));
snare.bank([snareMain, snareFill, snareBuild], [clip('snare-main', 8, 7), clip('snare-fill', 15, 1), clip('snare-main', 16, 15), clip('snare-fill', 31, 1), clip('snare-build', 36, 4), clip('snare-main', 40, 15), clip('snare-fill', 55, 1), clip('snare-main', 56, 4)]);
const hats = drumPattern('hats-main', 'Eighth-note shimmer', 4, b => Array.from({ length: 8 }, (_, i) => [i * .5 + (i % 2 ? .025 : 0), [67, 86, 55, 78, 63, 88, 52, 74][(i + b * 2) % 8], .07]), 42);
const hatsSparse = drumPattern('hats-light', 'A little movement', 4, () => [[.53, 58, .07], [1.53, 66, .07], [2.53, 54, .07], [3.53, 63, .07]], 42);
hat.bank([hats, hatsSparse], [clip('hats-light', 4, 4), clip('hats-main', 8, 24), clip('hats-light', 36, 4), clip('hats-main', 40, 20)]);
openHat.bank([drumPattern('open-main', 'Offbeat air', 4, b => [[1.53, 74, .3], [3.53, b % 2 ? 87 : 70, .3]], 46)], [clip('open-main', 16, 15), clip('open-main', 40, 15)]);

const arpMain = pattern('arp-main', 'Reflections in the window', 32, harmony.flatMap((h, i) => Array.from({ length: 16 }, (_, j) => note(i * 8 + j * .5 + (j % 2 ? .02 : 0), .22, h.arp[j % 8], [71, 53, 60, 49, 76, 52, 62, 48][j % 8]))));
const arpSparse = pattern('arp-air', 'Occasional reflections', 32, harmony.flatMap((h, i) => [1.5, 3.5, 5, 7].map((b, j) => note(i * 8 + b, .3, h.arp[j * 2], 57 + j * 3))));
arp.bank([arpMain, arpSparse], [clip('arp-air', 4, 4), clip('arp-air', 12, 4), clip('arp-main', 16, 16), clip('arp-air', 32, 8), clip('arp-main', 40, 16), clip('arp-air', 56, 4)]);

// A singable, independent theme, with space for the delay to answer each phrase.
const melody = [
  [0, .85, 76], [1.5, .4, 73], [2.25, .65, 71], [3.5, 1.15, 68], [5.5, .4, 71], [6.25, 1.25, 73],
  [8.5, .7, 75], [9.5, .65, 76], [10.75, 1.25, 71], [12.5, .5, 68], [13.5, 1.65, 64],
  [16, 1.3, 68], [17.75, .5, 71], [18.5, .8, 75], [20, 1.5, 78], [22, 1.25, 76],
  [24.5, .75, 75], [25.5, .5, 73], [26.5, .7, 71], [28, 1.2, 66], [30, 1.4, 68],
];
const theme = pattern('theme', 'Afterimage · main theme', 32, melody.map(([b, d, p], i) => note(b, d, p, [89, 80, 84, 92, 77, 87][i % 6])));
const lift = pattern('theme-lift', 'The last lights', 32, melody.map(([b, d, p], i) => note(b, d, (i >= 11 && i <= 15) ? [71, 73, 76, 80, 78][i - 11] : p, 88 + i % 3 * 3)));
const teaser = pattern('theme-teaser', 'A memory of the theme', 32, [[4, 1.4, 76], [6, 1.3, 73], [12, 1.8, 71], [20, 1.8, 68], [28, 2, 66]].map(([b, d, p]) => note(b, d, p, 65)));
lead.bank([theme, lift, teaser], [clip('theme-teaser', 8, 8), clip('theme', 16, 16), clip('theme-teaser', 32, 8), clip('theme', 40, 8), clip('theme-lift', 48, 8)]);
bell.bank([pattern('glints', 'High lights', 32, harmony.flatMap((h, i) => [note(i * 8 + 2.5, .6, h.arp[4] + 12, 67), note(i * 8 + 6.5, .6, h.arp[2] + 12, 58)]))], [clip('glints', 24, 8), clip('glints', 48, 8), clip('glints', 60, 2)]);

// Slow colour changes and a genuine kick sidechain make the arrangement breathe.
automation('chords-colour', '80 · Chord warmth', [[0, 400], [16, 650], [32, 900], [64, 1250], [120, 1550], [128, 420], [144, 650], [156, 2000], [160, 1400], [192, 1700], [224, 1000], [248, 500], [264, 400]], 900, 'chords-filter-base', 'b', chords.synth);
automation('pad-colour', '81 · Horizon opens', [[0, 620], [32, 1300], [96, 1700], [128, 950], [160, 1900], [224, 1100], [264, 450]], 1200, 'pad-filter', 'cutoff', pad.synth);
automation('arp-colour', '82 · Reflections brighten', [[0, 600], [64, 1300], [128, 750], [156, 1700], [160, 1200], [216, 1900], [256, 500]], 1000, 'arp-filter-base', 'b', arp.synth);
for (const [index, n] of nodes.entries()) {
  n.incarnation = String(index + 1);
  if (n.type === 'mixer.channel' && !n.metadata[key]?.mixerOrder) n.metadata[key] = { ...n.metadata[key], mixerOrder: 11 + ['drums-bus', 'music-bus', 'hall-return', 'echo-return'].indexOf(n.id) };
}

const document = {
  format: 1, revision: '0', nextId: String(nodes.length + connections.length + 1),
  data: {
    title: 'Afterimage', description: 'An original instrumental synthwave demo: warm ninth chords, rounded bass, dusty drums and a melody disappearing into stereo echoes. Open Arrange, return to beat 0 and press Play. All ten instruments are synthesized and editable.',
    bpm, beats, tailBeats: tail, durationSeconds: seconds, key: 'C# minor / E major', timeSignature: '4/4',
    sections: [
      { name: 'Through the haze', beat: 0, length: 32 }, { name: 'Night drive', beat: 32, length: 32 },
      { name: 'Afterimage', beat: 64, length: 64 }, { name: 'Under the surface', beat: 128, length: 32 },
      { name: 'The last lights', beat: 160, length: 64 }, { name: 'Dissolve', beat: 224, length: 32 },
    ],
  }, nodes, connections,
};

const patchPath = path.join(root, 'examples/afterimage.json');
fs.writeFileSync(patchPath, JSON.stringify(document, null, 2) + '\n');
console.log(`Afterimage: ${nodes.length} nodes, ${connections.length} connections, 64 bars at ${bpm} BPM (${seconds.toFixed(1)} seconds including tail).`);

if (process.argv.includes('--render')) {
  const out = path.join(root, 'out'); fs.mkdirSync(out, { recursive: true });
  const native = process.env.SQRCTL_NATIVE || path.join(root, 'build/native', process.platform === 'win32' ? 'sqrctl.exe' : 'sqrctl');
  const floatPath = path.join(out, 'afterimage-float.wav');
  const result = spawnSync(native, ['--patch', patchPath, '--render', floatPath, '--seconds', String(seconds)], { encoding: 'utf8', windowsHide: true });
  if (result.error || result.status !== 0) throw result.error || new Error(result.stderr);
  const bytes = fs.readFileSync(floatPath), samples = (bytes.length - 44) / 4;
  // Deliver a universally playable PCM16 WAV; the float master stays alongside it.
  const pcm = Buffer.alloc(44 + samples * 2);
  bytes.copy(pcm, 0, 0, 44);
  pcm.writeUInt32LE(pcm.length - 8, 4); pcm.writeUInt16LE(1, 20); pcm.writeUInt32LE(48000 * 4, 28);
  pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.writeUInt32LE(samples * 2, 40);
  let peak = 0, sum = 0, dc = 0, tailPeak = 0, rng = 0x41465452;
  const random = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
  const sections = document.data.sections.map(s => ({ name: s.name, startSeconds: s.beat * .6, endSeconds: (s.beat + s.length) * .6, peak: 0, sum: 0, samples: 0 }));
  for (let i = 0; i < samples; i++) {
    const v = bytes.readFloatLE(44 + i * 4);
    if (!Number.isFinite(v) || Math.abs(v) > 1) throw new Error(`Invalid/clipped audio at sample ${i}: ${v}`);
    peak = Math.max(peak, Math.abs(v)); sum += v * v; dc += v;
    if (i >= samples - 9600) tailPeak = Math.max(tailPeak, Math.abs(v));
    const time = i / 96000, section = sections.find(s => time >= s.startSeconds && time < s.endSeconds);
    if (section) { section.peak = Math.max(section.peak, Math.abs(v)); section.sum += v * v; section.samples++; }
    const dither = v === 0 ? 0 : random() - random();
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767 + dither))), 44 + i * 2);
  }
  const db = v => Number((20 * Math.log10(Math.max(1e-12, v))).toFixed(2));
  const report = { title: 'Afterimage', seconds, sampleRate: 48000, channels: 2, peakDbFS: db(peak), rmsDbFS: db(Math.sqrt(sum / samples)), dcOffset: dc / samples, final100msPeakDbFS: db(tailPeak),
    sections: sections.map(({ name, startSeconds, endSeconds, peak, sum, samples }) => ({ name, startSeconds, endSeconds, peakDbFS: db(peak), rmsDbFS: db(Math.sqrt(sum / samples)) })) };
  fs.writeFileSync(path.join(out, 'afterimage.wav'), pcm);
  fs.writeFileSync(path.join(out, 'afterimage-render.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  console.log(`Playable render: ${path.join(out, 'afterimage.wav')}`);
}
