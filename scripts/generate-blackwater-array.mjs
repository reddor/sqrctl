// Original dark drum-and-bass example. No samples or external assets.
// node scripts/generate-blackwater-array.mjs [--render]
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { renderSong } from './songs/render-song.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bpm = 174, beats = 512, tail = 24, beatSeconds = 60 / bpm;
const nodes = [], connections = [], key = 'org.example.editor';
const factory = JSON.parse(fs.readFileSync(path.join(root, 'web/src/presets/library.json')));
const array = v => Array.isArray(v) ? v : [v];
function node(id, type, name, parameters = {}, data = {}, parent = 'root', position) {
  nodes.push({ id, type, parent, name, parameters: Object.fromEntries(Object.entries(parameters).map(([k, v]) => [k, array(v)])), data,
    metadata: position ? { [key]: { position } } : {} }); return id;
}
function wire(from, to, input = 'in', output = 'out') { connections.push({ id: `bw-${connections.length + 1}`, from, to, input, output }); }
function automation(id, name, points, idle, to, input, parent = 'root', interpolation = 'linear') {
  node(id, 'automation', name, {}, { patterns: [{ id: 'motion', name, length: beats + tail, loop: false, interpolation,
    points: points.map(([beat, value]) => ({ beat, values: array(value) })) }], slots: [],
    clips: [{ id: 'motion', pattern: 'motion', beat: 0, length: beats + tail, loop: false }], idle: array(idle) }, parent);
  wire(id, to, input);
}
const note = (beat, duration, pitch, velocity = 100) => ({ beat, duration, note: pitch, velocity, channel: 0 });
const pattern = (id, name, length, notes) => ({ id, name, length, loop: true,
  notes: notes.sort((a, b) => a.beat - b.beat || a.note - b.note).map(n => ({ ...n, duration: Math.min(n.duration, length - n.beat) })) });
const clip = (pattern, bar, bars, offset = 0) => ({ id: `${pattern}-${bar}`, pattern, beat: bar * 4, length: bars * 4, offset, loop: true });

node('root', 'group', 'Blackwater Array', {}, {}, '');
node('master', 'master', 'Master · 174 BPM', { bpm }, {}, 'root', [2400, 320]);
node('mixer-sum', 'mixer.sum', 'Blackwater mix', {}, {}, 'root', [1000, 320]);
node('drums-bus', 'mixer.channel', '15 · Breaks bus', { gain: 1 }, { target: '' }, 'root', [500, 0]);
node('drum-glue', 'compressor', 'Break transients', { threshold: -14, ratio: 2.2, attack: .012, release: .07, knee: 6, makeup: 1 }, {}, 'root', [950, 0]);
wire('drums-bus', 'drum-glue'); wire('drum-glue', 'mixer-sum');
node('bass-bus', 'mixer.channel', '16 · Bass bus', { gain: 1 }, { target: '' }, 'root', [500, 360]);
node('bass-duck', 'compressor', 'Kick clears the sub', { threshold: -23, ratio: 5, knee: 5, attack: .002, release: .065 });
wire('bass-bus', 'bass-duck'); wire('bass-duck', 'mixer-sum');
node('air-bus', 'mixer.channel', '17 · Atmosphere bus', { gain: 1 }, { target: '' }, 'root', [500, 720]);
node('air-duck', 'compressor', 'Breaks cut through the fog', { threshold: -21, ratio: 2.5, knee: 8, attack: .006, release: .19 });
wire('air-bus', 'air-duck'); wire('drums-bus', 'air-duck', 'sidechain'); wire('air-duck', 'mixer-sum');

node('hall-send', 'mixer.sendto', 'Flooded cathedral', {}, {}, 'root', [500, 1100]);
node('hall-highpass', 'filter.svf', 'No sub in the hall', { cutoff: 340 }, { mode: 'highpass' });
node('hall-predelay', 'delay', '28 / 39 ms predelay', { seconds: [.028, .039], feedback: 0 });
node('hall', 'reverb', 'Long cold reflections', { decay: 6.8, damping: .61, mix: 1 });
node('hall-lowpass', 'filter.svf', 'Distant walls', { cutoff: 4300 });
node('hall-return', 'mixer.channel', '18 · Cathedral return', { gain: .6 }, { target: 'mixer-sum' });
wire('hall-send', 'hall-highpass'); wire('hall-highpass', 'hall-predelay'); wire('hall-predelay', 'hall'); wire('hall', 'hall-lowpass'); wire('hall-lowpass', 'hall-return');
node('echo-send', 'mixer.sendto', 'Broken transmission', {}, {}, 'root', [500, 1450]);
node('echo-highpass', 'filter.svf', 'Thin radio echoes', { cutoff: 580 }, { mode: 'highpass' });
node('echo', 'delay', 'Dotted echoes', { seconds: [beatSeconds * .75, beatSeconds * 1.25], feedback: [.48, .39] });
node('echo-lowpass', 'filter.svf', 'Dark repeats', { cutoff: 2700 });
node('echo-return', 'mixer.channel', '19 · Transmission return', { gain: .5, 'send:hall-send': .24 }, { target: 'mixer-sum', sends: { 'hall-send': 'out' } });
wire('echo-send', 'echo-highpass'); wire('echo-highpass', 'echo'); wire('echo', 'echo-lowpass'); wire('echo-lowpass', 'echo-return');
node('room-send', 'mixer.sendto', 'Concrete drum room', {}, {}, 'root', [500, 1800]);
node('room-hp', 'filter.svf', 'Keep room off the kick', { cutoff: 850 }, { mode: 'highpass' });
node('room', 'reverb', 'Short steel room', { decay: .38, damping: .5, mix: 1 });
node('room-return', 'mixer.channel', '20 · Concrete return', { gain: .32 }, { target: 'mixer-sum' });
wire('room-send', 'room-hp'); wire('room-hp', 'room'); wire('room', 'room-return');
node('mix-dc', 'dc.block', 'Subsonic cleanup', { cutoff: 18 });
node('mix-glue', 'compressor', 'Master glue', { threshold: -11, ratio: 1.5, knee: 8, attack: .025, release: .14, makeup: 1 });
node('mix-colour', 'saturator', 'Dense mix colour', { drive: 2.5, trim: -.5, mix: .12 });
node('mix-fade', 'gain', 'Final fade', { gain: 1.1 });
node('mix-limit', 'limiter', 'Ceiling · -1.2 dBFS', { ceiling: -1.2, release: .065 }, { lookaheadMs: 5 });
wire('mixer-sum', 'mix-dc'); wire('mix-dc', 'mix-glue'); wire('mix-glue', 'mix-colour'); wire('mix-colour', 'mix-fade'); wire('mix-fade', 'mix-limit'); wire('mix-limit', 'master', 'audio');
automation('master-fade', '90 · Into / out of black water', [[0, 0], [4, 1.1], [496, 1.1], [512, .75], [528, .22], [535, 0], [536, 0]], 1.1, 'mix-fade', 'gain');

let trackIndex = 0;
function track(id, name, { target = 'air-bus', gain = 1, pan = 0, hall = 0, echo = 0, room = 0 } = {}) {
  const number = ++trackIndex, title = `${String(number).padStart(2, '0')} · ${name}`;
  node(id, 'group', title, {}, {}, 'root', [0, (number - 1) * 210]);
  const channel = node(`${id}-channel`, 'mixer.channel', title, { gain, pan, 'send:hall-send': hall, 'send:echo-send': echo, 'send:room-send': room },
    { target, sends: { 'hall-send': 'out', 'echo-send': 'out', 'room-send': 'out' } }, id, [1100, 40]);
  nodes.at(-1).metadata[key].mixerOrder = number;
  const bank = (patterns, clips, destinations) => {
    node(`${id}-sequence`, 'sequencer', title, {}, { patterns, slots: patterns.map(p => p.id), clips }, id, [0, 40]);
    for (const synth of array(destinations)) wire(`${id}-sequence`, synth, 'midi');
  };
  return { id, channel, bank, title };
}
function fromPreset(t, presetId, controls = {}) {
  const p = factory.find(p => p.id === `sqrctl.${presetId}`), prefix = `${t.id}-`, map = id => prefix + id;
  for (const saved of p.graph.nodes) {
    const n = structuredClone(saved); n.id = map(n.id); n.parent = n.parent ? map(n.parent) : t.id;
    if (saved.id === p.graph.root) { n.parameters = Object.fromEntries(Object.entries(controls).map(([k, v]) => [k, array(v)])); n.metadata[key] = { ...n.metadata[key], position: [470, 40] }; }
    nodes.push(n);
  }
  for (const e of p.graph.connections) wire(map(e.from), map(e.to), e.input, e.output);
  return map(p.graph.root);
}
function voice(t, voices = 2, bend = 2) {
  const synth = node(`${t.id}-synth`, 'instrument', t.title, {}, { voices, pitchBendRange: bend }, t.id, [470, 40]);
  const id = suffix => `${t.id}-${suffix}`;
  const add = (suffix, type, p = {}, d = {}, name = suffix) => node(id(suffix), type, name, p, d, synth);
  const w = (a, b, input = 'in', output = 'out') => wire(id(a), id(b), input, output);
  add('note', 'note');
  const control = (port, value, min, max, scale, to, input = port) => {
    add(`control-${port}`, 'group.input', { default: value }, { port, kind: 'signal' }, port);
    const bounds = { min, max, scale, step: 'any' };
    nodes.at(-1).metadata[key] = { sliders: { default: bounds } };
    const meta = nodes.find(n => n.id === synth).metadata[key]; meta.sliders ??= {}; meta.sliders[port] = bounds;
    w(`control-${port}`, to, input);
  };
  const env = (attack, decay, sustain, release) => { add('env', 'adsr', { attack, decay, sustain, release }); w('note', 'env', 'gate', 'gate'); };
  const finish = source => {
    add('touch', 'gain'); w('env', 'touch'); w('note', 'touch', 'gain', 'velocity');
    add('amp', 'gain'); w(source, 'amp'); w('touch', 'amp', 'gain');
    add('out', 'group.output', {}, { port: 'audio', kind: 'signal' }); w('amp', 'out'); return synth;
  };
  return { synth, add, w, control, env, finish };
}
function post(t, source, type, params, data = {}, suffix = type.replaceAll('.', '-'), output = 'audio') {
  const id = node(`${t.id}-post-${suffix}`, type, suffix, params, data, t.id); wire(source, id, 'in', output); return id;
}

// Dry, forceful core drums; parallel room stays above the bass register.
const kick = track('kick', 'Pressure kick', { target: 'drums-bus', gain: 1.45 });
const kickSynth = fromPreset(kick, 'deep-kick', { tune: 52, sweep: 105, attack: .001, decay: .19, release: .065, level: 1.15 }); wire(kickSynth, kick.channel, 'in', 'audio');
node('kick-detector', 'group.output', 'Kick sidechain', {}, { port: 'detector', kind: 'signal' }, kick.id); wire(kickSynth, 'kick-detector', 'in', 'audio'); wire(kick.id, 'bass-duck', 'sidechain', 'detector');
const snare = track('snare', 'Concrete snare', { target: 'drums-bus', gain: 1.35, room: .25 });
const snareSynth = fromPreset(snare, 'noise-snare', { tune: 194, cutoff: 1550, decay: .17, release: .055, level: .9 });
const snareSat = post(snare, snareSynth, 'saturator', { drive: 7, trim: -4, mix: .7 }); wire(snareSat, snare.channel);
const ghost = track('ghost', 'Chopped ghost break', { target: 'drums-bus', gain: .8, pan: -.13, room: .16 });
const ghostSynth = fromPreset(ghost, 'noise-snare', { tune: 248, cutoff: 2400, attack: .001, decay: .08, release: .025, level: .55 }); wire(ghostSynth, ghost.channel, 'in', 'audio');
const hat = track('hat', 'Shuffled sixteenths', { target: 'drums-bus', gain: .9, pan: .18, room: .08 });
const hatSynth = fromPreset(hat, 'crisp-hat', { cutoff: 7900, decay: .035, release: .017, level: .65 }); wire(hatSynth, hat.channel, 'in', 'audio');
const open = track('open', 'Open metal hats', { target: 'drums-bus', gain: .6, pan: -.23, room: .22 });
const openSynth = fromPreset(open, 'crisp-hat', { cutoff: 6500, attack: .002, decay: .23, release: .14, level: .6 }); wire(openSynth, open.channel, 'in', 'audio');
const metal = track('metal', 'Rust percussion', { target: 'drums-bus', gain: .6, pan: .32, hall: .12, echo: .12 });
const mv = voice(metal, 3, 0);
mv.add('carrier', 'oscillator', { frequency: 843, amplitude: .12 }); mv.add('mod', 'oscillator', { frequency: 1357, amplitude: 1470 }); mv.w('mod', 'carrier', 'frequency');
mv.add('hp', 'filter.svf', { cutoff: 1850, q: .8 }, { mode: 'highpass' }); mv.w('carrier', 'hp'); mv.env(.001, .19, 0, .08); const metalSynth = mv.finish('hp'); wire(metalSynth, metal.channel, 'in', 'audio');

// One mono fundamental, with separately shaped aggressive mid-bass layers.
const sub = track('sub', 'Undertow · mono sub', { target: 'bass-bus', gain: 1.6 });
const sv = voice(sub, 1); sv.add('sine', 'oscillator', { amplitude: .43 }); sv.w('note', 'sine', 'frequency', 'pitch');
sv.add('drive', 'saturator', { drive: 7, trim: -6, mix: .65 }); sv.w('sine', 'drive');
sv.add('lp', 'filter.svf', { cutoff: 105, q: .707 }); sv.w('drive', 'lp'); sv.add('dc', 'dc.block', { cutoff: 15 }); sv.w('lp', 'dc'); sv.env(.006, .07, .87, .055);
const subSynth = sv.finish('dc'); wire(subSynth, sub.channel, 'in', 'audio');
const reese = track('reese', 'Blackwater · tearing Reese', { target: 'bass-bus', gain: 1.2, hall: .045 });
const rv = voice(reese, 2);
for (const [id, ratios, amp] of [['a', [.992, 1.008], .19], ['b', [1.011, .989], .17]]) {
  rv.add(`tune-${id}`, 'multiply', { b: ratios }); rv.w('note', `tune-${id}`, 'a', 'pitch'); rv.add(id, 'oscillator', { amplitude: amp }, { wave: 'saw' }); rv.w(`tune-${id}`, id, 'frequency');
}
rv.add('sum', 'add'); rv.w('a', 'sum', 'a'); rv.w('b', 'sum', 'b');
rv.add('pre-hp', 'filter.svf', { cutoff: 95 }, { mode: 'highpass' }); rv.w('sum', 'pre-hp');
rv.add('fold', 'wavefolder', { trim: -8, mix: .55 }); rv.control('fold', 13, 0, 24, 'linear', 'fold', 'drive'); rv.w('pre-hp', 'fold');
rv.add('drive', 'saturator', { drive: 15, trim: -6, mix: 1 }); rv.w('fold', 'drive');
rv.add('formant', 'filter.svf', { q: 1.45 }, { mode: 'bandpass' }); rv.w('drive', 'formant');
rv.add('motion', 'lfo', { depth: .8, offset: 1 }, { wave: 'sine' }); rv.control('rate', bpm / 60, .05, 12, 'logarithmic', 'motion', 'frequency');
rv.add('mouth', 'multiply'); rv.w('motion', 'mouth', 'a'); rv.control('mouth', 680, 120, 2400, 'logarithmic', 'mouth', 'b'); rv.w('mouth', 'formant', 'cutoff');
rv.add('blend', 'crossfade', { mix: .55 }); rv.w('drive', 'blend', 'a'); rv.w('formant', 'blend', 'b');
rv.add('tone', 'filter.svf', { q: .8 }); rv.w('blend', 'tone'); rv.control('cutoff', 3200, 200, 9000, 'logarithmic', 'tone');
rv.add('post-hp', 'filter.svf', { cutoff: 115 }, { mode: 'highpass' }); rv.w('tone', 'post-hp'); rv.env(.004, .17, .78, .04);
const reeseSynth = rv.finish('post-hp'); wire(reeseSynth, reese.channel, 'in', 'audio');
const growl = track('growl', 'Predator · FM answers', { target: 'bass-bus', gain: 1.25, echo: .035 });
const gv = voice(growl, 2);
gv.add('pitch', 'multiply', { b: 2 }); gv.w('note', 'pitch', 'a', 'pitch');
gv.add('mod', 'oscillator'); gv.w('pitch', 'mod', 'frequency');
gv.add('index', 'multiply', { b: 3.2 }); gv.w('note', 'index', 'a', 'pitch');
gv.add('fm-env', 'adsr', { attack: .035, decay: .22, sustain: .3, release: .045 }); gv.w('note', 'fm-env', 'gate', 'gate');
gv.add('fm-depth', 'multiply'); gv.w('index', 'fm-depth', 'a'); gv.w('fm-env', 'fm-depth', 'b'); gv.w('fm-depth', 'mod', 'amplitude');
gv.add('carrier', 'oscillator', { amplitude: .38 }); gv.w('note', 'carrier', 'frequency', 'pitch'); gv.w('mod', 'carrier', 'frequency');
gv.add('fold', 'wavefolder', { drive: 20, trim: -8, mix: .8 }); gv.w('carrier', 'fold');
gv.add('hp', 'filter.svf', { cutoff: 150 }, { mode: 'highpass' }); gv.w('fold', 'hp');
gv.add('lp', 'filter.svf', { q: 1.1 }); gv.w('hp', 'lp'); gv.control('cutoff', 2400, 250, 7500, 'logarithmic', 'lp'); gv.env(.003, .2, .65, .035);
const growlSynth = gv.finish('lp'); wire(growlSynth, growl.channel, 'in', 'audio');

const pad = track('pad', 'Drowned choir', { gain: .88, hall: .75, echo: .09 });
const padSynth = fromPreset(pad, 'wide-pad', { cutoff: 1300, sweep: 650, q: .65, attack: 2.1, decay: 1.8, sustain: .85, release: 3.9, level: .5 });
nodes.find(n => n.id === padSynth).data.voices = 12;
const padHP = post(pad, padSynth, 'filter.svf', { cutoff: 240 }, { mode: 'highpass' }); wire(padHP, pad.channel);
const haze = track('haze', 'Unstable halo', { gain: 1.25, hall: .95, echo: .3, pan: -.12 });
const hv = voice(haze, 8);
hv.add('tune', 'multiply', { b: [1.4142, 1.4161] }); hv.w('note', 'tune', 'a', 'pitch'); hv.add('mod', 'oscillator', { amplitude: 32 }); hv.w('tune', 'mod', 'frequency');
hv.add('tone', 'oscillator', { amplitude: .045 }); hv.w('note', 'tone', 'frequency', 'pitch'); hv.w('mod', 'tone', 'frequency');
hv.add('noise', 'noise', { amplitude: .016 }); hv.add('sum', 'add'); hv.w('tone', 'sum', 'a'); hv.w('noise', 'sum', 'b');
hv.add('drift', 'random.smooth', { frequency: [.09, .13], depth: 700, offset: 1450 });
hv.add('filter', 'filter.svf', { q: 2.4 }, { mode: 'bandpass' }); hv.w('sum', 'filter'); hv.w('drift', 'filter', 'cutoff'); hv.env(2.8, 1, .8, 4.8);
const hazeSynth = hv.finish('filter'); wire(hazeSynth, haze.channel, 'in', 'audio');
const bell = track('bell', 'Distant distress signal', { gain: .95, hall: .75, echo: .65, pan: .2 });
const bellSynth = fromPreset(bell, 'glass-bell', { index: 3.3, cutoff: 3900, decay: 3.3, release: 2.5, level: .44 }); wire(bellSynth, bell.channel, 'in', 'audio');
const riser = track('riser', 'Intake / airlock', { gain: .8, hall: .3, echo: .22, pan: -.1 });
const nv = voice(riser, 2, 0); nv.add('noise', 'noise', { amplitude: .18 }); nv.add('filter', 'filter.svf', { q: 1.6 }, { mode: 'bandpass' }); nv.w('noise', 'filter'); nv.control('cutoff', 800, 120, 9000, 'logarithmic', 'filter'); nv.env(3, .2, 1, .12);
const riserSynth = nv.finish('filter'); wire(riserSynth, riser.channel, 'in', 'audio');
const impact = track('impact', 'Submerged impact', { gain: .75, hall: .8, echo: .12 });
const iv = voice(impact, 2, 0); iv.add('noise', 'noise', { amplitude: .24 }); iv.add('tone', 'oscillator', { frequency: 87.31, amplitude: .17 });
iv.add('sum', 'add'); iv.w('noise', 'sum', 'a'); iv.w('tone', 'sum', 'b'); iv.add('lp', 'filter.svf', { cutoff: 1000, q: .8 }); iv.w('sum', 'lp'); iv.env(.001, 2.4, 0, 1.2);
const impactSynth = iv.finish('lp'); wire(impactSynth, impact.channel, 'in', 'audio');

// Four-bar breaks: anticipations, late snares, ghost slices, and a new fill every eight bars.
const drum = (id, name, bars, hits, pitch) => pattern(id, name, bars * 4, Array.from({ length: bars }, (_, bar) => hits(bar).map(([b, v, d = .28]) => note(bar * 4 + b, d, pitch, v))).flat());
const kickA = drum('a', 'Two-step pressure', 4, b => [[0, 121, .65], [b % 2 ? 1.75 : 2.5, 110, .6], ...(b === 2 ? [[3.5, 93, .35]] : []), ...(b === 3 ? [[2.75, 112, .6]] : [])], 36);
const kickB = drum('b', 'Second-drop syncopation', 4, b => [[0, 124, .65], [.75, 88, .3], [b % 2 ? 2.25 : 2.5, 113, .55], ...(b === 3 ? [[3.5, 109, .45]] : [])], 36);
const halfKick = drum('half', 'Half-time weight', 4, b => [[0, 110, .6], ...(b % 2 ? [[2.75, 85, .4]] : [])], 36);
const snareA = drum('a', 'Two and four', 4, b => [[1.008, 116, .55], [3.012, b % 2 ? 123 : 119, .55]], 38);
const snareB = drum('b', 'Displaced backbeat', 4, b => [[1.006, 120, .55], [b === 3 ? 2.75 : 3.012, 124, .55], ...(b === 3 ? [[3.5, 85, .25]] : [])], 38);
const snareFill = pattern('fill', 'Cut / roll / silence', 4, [[1, 117, .4], [2.5, 66, .13], [2.75, 93, .15], [3, 109, .15], [3.25, 70, .1], [3.5, 101, .1], [3.625, 64, .09], [3.75, 95, .11]].map(([b, v, d]) => note(b, d, 38, v)));
const halfSnare = drum('half', 'Distant half-time', 4, () => [[2.01, 87, .5]], 38);
const snareBuild = pattern('build', 'Accelerating alarm', 16, Array.from({ length: 44 }, (_, i) => {
  const b = i < 8 ? i : i < 24 ? 8 + (i - 8) * .25 : 12 + (i - 24) * .125;
  return note(b, .09, 38, Math.min(112, 36 + i * 1.8 | 0));
}));
const ghostA = drum('a', 'Ghost cuts', 4, b => [[.75, 40, .12], [1.625, 52, .14], [2.75, 46, .1], ...(b % 2 ? [[3.5, 61, .1], [3.75, 38, .09]] : [[2.25, 33, .09]])], 38);
const ghostB = drum('b', 'Ratcheted cuts', 4, b => [[.5, 48, .1], [.875, 35, .07], [1.5, 64, .1], [1.75, 42, .09], [2.625, 56, .1], [3.5, 61, .1], ...(b % 2 ? [[3.75, 53, .08], [3.875, 37, .07]] : [])], 38);
const hats = (id, dense) => drum(id, dense ? 'Sixteenth shuffle' : 'Sparse eighths', 4, b => Array.from({ length: dense ? 16 : 8 }, (_, i) => [i * (dense ? .25 : .5) + (i % 2 ? .022 : 0), [82, 37, 62, 45, 71, 33, 58, 41][(i + b) % 8], .095]).filter((_, i) => !(dense && b === 3 && i > 13)), 42);
const openA = drum('a', 'Offbeat breath', 4, b => [[.5, 69, .65], [2.5, b % 2 ? 79 : 61, .6]], 46);
const metalA = drum('a', 'Metal debris', 4, b => [[b % 2 ? 1.5 : .5, 61, .4], ...(b === 3 ? [[2.25, 48, .2], [3.5, 70, .4]] : [])], 71);
function drumClips(idA = 'a', idB = 'b') {
  return [clip(idA, 24, 16), clip(idB, 40, 16), clip(idB, 80, 16), clip(idA, 96, 8), clip(idB, 104, 8)];
}
kick.bank([kickA, kickB, halfKick], [clip('half', 16, 7), ...drumClips(), clip('half', 64, 8), clip('half', 112, 8)], kickSynth);
const snareClips = [];
for (const start of [24, 32, 40, 48, 80, 88, 96, 104]) { snareClips.push(clip(start >= 80 ? 'b' : 'a', start, 7), clip('fill', start + 7, 1)); }
snare.bank([snareA, snareB, snareFill, halfSnare, snareBuild], [clip('half', 16, 4), clip('build', 20, 4), ...snareClips.slice(0, 8), clip('half', 64, 8), clip('build', 76, 4), ...snareClips.slice(8), clip('half', 112, 8)].sort((a, b) => a.beat - b.beat), snareSynth);
ghost.bank([ghostA, ghostB], [clip('a', 20, 3), ...drumClips(), clip('a', 116, 4)], ghostSynth);
hat.bank([hats('a', false), hats('b', true)], [clip('a', 8, 16), clip('b', 24, 32), clip('a', 68, 8), clip('b', 76, 36), clip('a', 112, 12)], hatSynth);
open.bank([openA], [clip('a', 24, 32), clip('a', 80, 32)], openSynth);
metal.bank([metalA], [clip('a', 32, 8), clip('a', 48, 8), clip('a', 84, 28)], metalSynth);

// Sixteen-bar harmonic cycle: F minor / Db Lydian tension / Gb / C altered.
const roots = [29, 25, 30, 24];
const padVoicings = [[53, 60, 63, 68, 78], [49, 56, 60, 65, 67], [54, 61, 65, 68, 72], [48, 55, 58, 61, 64]];
const bassPattern = (id, name, variant) => pattern(id, name, 64, roots.flatMap((rootNote, section) => Array.from({ length: 4 }, (_, bar) => {
  const positions = variant === 0 ? [[0, 1.35, 0], [1.75, .55, 0], [2.5, .7, 0], [3.5, .36, 12]]
    : variant === 1 ? [[0, .62, 0], [.75, .34, 12], [1.5, .44, 0], [2.25, .62, 0], [3, .35, 7], [3.5, .34, 1]]
      : [[0, 2.5, 0], [3, .65, 0]];
  return positions.map(([at, duration, shift], i) => note(section * 16 + bar * 4 + at, duration, rootNote + (variant === 1 && i === 5 && bar !== 3 ? 0 : shift), [116, 97, 109, 102, 98, 112][i]));
})).flat());
const bassA = bassPattern('a', 'Undertow phrase', 0), bassB = bassPattern('b', 'Fractured response', 1), bassHalf = bassPattern('half', 'Long pressure', 2);
const bassClips = [clip('half', 16, 7), clip('a', 24, 16), clip('b', 40, 16), clip('half', 68, 4, 48), clip('b', 80, 16), clip('a', 96, 8), clip('b', 104, 8, 32), clip('half', 112, 8)];
sub.bank([bassA, bassB, bassHalf], bassClips, subSynth);
const reeseA = structuredClone(bassA), reeseB = structuredClone(bassB), reeseHalf = structuredClone(bassHalf);
reeseA.notes = reeseA.notes.filter((_, i) => i % 4 !== 3); reeseB.notes = reeseB.notes.filter((_, i) => i % 6 < 4);
reese.bank([reeseA, reeseB, reeseHalf], bassClips, reeseSynth);
const growlA = pattern('a', 'Predator call', 64, roots.flatMap((r, s) => Array.from({ length: 4 }, (_, b) => [note(s * 16 + b * 4 + 3.5, .36, r + 12, 111), ...(b % 2 ? [note(s * 16 + b * 4 + 1.25, .3, r + 19, 87)] : [])]).flat()));
const growlB = pattern('b', 'Predator answers', 64, roots.flatMap((r, s) => Array.from({ length: 4 }, (_, b) => [note(s * 16 + b * 4 + 3, .36, r + 7, 114), note(s * 16 + b * 4 + 3.5, .35, r + (b === 3 ? 1 : 12), 120)]).flat()));
growl.bank([growlA, growlB], [clip('a', 32, 8, 32), clip('b', 40, 16), clip('b', 80, 16), clip('a', 96, 8), clip('b', 104, 8, 32)], growlSynth);

const padCycle = pattern('cycle', 'Drowned minor / altered shadows', 64, padVoicings.flatMap((chord, i) => chord.map((p, j) => note(i * 16 + j * .015, 15.6, p, [67, 58, 62, 55, 44][j]))));
const padEnd = pattern('end', 'Unresolved F / Gb', 32, [53, 60, 63, 66, 77].map((p, i) => note(i * .03, 25, p, 52 - i * 3)));
pad.bank([padCycle, padEnd], [clip('cycle', 0, 16), clip('cycle', 16, 8), clip('cycle', 24, 32), clip('cycle', 56, 16), clip('cycle', 72, 8), clip('cycle', 80, 32), clip('cycle', 112, 8), clip('end', 120, 8)], padSynth);
const halo = pattern('halo', 'Inharmonic fog', 64, [[0, 77], [10, 78], [18, 79], [30, 77], [36, 80], [48, 73]].map(([b, p], i) => note(b, 12, p, 57 + i % 3 * 6)));
haze.bank([halo], [clip('halo', 0, 24), clip('halo', 40, 40), clip('halo', 96, 32)], hazeSynth);
const beacon = pattern('beacon', 'Distress motif · eight fragments', 64, [[3, 77], [10.5, 78], [15, 72], [26.75, 68], [35.5, 73], [46, 72], [54.75, 64], [61.5, 66]].map(([b, p], i) => note(b, .8 + i % 2 * .6, p, [67, 48, 57, 44][i % 4])));
const warning = pattern('warning', 'Signal breaks apart', 32, [[0, 77], [3.5, 78], [7.25, 72], [12, 68], [16.5, 77], [19.75, 78], [23.5, 73], [29, 66]].map(([b, p], i) => note(b, .55, p, 50 + i % 3 * 7)));
bell.bank([beacon, warning], [clip('beacon', 4, 16), clip('warning', 40, 8), clip('beacon', 56, 16), clip('warning', 88, 8), clip('warning', 104, 8), clip('beacon', 112, 16)], bellSynth);
riser.bank([pattern('rise', 'Inhale · eight bars', 32, [note(0, 31, 60, 100)]), pattern('short', 'Airlock opens', 16, [note(0, 15.2, 60, 85)])], [clip('rise', 16, 8), clip('short', 52, 4), clip('rise', 72, 8), clip('short', 108, 4)], riserSynth);
impact.bank([pattern('hit', 'Submerged collision', 16, [note(0, 7, 41, 100)])], [clip('hit', 24, 4), clip('hit', 56, 4), clip('hit', 80, 4), clip('hit', 112, 4)], impactSynth);

// Long-form tone motion plus tempo-related bass articulation, all editable lanes.
automation('reese-mouth-motion', '70 · Reese vowel travel', [[0, 260], [64, 280], [92, 1600], [96, 520], [128, 840], [156, 1450], [160, 410], [192, 1050], [223, 1800], [224, 280], [288, 280], [316, 1750], [320, 680], [352, 1300], [384, 390], [416, 1700], [447, 2100], [448, 600], [480, 250], [536, 250]], 680, reeseSynth, 'mouth', reese.id);
automation('reese-cutoff', '71 · Tearing / submerged', [[0, 350], [64, 420], [91, 2700], [95, 300], [96, 3300], [144, 4200], [191, 2500], [220, 5600], [224, 500], [288, 500], [315, 3800], [319, 400], [320, 4800], [352, 6200], [384, 2900], [440, 7000], [448, 2200], [480, 300], [536, 300]], 3200, reeseSynth, 'cutoff', reese.id);
automation('reese-rate', '72 · Half / quarter / eighth growls', [[0, 1.45], [96, 2.9], [128, 4.35], [160, 5.8], [192, 1.45], [208, 5.8], [224, .725], [320, 5.8], [352, 8.7], [384, 2.9], [416, 5.8], [432, 11.6], [448, 1.45]], 2.9, reeseSynth, 'rate', reese.id, 'hold');
automation('reese-fold-motion', '73 · Distortion escalates', [[0, 7], [64, 8], [96, 13], [192, 17], [224, 6], [288, 8], [320, 18], [416, 21], [448, 10], [512, 5]], 13, reeseSynth, 'fold', reese.id);
automation('growl-cutoff', '74 · Predator form', [[0, 1500], [96, 1900], [160, 3700], [224, 800], [320, 3100], [384, 2100], [416, 4700], [448, 1300]], 2400, growlSynth, 'cutoff', growl.id);
automation('pad-colour', '75 · Light above the water', [[0, 550], [48, 1800], [92, 2600], [96, 900], [192, 1500], [224, 2200], [256, 3600], [304, 800], [320, 1400], [416, 2100], [448, 1100], [512, 400]], 1300, padSynth, 'cutoff', pad.id);
automation('pad-volume', '76 · Choir foreground / background', [[0, 1.75], [48, 2.625], [95, 1.75], [96, 1.5], [220, 1.75], [224, 3.375], [272, 2.875], [319, 1.625], [320, 1.625], [440, 1.875], [448, 2.875], [512, 2]], 2.2, pad.channel, 'gain', pad.id);
automation('intake-cutoff', '77 · Airlock sweeps', [[0, 180], [64, 180], [93, 7400], [96, 250], [208, 250], [221, 5800], [224, 180], [288, 180], [317, 8200], [320, 250], [432, 250], [445, 5800], [448, 180]], 800, riserSynth, 'cutoff', riser.id);
automation('bass-distance', '78 · Bass emerges', [[0, .25], [64, .3], [88, .65], [95, .08], [96, 1], [220, 1], [224, .2], [272, .3], [287, .4], [288, .25], [319, .08], [320, 1.05], [447, 1.05], [448, .7], [480, .2], [512, 0]], 1, 'bass-bus', 'gain');

for (const [i, n] of nodes.entries()) {
  n.incarnation = String(i + 1);
  if (n.type === 'mixer.channel' && !n.metadata[key]?.mixerOrder) n.metadata[key] = { ...n.metadata[key], mixerOrder: 15 + ['drums-bus', 'bass-bus', 'air-bus', 'hall-return', 'echo-return', 'room-return'].indexOf(n.id) };
}
assert(nodes.length <= 512 && connections.length <= 2048, 'Engine graph capacity');
assert.equal(new Set(nodes.map(n => n.id)).size, nodes.length, 'Unique node IDs');
const sections = [
  ['Drowned signals', 0, 16], ['Pressure front', 16, 8], ['Blackwater / first breach', 24, 32],
  ['Below the array', 56, 16], ['Airlock', 72, 8], ['Predator / second breach', 80, 32], ['The water remembers', 112, 16],
].map(([name, bar, bars]) => ({ name, beat: bar * 4, length: bars * 4 }));
const document = { format: 1, revision: '0', nextId: String(nodes.length + connections.length + 1), data: {
  title: 'Blackwater Array', description: 'Original dark drum and bass: evolving dissonant pads, chopped two-step breaks, mono sub pressure, tearing Reese bass and FM predator calls. Open Arrange, return to beat 0 and press Play. All 14 parts and 10 automation lanes are editable; no samples required.',
  bpm, beats, tailBeats: tail, durationSeconds: (beats + tail) * beatSeconds, key: 'F minor / Phrygian tension', timeSignature: '4/4', sections,
}, nodes, connections };
const patchPath = path.join(root, 'examples/blackwater-array.json');
fs.writeFileSync(patchPath, JSON.stringify(document, null, 2) + '\n');
console.log(`Blackwater Array: ${nodes.length} nodes, ${connections.length} wires; 128 bars at ${bpm} BPM, ${document.data.durationSeconds.toFixed(2)} seconds.`);
if (process.argv.includes('--render')) renderSong({ root, slug: 'blackwater-array', patchPath, document });



