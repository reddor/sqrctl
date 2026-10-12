// Original Rhodes-inspired soul/jazz example; all instruments are synthesized.
// node scripts/generate-amber-hour.mjs [--render]
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { renderSong } from './songs/render-song.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bpm = 88, beats = 256, tail = 12, nodes = [], connections = [], key = 'org.example.editor';
const factory = JSON.parse(fs.readFileSync(path.join(root, 'web/src/presets/library.json')));
const array = v => Array.isArray(v) ? v : [v];
function node(id, type, name, parameters = {}, data = {}, parent = 'root', position) {
  nodes.push({ id, type, name, parent, parameters: Object.fromEntries(Object.entries(parameters).map(([k, v]) => [k, array(v)])),
    data, metadata: position ? { [key]: { position } } : {} }); return id;
}
function wire(from, to, input = 'in', output = 'out') { connections.push({ id: `amber-${connections.length + 1}`, from, to, input, output }); }
function automation(id, name, points, to, input, parent = 'root') {
  node(id, 'automation', name, {}, { patterns: [{ id: 'motion', name, length: beats + tail, loop: false, interpolation: 'linear', points: points.map(([beat, v]) => ({ beat, values: array(v) })) }],
    slots: [], clips: [{ id: 'motion', pattern: 'motion', beat: 0, length: beats + tail, loop: false }], idle: array(points[0][1]) }, parent);
  wire(id, to, input);
}
const note = (beat, duration, pitch, velocity = 80) => ({ beat, duration, note: pitch, velocity, channel: 0 });
const pattern = (id, name, length, notes) => ({ id, name, length, loop: true,
  notes: notes.sort((a, b) => a.beat - b.beat || a.note - b.note).map(n => ({ ...n, duration: Math.min(n.duration, length - n.beat) })) });
const clip = (pattern, bar, bars, offset = 0) => ({ id: `${pattern}-${bar}`, pattern, beat: bar * 4, length: bars * 4, offset, loop: true });
node('root', 'group', 'Amber Hour', {}, {}, '');
node('master', 'master', 'Master · 88 BPM', { bpm }, {}, 'root', [1750, 320]);
node('mixer-sum', 'mixer.sum', 'Amber mix', {}, {}, 'root', [720, 320]);
node('mix-dc', 'dc.block', 'Subsonic cleanup', { cutoff: 20 });
node('mix-glue', 'compressor', 'Gentle mix glue', { threshold: -15, ratio: 1.35, knee: 9, attack: .03, release: .24, makeup: 1 });
node('mix-tape', 'saturator', 'Soft tape colour', { drive: 2, trim: -1, mix: .12 });
node('mix-fade', 'gain', 'Master level / fade');
node('mix-limit', 'limiter', 'Sample peak · -1.2 dBFS', { ceiling: -1.2, release: .15 }, { lookaheadMs: 5 });
wire('mixer-sum', 'mix-dc'); wire('mix-dc', 'mix-glue'); wire('mix-glue', 'mix-tape'); wire('mix-tape', 'mix-fade'); wire('mix-fade', 'mix-limit'); wire('mix-limit', 'master', 'audio');
automation('master-fade', '90 · Last light', [[0, 1.45], [252, 1.45], [258, 1.35], [264, .45], [267, 0], [268, 0]], 'mix-fade', 'gain');

let trackIndex = 0;
function track(id, title, gain, pan = 0) {
  const index = ++trackIndex, name = `${String(index).padStart(2, '0')} · ${title}`;
  node(id, 'group', name, {}, {}, 'root', [0, (index - 1) * 205]);
  const channel = node(`${id}-channel`, 'mixer.channel', name, { gain, pan }, { target: 'mixer-sum' }, id, [950, 20]);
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
function bank(t, id, name, patterns, clips, destination) {
  node(id, 'sequencer', name, {}, { patterns, slots: patterns.map(p => p.id), clips }, t.id, [0, id.endsWith('melody') ? 330 : 20]);
  wire(id, destination, 'midi');
}
const piano = track('piano', 'Amber suitcase', 1.8);
const ep = fromPreset(piano, 'amber-suitcase', { bark: 1.7, bell: .88, decay: 5.8, release: .24, drive: 5, tone: 5400, rate: bpm / 20, tremolo: .25, chorus: .18, room: .18, roomTime: 1.6 });
wire(ep, piano.channel, 'in', 'audio');

const bass = track('bass', 'Fingered velvet bass', .9);
const bassSynth = node('bass-synth', 'instrument', 'Round electric bass', {}, { voices: 2, pitchBendRange: 2 }, bass.id, [430, 20]);
node('bass-note', 'note', 'Keyboard', {}, {}, bassSynth);
node('bass-osc', 'oscillator', 'Fundamental', { amplitude: .3 }, { wave: 'sine' }, bassSynth); wire('bass-note', 'bass-osc', 'frequency', 'pitch');
node('bass-octave', 'gain', 'Second partial tuning', { gain: 2 }, {}, bassSynth); wire('bass-note', 'bass-octave', 'in', 'pitch');
node('bass-harmonic', 'oscillator', 'Finger definition', { amplitude: .055 }, {}, bassSynth); wire('bass-octave', 'bass-harmonic', 'frequency');
node('bass-env', 'adsr', 'Plucked body', { attack: .006, decay: .8, sustain: .14, release: .095 }, {}, bassSynth); wire('bass-note', 'bass-env', 'gate', 'gate');
node('bass-touch', 'gain', 'Touch', {}, {}, bassSynth); wire('bass-env', 'bass-touch'); wire('bass-note', 'bass-touch', 'gain', 'velocity');
node('bass-amp', 'gain', 'Amplitude', {}, {}, bassSynth); wire('bass-osc', 'bass-amp'); wire('bass-harmonic', 'bass-amp'); wire('bass-touch', 'bass-amp', 'gain');
node('bass-output', 'group.output', 'Audio', {}, { port: 'audio', kind: 'signal' }, bassSynth); wire('bass-amp', 'bass-output');
node('bass-preamp', 'saturator', 'Warm bass DI', { drive: 4, trim: -3, mix: .7 }, {}, bass.id); wire(bassSynth, 'bass-preamp', 'in', 'audio'); wire('bass-preamp', bass.channel);

const kick = track('kick', 'Soft pocket kick', .62);
const kickSynth = fromPreset(kick, 'deep-kick', { tune: 49, sweep: 62, decay: .21, release: .07, level: .9 }); wire(kickSynth, kick.channel, 'in', 'audio');
const snare = track('snare', 'Dry brushed snare', .61, -.06);
const snareSynth = fromPreset(snare, 'noise-snare', { tune: 184, cutoff: 2600, decay: .125, release: .04, level: .72 });
node('snare-room', 'reverb', 'Small drum room', { decay: .38, damping: .78, mix: .12 }, {}, snare.id); wire(snareSynth, 'snare-room', 'in', 'audio'); wire('snare-room', snare.channel);
const hats = track('hats', 'Swung hats / soft openings', .32, .2);
const hatSynth = fromPreset(hats, 'crisp-hat', { cutoff: 7200, decay: .055, release: .03, level: .65 }); wire(hatSynth, hats.channel, 'in', 'audio');
const rim = track('rim', 'Wood / ghost taps', .33, -.25);
const rimSynth = fromPreset(rim, 'noise-snare', { tune: 310, cutoff: 6200, decay: .045, release: .025, level: .5 }); wire(rimSynth, rim.channel, 'in', 'audio');
const pad = track('pad', 'Distant velvet air', .24, -.08);
const padSynth = fromPreset(pad, 'wide-pad', { cutoff: 1150, attack: 1.2, release: 2.1, sustain: .5, level: .7 });
node('pad-room', 'reverb', 'Behind the piano', { decay: 3.1, damping: .75, mix: .4 }, {}, pad.id); wire(padSynth, 'pad-room', 'in', 'audio'); wire('pad-room', pad.channel);

// Rootless inner voices leave the bass register clear. Each entry lasts one bar.
const cycle = [
  { name: 'Dm9', root: 38, chord: [53, 57, 60, 64, 69] },
  { name: 'G13', root: 31, chord: [53, 57, 59, 64, 69] },
  { name: 'Cmaj9', root: 36, chord: [52, 55, 59, 62, 67] },
  { name: 'Fmaj9', root: 29, chord: [52, 57, 60, 67, 69] },
  { name: 'Bm7b5', root: 35, chord: [53, 57, 59, 62, 65] },
  { name: 'E7b9', root: 28, chord: [56, 59, 62, 65, 68] },
  { name: 'Am9', root: 33, chord: [55, 59, 60, 64, 67] },
  { name: 'A7alt', root: 33, chord: [55, 58, 61, 65, 70] },
];
const bridge = [
  { name: 'Bbmaj9', root: 34, chord: [53, 57, 60, 62, 65] },
  { name: 'Ebmaj9', root: 27, chord: [55, 58, 62, 65, 67] },
  cycle[0], cycle[0],
  { name: 'Gm9', root: 31, chord: [53, 57, 58, 62, 65] },
  { name: 'C13', root: 36, chord: [52, 58, 62, 65, 69] },
  cycle[3], cycle[7],
];
const ending = [...cycle.slice(0, 7), { name: 'Dm6/9', root: 38, chord: [50, 57, 59, 64, 65, 69] }];
function chords(id, changes, style) {
  return pattern(id, `${style} · ${changes.map(c => c.name).join(' / ')}`, 32, changes.flatMap((c, bar) => {
    const last = style === 'Coda' && bar === 7;
    const hits = style === 'Open' || style === 'Bridge' || last ? [[.03, last ? 3.9 : 3.6, style === 'Open' ? 58 : 68]]
      : style === 'Solo' ? [[.04, .9, 70], [2.56, 1.24, 61]] : [[.025, 1.5, 73], [2.56, 1.15, 62]];
    return hits.flatMap(([at, duration, velocity], hit) => c.chord.map((p, i) => note(bar * 4 + at + i * (style === 'Open' ? .032 : .012), duration - i * .014,
      p, velocity + [1, -7, -3, -5, 7, 0][i] + (bar % 3) * 2 - hit * 2)));
  }));
}
bank(piano, 'piano-chords', '01 · Left hand / voicings', [chords('open', cycle, 'Open'), chords('pocket', cycle, 'Pocket'), chords('bridge', bridge, 'Bridge'), chords('solo', cycle, 'Solo'), chords('coda', ending, 'Coda')],
  [clip('open', 0, 8), clip('pocket', 8, 16), clip('bridge', 24, 8), clip('solo', 32, 16), clip('pocket', 48, 8), clip('coda', 56, 8)], ep);

// The tune has room to breathe; the second solo pass uses new phrases, not a transpose.
const tune = [
  [[.6, 76, .7], [1.6, 77, .36], [2.1, 76, .4], [3.1, 72, .65]],
  [[.1, 71, .8], [1.6, 69, .4], [2.6, 76, 1.1]],
  [[.6, 74, .7], [1.6, 71, .5], [2.6, 67, 1.1]],
  [[.1, 69, 1.4], [2.6, 76, .65], [3.6, 72, .3]],
  [[.6, 74, .7], [1.6, 77, .4], [2.6, 76, .6]],
  [[.1, 77, .4], [.6, 76, .4], [1.6, 74, .6], [2.6, 71, 1.1]],
  [[.6, 72, .9], [2.1, 71, .35], [2.6, 69, 1.1]],
  [[.1, 70, .6], [1.1, 73, .6], [2.6, 77, .7], [3.6, 76, .3]],
];
const melody = (id, name, phrases, velocity) => pattern(id, name, phrases.length * 4, phrases.flatMap((phrase, bar) => phrase.map(([at, p, duration], i) => note(bar * 4 + at + (i % 2 ? .018 : 0), duration, p, velocity + [5, -6, 2, -3, 7, -9, 0, -4][i % 8] + (bar % 3) * 2))));
const soloA = [
  [[.1, 69, .3], [.6, 72, .3], [1.1, 76, .3], [1.6, 77, .3], [2.1, 81, .7], [3.1, 79, .32], [3.6, 77, .32]],
  [[.1, 76, .7], [1.1, 74, .32], [1.6, 71, .32], [2.1, 69, .32], [2.6, 67, .9]],
  [[.6, 71, .32], [1.1, 74, .32], [1.6, 76, .7], [2.6, 79, 1.1]],
  [[.1, 81, .85], [1.6, 79, .32], [2.1, 76, .32], [2.6, 72, 1]],
  [[.6, 74, .32], [1.1, 77, .32], [1.6, 81, .65], [2.6, 83, .7]],
  [[.1, 80, .35], [.6, 77, .35], [1.1, 76, .35], [1.6, 74, .35], [2.1, 71, .7], [3.1, 68, .65]],
  [[.1, 69, .9], [1.6, 72, .35], [2.1, 76, .35], [2.6, 79, .8]],
  [[.1, 82, .35], [.6, 81, .35], [1.1, 77, .35], [1.6, 73, .35], [2.6, 70, .35], [3.1, 69, .7]],
];
const soloB = soloA.map((phrase, bar) => phrase.slice().reverse().map(([at, p, duration], i) =>
  [i * .5 + .58, p - (bar < 4 && i % 3 === 0 ? 12 : 0), i === phrase.length - 1 ? .7 : Math.min(duration, .39)]));
const bridgeTune = bridge.map((c, i) => [[.6, c.chord[3] + 12, 1.4], [2.6, c.chord[2] + 12, .85]]);
const introTune = tune.map((p, i) => i % 2 ? p.slice(-2).map(([at, n, d]) => [at, n, d + .15]) : []);
const codaTune = tune.map((p, i) => i < 4 ? p.slice(0, 2) : i === 7 ? [[.4, 76, 2.8], [.43, 81, 2.8]] : [[.6, [74, 77, 76][i - 4], 2.5]]);
bank(piano, 'piano-melody', '02 · Right hand / theme and solo', [melody('intro', 'A few notes in the room', introTune, 61), melody('theme', 'Amber Hour · theme', tune, 85), melody('bridge', 'Windows open', bridgeTune, 74), melody('solo-a', 'Bark / upper-register run', soloA, 101), melody('solo-b', 'Lower answer / new turns', soloB, 96), melody('coda', 'Last light', codaTune, 69)],
  [clip('intro', 0, 8), clip('theme', 8, 16), clip('bridge', 24, 8), clip('solo-a', 32, 8), clip('solo-b', 40, 8), clip('theme', 48, 8), clip('coda', 56, 8)], ep);

function bassline(id, changes, sparse = false) {
  return pattern(id, 'Fingered roots / fifths / approach notes', 32, changes.flatMap((c, i) => {
    const next = changes[(i + 1) % 8].root;
    const hits = sparse ? [[.03, 2.1, c.root, 82], [2.6, .9, c.root + 7, 68]]
      : [[.025, 1.1, c.root, 94], [1.6, .43, c.root + 12, 67], [2.6, .72, c.root + 7, 80], [3.6, .32, next - 1, 72]];
    return hits.map(([at, d, n, v]) => note(i * 4 + at, d, n, v));
  }));
}
bank(bass, 'bass-sequence', '03 · Bass', [bassline('pocket', cycle), bassline('bridge', bridge, true), bassline('outro', ending, true)],
  [clip('pocket', 8, 16), clip('bridge', 24, 8), clip('pocket', 32, 24), clip('outro', 56, 4)], bassSynth);
function drums(id, name, make) { return pattern(id, name, 32, Array.from({ length: 8 }, (_, bar) => make(bar).map(([at, duration, velocity]) => note(bar * 4 + at, duration, 60, velocity))).flat()); }
const drumClips = [clip('pocket', 8, 16), clip('bridge', 24, 8), clip('pocket', 32, 28)];
bank(kick, 'kick-sequence', '04 · Kick', [drums('pocket', 'Pocket / syncopated pickup', b => [[.005, .35, 102], [2.05, .32, 90], ...(b % 2 ? [[3.58, .23, 74]] : [[1.58, .2, 57]])]), drums('bridge', 'Half-time breathing room', () => [[.02, .4, 86]])], drumClips, kickSynth);
bank(snare, 'snare-sequence', '05 · Snare', [drums('pocket', 'Late backbeat / ghost pickup', b => [[1.035, .25, 87], [3.045, .25, 94], ...(b % 4 === 3 ? [[2.64, .09, 37], [3.65, .11, 46]] : [])]), drums('bridge', 'Half-time brush', () => [[2.05, .3, 70]])], drumClips, snareSynth);
bank(hats, 'hats-sequence', '06 · Hats', [drums('pocket', '58% swung eighths', b => Array.from({ length: 8 }, (_, i) => [Math.floor(i / 2) + (i % 2 ? .58 : .012), .09, [67, 39, 58, 42, 72, 36, 56, 46][i] + b % 3 * 2])), drums('bridge', 'Sparse quarter notes', () => [[.01, .1, 45], [1.02, .1, 38], [2.01, .1, 48], [3.02, .1, 35]])], drumClips, hatSynth);
bank(rim, 'rim-sequence', '07 · Ghost taps', [drums('pocket', 'Quiet interlocking taps', b => [[.78, .09, 50], [2.32, .08, 43], ...(b % 2 ? [[3.81, .08, 36]] : [])])], [clip('pocket', 16, 8), clip('pocket', 32, 24)], rimSynth);
const padPattern = (id, changes) => pattern(id, 'Distant sustained inner voices', 32, changes.flatMap((c, bar) => c.chord.slice(1, 4).map((p, i) => note(bar * 4 + .04 + i * .025, 3.85, p, 48 - i * 3))));
bank(pad, 'pad-sequence', '08 · Velvet air', [padPattern('cycle', cycle), padPattern('bridge', bridge)], [clip('cycle', 16, 8), clip('bridge', 24, 8), clip('cycle', 40, 16)], padSynth);

automation('piano-drive', '70 · Clean touch / warm bark', [[0, 3], [28, 4], [32, 6], [92, 6], [96, 3.5], [124, 4], [128, 8.5], [188, 9], [192, 5.5], [224, 4], [256, 2]], ep, 'drive', piano.id);
automation('piano-tone', '71 · Cabinet opens for the solo', [[0, 4300], [32, 5500], [96, 4600], [128, 6600], [188, 7000], [192, 5400], [224, 4500], [256, 3200]], ep, 'tone', piano.id);
automation('piano-tremolo', '72 · Suitcase motion', [[0, .18], [32, .3], [92, .32], [96, .52], [124, .52], [128, .22], [192, .32], [224, .22], [256, .14]], ep, 'tremolo', piano.id);
automation('piano-room', '73 · Intimate / open room', [[0, .2], [32, .15], [92, .15], [96, .29], [124, .29], [128, .14], [192, .18], [224, .23], [256, .32]], ep, 'room', piano.id);
automation('pad-tone', '74 · Air behind the bridge', [[0, 800], [64, 900], [96, 1600], [124, 2000], [128, 800], [160, 1000], [192, 1200], [224, 650]], padSynth, 'cutoff', pad.id);

for (const [i, n] of nodes.entries()) n.incarnation = String(i + 1);
assert(nodes.length <= 512 && connections.length <= 2048);
assert.equal(new Set(nodes.map(n => n.id)).size, nodes.length);
const sections = [['Piano in the room', 0, 8], ['Amber Hour / pocket', 8, 16], ['Windows open / bridge', 24, 8], ['Tines and bark / solo', 32, 16], ['The theme returns', 48, 8], ['Last light / coda', 56, 8]]
  .map(([name, bar, bars]) => ({ name, beat: bar * 4, length: bars * 4 }));
const document = { format: 1, revision: '0', nextId: String(nodes.length + connections.length + 1), data: {
  title: 'Amber Hour', description: 'Original electric-piano soul/jazz at 88 BPM. Exposed soft chords, a swung pocket, an airy bridge and a harder-played solo show the Amber suitcase sound. Eight editable MIDI lanes, six automation lanes, seven mixer parts. No samples or external assets.',
  bpm, beats, tailBeats: tail, durationSeconds: (beats + tail) * 60 / bpm, key: 'D minor / C major, with altered dominants', timeSignature: '4/4', sections,
}, nodes, connections };
const patchPath = path.join(root, 'examples/amber-hour.json');
fs.writeFileSync(patchPath, JSON.stringify(document, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'examples/amber-suitcase.preset.json'), JSON.stringify(factory.find(p => p.id === 'sqrctl.amber-suitcase'), null, 2) + '\n');
console.log(`Amber Hour: ${nodes.length} nodes / ${connections.length} wires; 64 bars at ${bpm} BPM, ${document.data.durationSeconds.toFixed(2)} seconds.`);
if (process.argv.includes('--render')) renderSong({ root, slug: 'amber-hour', patchPath, document });
