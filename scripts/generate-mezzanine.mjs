// Original, deliberately uneventful elevator bossa. No samples or external assets.
// node scripts/generate-mezzanine.mjs [--render]
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { renderSong } from './songs/render-song.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bpm = 112, beats = 288, tail = 8, nodes = [], connections = [], key = 'org.example.editor';
const factory = JSON.parse(fs.readFileSync(path.join(root, 'web/src/presets/library.json')));
const array = v => Array.isArray(v) ? v : [v];
function node(id, type, name, parameters = {}, data = {}, parent = 'root', position) {
  nodes.push({ id, type, name, parent, parameters: Object.fromEntries(Object.entries(parameters).map(([k, v]) => [k, array(v)])),
    data, metadata: position ? { [key]: { position } } : {} }); return id;
}
function wire(from, to, input = 'in', output = 'out') { connections.push({ id: `mz-${connections.length + 1}`, from, to, input, output }); }
function automation(id, name, points, to, input) {
  node(id, 'automation', name, {}, { patterns: [{ id: 'motion', name, length: beats + tail, loop: false, interpolation: 'linear', points: points.map(([beat, v]) => ({ beat, values: array(v) })) }],
    slots: [], clips: [{ id: 'motion', pattern: 'motion', beat: 0, length: beats + tail, loop: false }], idle: array(points[0][1]) }, nodes.find(n => n.id === to).parent);
  wire(id, to, input);
}
const note = (beat, duration, pitch, velocity = 72) => ({ beat, duration, note: pitch, velocity, channel: 0 });
const pattern = (id, name, length, notes) => ({ id, name, length, loop: true,
  notes: notes.sort((a, b) => a.beat - b.beat || a.note - b.note).map(n => ({ ...n, duration: Math.min(n.duration, length - n.beat) })) });
const clip = (pattern, bar, bars, offset = 0) => ({ id: `${pattern}-${bar}`, pattern, beat: bar * 4, length: bars * 4, offset, loop: true });
node('root', 'group', 'Mezzanine', {}, {}, '');
node('master', 'master', 'Master · 112 BPM', { bpm }, {}, 'root', [1700, 320]);
node('mixer-sum', 'mixer.sum', 'Lobby mix', {}, {}, 'root', [700, 320]);
node('mix-dc', 'dc.block', 'Rumble cleanup', { cutoff: 22 });
node('mix-glue', 'compressor', 'Soft background glue', { threshold: -18, ratio: 1.5, knee: 10, attack: .025, release: .22, makeup: 1 });
node('mix-tape', 'saturator', 'Polished and harmless', { drive: 2, trim: -1, mix: .12 });
node('mix-fade', 'gain', 'Welcome / goodbye');
node('mix-limit', 'limiter', 'Sample ceiling · -1.2 dBFS', { ceiling: -1.2, release: .16 }, { lookaheadMs: 5 });
wire('mixer-sum', 'mix-dc'); wire('mix-dc', 'mix-glue'); wire('mix-glue', 'mix-tape'); wire('mix-tape', 'mix-fade'); wire('mix-fade', 'mix-limit'); wire('mix-limit', 'master', 'audio');
automation('master-fade', '90 · Automatic doors', [[0, .25], [2, 1.65], [280, 1.65], [288, 1.35], [292, .6], [295, 0], [296, 0]], 'mix-fade', 'gain');

let trackIndex = 0;
function track(id, title, gain, pan = 0) {
  const index = ++trackIndex, name = `${String(index).padStart(2, '0')} · ${title}`;
  node(id, 'group', name, {}, {}, 'root', [0, (index - 1) * 205]);
  const channel = node(`${id}-channel`, 'mixer.channel', name, { gain, pan }, { target: 'mixer-sum' }, id, [980, 20]);
  nodes.at(-1).metadata[key].mixerOrder = index;
  return { id, channel, name };
}
function fromPreset(t, slug, controls = {}) {
  const p = factory.find(p => p.id === `sqrctl.${slug}`); assert(p, slug);
  const map = id => `${t.id}-${id}`;
  for (const saved of p.graph.nodes) {
    const n = structuredClone(saved); n.id = map(n.id); n.parent = n.parent ? map(n.parent) : t.id;
    if (saved.id === p.graph.root) { n.parameters = Object.fromEntries(Object.entries(controls).map(([k, v]) => [k, array(v)])); n.metadata[key] = { ...n.metadata[key], position: [430, 20] }; }
    nodes.push(n);
  }
  for (const e of p.graph.connections) wire(map(e.from), map(e.to), e.input, e.output);
  return map(p.graph.root);
}
function bank(t, patterns, clips, destination) {
  const seq = node(`${t.id}-sequence`, 'sequencer', t.name, {}, { patterns, slots: patterns.map(p => p.id), clips }, t.id, [0, 20]);
  wire(seq, destination, 'midi');
}
function voice(t, voices = 3) {
  const synth = node(`${t.id}-synth`, 'instrument', t.name, {}, { voices, pitchBendRange: 2 }, t.id, [430, 20]);
  const id = suffix => `${t.id}-${suffix}`;
  const add = (suffix, type, p = {}, d = {}) => node(id(suffix), type, suffix, p, d, synth);
  const w = (a, b, input = 'in', output = 'out') => wire(id(a), id(b), input, output);
  add('note', 'note');
  const env = (attack, decay, sustain, release) => { add('env', 'adsr', { attack, decay, sustain, release }); w('note', 'env', 'gate', 'gate'); };
  const finish = (source, squared = false) => {
    if (squared) { add('curve', 'multiply'); w('env', 'curve', 'a'); w('env', 'curve', 'b'); }
    add('touch', 'gain'); w(squared ? 'curve' : 'env', 'touch'); w('note', 'touch', 'gain', 'velocity');
    add('amp', 'gain'); w(source, 'amp'); w('touch', 'amp', 'gain');
    add('output', 'group.output', {}, { port: 'audio', kind: 'signal' }); w('amp', 'output'); return synth;
  };
  return { synth, add, w, env, finish };
}

// Mellow synthesized flute: breath, a few harmonics and very small pitch motion.
const flute = track('flute', 'A tune you nearly remember', .95, .06), fv = voice(flute);
fv.add('vibrato', 'lfo', { frequency: 5.1, depth: .0022 });
fv.add('vibrato-hz', 'multiply'); fv.w('vibrato', 'vibrato-hz', 'a'); fv.w('note', 'vibrato-hz', 'b', 'pitch');
fv.add('fundamental', 'oscillator', { amplitude: .18 }); fv.w('note', 'fundamental', 'frequency', 'pitch'); fv.w('vibrato-hz', 'fundamental', 'frequency');
fv.add('overtone-pitch', 'gain', { gain: 2 }); fv.w('note', 'overtone-pitch', 'in', 'pitch');
fv.add('overtone', 'oscillator', { amplitude: .025 }); fv.w('overtone-pitch', 'overtone', 'frequency');
fv.add('breath', 'noise', { amplitude: .022 }); fv.add('breath-band', 'filter.svf', { cutoff: 1900, q: .7 }, { mode: 'bandpass' }); fv.w('breath', 'breath-band');
fv.add('tone', 'filter.svf', { cutoff: 3400, q: .58 }, { mode: 'lowpass' });
for (const source of ['fundamental', 'overtone', 'breath-band']) fv.w(source, 'tone');
fv.env(.028, .22, .76, .12); const fluteSynth = fv.finish('tone');
node('flute-room', 'reverb', 'Polite studio air', { decay: 1.1, damping: .72, mix: .19 }, {}, flute.id); wire(fluteSynth, 'flute-room', 'in', 'audio'); wire('flute-room', flute.channel);

const guitar = track('guitar', 'Nylon-style bossa chords', .96, -.23);
const guitarSynth = fromPreset(guitar, 'plucked-string', { decay: 1.15, brightness: .3, level: .85 });
node('guitar-tone', 'filter.svf', 'Soft fingertips', { cutoff: 3600, q: .55 }, { mode: 'lowpass' }, guitar.id); wire(guitarSynth, 'guitar-tone', 'in', 'audio');
node('guitar-room', 'reverb', 'Small wood room', { decay: .65, damping: .8, mix: .1 }, {}, guitar.id); wire('guitar-tone', 'guitar-room'); wire('guitar-room', guitar.channel);

const piano = track('piano', 'Quiet suitcase cushions', .84, .18);
const ep = fromPreset(piano, 'amber-suitcase', { bark: .6, bell: .3, decay: 3.8, release: .16, drive: 2.5, tone: 3600, tremolo: .1, rate: 3.7, chorus: .1, room: .12, roomTime: .9 }); wire(ep, piano.channel, 'in', 'audio');

const bass = track('bass', 'Root / fifth / repeat', 1), bv = voice(bass, 2);
bv.add('fundamental', 'oscillator', { amplitude: .27 }); bv.w('note', 'fundamental', 'frequency', 'pitch');
bv.add('overtone-pitch', 'gain', { gain: 2 }); bv.w('note', 'overtone-pitch', 'in', 'pitch');
bv.add('overtone', 'oscillator', { amplitude: .035 }); bv.w('overtone-pitch', 'overtone', 'frequency');
bv.add('sum', 'add'); bv.w('fundamental', 'sum', 'a'); bv.w('overtone', 'sum', 'b');
bv.env(.007, .34, .27, .1); const bassSynth = bv.finish('sum'); wire(bassSynth, bass.channel, 'in', 'audio');

const kick = track('kick', 'Felt kick', .48);
const kickSynth = fromPreset(kick, 'deep-kick', { tune: 53, sweep: 43, attack: .002, decay: .16, release: .06, level: .8 }); wire(kickSynth, kick.channel, 'in', 'audio');
const rim = track('rim', 'Soft wood clicks', .65, -.1), rv = voice(rim, 2);
rv.add('wood-a', 'oscillator', { frequency: 710, amplitude: .12 }); rv.add('wood-b', 'oscillator', { frequency: 1097, amplitude: .055 });
rv.add('wood', 'add'); rv.w('wood-a', 'wood', 'a'); rv.w('wood-b', 'wood', 'b');
rv.env(.001, .036, 0, .02); const rimSynth = rv.finish('wood', true); wire(rimSynth, rim.channel, 'in', 'audio');
const shaker = track('shaker', 'Straight eighth-note shaker', .23, .27);
const shakerSynth = fromPreset(shaker, 'crisp-hat', { cutoff: 4600, decay: .075, attack: .003, release: .02, level: .6 });
node('shaker-tone', 'filter.svf', 'Soft sand', { cutoff: 10500, q: .5 }, { mode: 'lowpass' }, shaker.id); wire(shakerSynth, 'shaker-tone', 'in', 'audio'); wire('shaker-tone', shaker.channel);
const conga = track('conga', 'Understated hand drum', .47, -.3), cv = voice(conga, 3);
cv.add('skin', 'oscillator', { amplitude: .16 }); cv.w('note', 'skin', 'frequency', 'pitch');
cv.add('skin-pitch', 'gain', { gain: 1.58 }); cv.w('note', 'skin-pitch', 'in', 'pitch');
cv.add('edge', 'oscillator', { amplitude: .04 }); cv.w('skin-pitch', 'edge', 'frequency');
cv.add('sum', 'add'); cv.w('skin', 'sum', 'a'); cv.w('edge', 'sum', 'b');
cv.env(.002, .22, 0, .06); const congaSynth = cv.finish('sum', true);
node('conga-room', 'reverb', 'Hand drum room', { decay: .45, damping: .8, mix: .09 }, {}, conga.id); wire(congaSynth, 'conga-room', 'in', 'audio'); wire('conga-room', conga.channel);

// Sunny, familiar changes. AABA, with a four-bar welcome and a four-bar goodbye.
const C = { name: 'C6/9', root: 36, chord: [52, 57, 62, 67] };
const CM = { name: 'Cmaj9', root: 36, chord: [52, 55, 59, 62] };
const D = { name: 'Dm9', root: 38, chord: [53, 57, 60, 64] };
const G = { name: 'G13', root: 31, chord: [53, 57, 59, 64] };
const A = { name: 'A7', root: 33, chord: [55, 61, 64, 69] };
const AM = { name: 'Am7', root: 33, chord: [55, 60, 64, 67] };
const E = { name: 'Em7', root: 40, chord: [55, 59, 62, 67] };
const F = { name: 'Fmaj9', root: 29, chord: [52, 57, 60, 67] };
const theme = [C, C, D, G, CM, A, D, G, E, A, D, G, C, AM, D, G];
const middle = [F, F, E, A, D, G, CM, A, D, G, E, AM, D, G, C, G];
const welcome = [C, AM, D, G], goodbye = [F, G, C, C];
const form = [clip('welcome', 0, 4), clip('theme', 4, 16), clip('theme', 20, 16), clip('middle', 36, 16), clip('theme', 52, 16), clip('goodbye', 68, 4)];
const changes = [['welcome', welcome], ['theme', theme], ['middle', middle], ['goodbye', goodbye]];

function guitarPattern(id, harmony) {
  return pattern(id, `${id} · light bossa comping`, harmony.length * 4, harmony.flatMap((c, bar) => {
    const last = id === 'goodbye' && bar === 3;
    const hits = last ? [[.03, 3.7, 56]] : (bar % 2 ? [[1.018, .6, 61], [2.518, .65, 67]] : [[.018, .7, 68], [1.518, .6, 61], [3.018, .6, 65]]);
    return hits.flatMap(([at, duration, velocity], hit) => c.chord.map((p, i) => note(bar * 4 + at + (hit % 2 ? 3 - i : i) * .009, duration, p,
      velocity + [0, -6, -3, 2][i])));
  }));
}
bank(guitar, changes.map(([id, harmony]) => guitarPattern(id, harmony)), form, guitarSynth);
function pianoPattern(id, harmony) {
  return pattern(id, `${id} · soft major colours`, harmony.length * 4, harmony.flatMap((c, bar) => c.chord.map((p, i) =>
    note(bar * 4 + .055 + i * .018, id === 'goodbye' && bar === 3 ? 3.7 : 2.75, p + (i === 3 ? 0 : 12), [47, 42, 45, 53][i] + bar % 2 * 2))));
}
bank(piano, changes.map(([id, harmony]) => pianoPattern(id, harmony)), form, ep);
function bassPattern(id, harmony) {
  return pattern(id, `${id} · thumb on one and three`, harmony.length * 4, harmony.flatMap((c, bar) =>
    id === 'goodbye' && bar === 3 ? [note(bar * 4 + .02, 3.6, c.root, 75)] : [note(bar * 4 + .012, 1.65, c.root, 84 + bar % 2 * 2), note(bar * 4 + 2.015, 1.55, c.root + 7, 74)]));
}
bank(bass, changes.map(([id, harmony]) => bassPattern(id, harmony)), form, bassSynth);

const phrases = [
  [[.5, 76, 1.2], [2, 79, .7], [3, 76, .75]], [[0, 74, 1.5], [2, 72, 1.5]],
  [[.5, 77, 1.2], [2, 76, .7], [3, 74, .75]], [[0, 71, 1.5], [2, 69, .7], [3, 67, .75]],
  [[.5, 76, 1.2], [2, 79, .7], [3, 81, .75]], [[0, 79, 1], [1.5, 76, .7], [2.5, 73, 1]],
  [[0, 74, 2], [2.5, 77, 1.2]], [[0, 76, 1.5], [2, 74, 1.4]],
  [[.5, 79, 1.2], [2, 76, 1.6]], [[0, 76, 1.3], [2, 73, 1.5]],
  [[.5, 77, 1.2], [2, 74, 1.6]], [[0, 74, 1.3], [2, 71, 1.5]],
  [[.5, 72, 1.2], [2, 76, 1.6]], [[0, 76, 1.3], [2, 72, 1.5]],
  [[.5, 74, 1.2], [2, 77, .7], [3, 76, .75]], [[0, 74, 1.4], [2, 71, 1.4]],
];
const bridgePhrases = [
  [[0, 77, 1.5], [2, 76, 1.5]], [[.5, 72, 1.4], [2.5, 69, 1.1]],
  [[0, 71, 1.5], [2, 74, 1.5]], [[.5, 73, 1.4], [2.5, 76, 1.1]],
  [[0, 77, 1.5], [2, 74, 1.5]], [[.5, 71, 1.4], [2.5, 69, 1.1]],
  [[0, 67, 1.5], [2, 71, 1.5]], [[.5, 73, 1.4], [2.5, 76, 1.1]],
  [[0, 77, 1.5], [2, 76, 1.5]], [[.5, 74, 1.4], [2.5, 71, 1.1]],
  [[0, 71, 1.5], [2, 74, 1.5]], [[.5, 72, 1.4], [2.5, 76, 1.1]],
  [[0, 77, 1.5], [2, 74, 1.5]], [[.5, 71, 1.4], [2.5, 69, 1.1]],
  [[0, 67, 2.6]], [[.5, 71, 1.4], [2.5, 74, 1.1]],
];
function melody(id, name, bars) {
  return pattern(id, name, bars.length * 4, bars.flatMap((phrase, bar) => phrase.map(([at, pitch, duration], i) =>
    note(bar * 4 + at + .025 + i % 2 * .01, duration, pitch, 73 + [3, -3, 0][i % 3] + bar % 2 * 2))));
}
bank(flute, [melody('theme', 'Please enjoy your stay', phrases), melody('middle', 'A very small change of scenery', bridgePhrases), melody('goodbye', 'Have a pleasant day', [[[.5, 77, 1.3], [2.5, 76, 1]], [[.5, 74, 1.3], [2.5, 71, 1]], [[.5, 72, 2.5]], []])],
  [clip('theme', 4, 16), clip('theme', 20, 16), clip('middle', 36, 16), clip('theme', 52, 16), clip('goodbye', 68, 4)], fluteSynth);

function percussion(id, name, make) {
  return pattern(id, name, 8, [0, 1].flatMap(bar => make(bar).map(([at, duration, pitch, velocity]) => note(bar * 4 + at, duration, pitch, velocity))));
}
const rhythmForm = [clip('bossa', 0, 71)];
bank(kick, [percussion('bossa', 'Soft one / three', () => [[.008, .3, 60, 75], [2.01, .3, 60, 66]])], rhythmForm, kickSynth);
bank(rim, [percussion('bossa', 'Two-bar wood pattern', bar => (bar % 2 ? [1.016, 2.516] : [.016, 1.516, 3.016]).map((at, i) => [at, .13, 60, [68, 57, 63][i]]))], rhythmForm, rimSynth);
bank(shaker, [percussion('bossa', 'Even eighths / light accents', bar => Array.from({ length: 8 }, (_, i) => [i * .5 + .018 + i % 2 * .012, .13, 60, [60, 42, 54, 39, 64, 43, 53, 41][i] + bar * 2]))], rhythmForm, shakerSynth);
bank(conga, [percussion('bossa', 'Quiet hand-drum answers', bar => bar % 2 ? [[.51, .28, 53, 58], [3.02, .3, 48, 65], [3.52, .21, 53, 41]] : [[1.02, .3, 48, 63], [2.52, .25, 53, 48]])], [clip('bossa', 4, 67)], congaSynth);

// One restrained balance change, without a build, drop or solo.
automation('flute-level', '70 · Comfortable background level', [[0, .95], [140, .95], [144, .88], [204, .88], [208, .95], [280, .95], [288, .8]], flute.channel, 'gain');
for (const [i, n] of nodes.entries()) n.incarnation = String(i + 1);
assert(nodes.length <= 512 && connections.length <= 2048);
assert.equal(new Set(nodes.map(n => n.id)).size, nodes.length);
const sections = [['Welcome to the lobby', 0, 4], ['A / Please enjoy your stay', 4, 16], ['A / Still enjoying your stay', 20, 16], ['B / A small change of scenery', 36, 16], ['A / Back to the familiar', 52, 16], ['Have a pleasant day', 68, 4]]
  .map(([name, bar, bars]) => ({ name, beat: bar * 4, length: bars * 4 }));
const document = { format: 1, revision: '0', nextId: String(nodes.length + connections.length + 1), data: {
  title: 'Mezzanine', description: 'Original sunny elevator bossa at 112 BPM: soft flute, nylon-style chord plucks, warm electric piano, root/fifth bass and polite Latin percussion. An intentionally predictable AABA tune with eight editable parts and two automation lanes. No samples or external assets.',
  bpm, beats, tailBeats: tail, durationSeconds: (beats + tail) * 60 / bpm, key: 'C major', timeSignature: '4/4', sections,
}, nodes, connections };
const patchPath = path.join(root, 'examples/mezzanine.json');
fs.writeFileSync(patchPath, JSON.stringify(document, null, 2) + '\n');
console.log(`Mezzanine: ${nodes.length} nodes / ${connections.length} wires; 72 bars at ${bpm} BPM, ${document.data.durationSeconds.toFixed(2)} seconds.`);
if (process.argv.includes('--render')) renderSong({ root, slug: 'mezzanine', patchPath, document });
