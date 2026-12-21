// Reproducible synthesis-only arrangement used for integration and parity checks.
import fs from 'node:fs';
const operations = [];
const node = (id, type, parameters = {}, parent = 'root', data = {}) =>
  operations.push({ op: 'node.create', id, type, parent, parameters, data });
let connection = 0;
const wire = (from, output, to, input) =>
  operations.push({ op: 'connect', id: `wire-${++connection}`, from, output, to, input });
const note = (beat, duration, pitch, velocity = 100) => ({ beat, duration, note: pitch, velocity });

operations.push({ op: 'parameter.set', nodeId: 'master', portId: 'bpm', values: [128] });
operations.push({ op: 'document.data', data: {
  title: 'Eight instruments', description: '64 beats: synthesized drums, bass, chords, plucks and lead. No samples.',
  beats: 64, instruments: 8,
} });
node('out', 'audio.output');
node('master-level', 'gain', { gain: [0.65] });
wire('master-level', 'out', 'out', 'in');
node('echo', 'delay', { seconds: [0.3515625, 0.234375], feedback: [0.3] });
node('echo-level', 'gain', { gain: [0.16] });
wire('echo', 'out', 'echo-level', 'in');
wire('echo-level', 'out', 'master-level', 'in');
node('movement', 'oscillator', { frequency: [0.08], amplitude: [650] });
node('brightness', 'add', { b: [2100] });
wire('movement', 'out', 'brightness', 'a');

function synth(id, { wave = 'saw', level = .055, cutoff = 1800, mode = 'lowpass', q = .707,
                     attack = .003, decay = .15, sustain = .4, release = .15,
                     detune = false, pan = [.85, 1], modulate = false, pitchDrop = false }) {
  node(id, 'instrument', {}, 'root', { voices: 8 });
  node(`${id}-note`, 'note', {}, id);
  node(`${id}-env`, 'adsr', { attack: [attack], decay: [decay], sustain: [sustain], release: [release] }, id);
  node(`${id}-osc`, wave === 'noise' ? 'noise' : wave === 'pulse' ? 'pulse' : 'oscillator',
       { amplitude: pan.map(p => p * level) }, id, wave === 'saw' ? { wave } : {});
  node(`${id}-filter`, 'filter.svf', { cutoff: [cutoff], q: [q] }, id, { mode });
  node(`${id}-velocity`, 'gain', {}, id);
  node(`${id}-amp`, 'gain', {}, id);
  node(`${id}-send`, 'group.output', {}, id, { port: 'audio' });
  wire(`${id}-note`, 'gate', `${id}-env`, 'gate');
  if (wave !== 'noise') wire(`${id}-note`, 'pitch', `${id}-osc`, 'frequency');
  wire(`${id}-osc`, 'out', `${id}-filter`, 'in');
  wire(`${id}-env`, 'out', `${id}-velocity`, 'in');
  wire(`${id}-note`, 'velocity', `${id}-velocity`, 'gain');
  wire(`${id}-filter`, 'out', `${id}-amp`, 'in');
  wire(`${id}-velocity`, 'out', `${id}-amp`, 'gain');
  wire(`${id}-amp`, 'out', `${id}-send`, 'in');
  wire(id, 'audio', 'master-level', 'in');
  if (detune) {
    node(`${id}-detune`, 'gain', { gain: [.997, 1.003] }, id);
    node(`${id}-second`, wave === 'pulse' ? 'pulse' : 'oscillator', { amplitude: [level * .6] }, id,
         wave === 'saw' ? { wave } : {});
    wire(`${id}-note`, 'pitch', `${id}-detune`, 'in');
    wire(`${id}-detune`, 'out', `${id}-second`, 'frequency');
    wire(`${id}-second`, 'out', `${id}-filter`, 'in'); // Engine inserts the sum.
  }
  if (modulate) {
    node(`${id}-brightness`, 'group.input', {}, id, { port: 'brightness' });
    wire('brightness', 'out', id, 'brightness');
    wire(`${id}-brightness`, 'out', `${id}-filter`, 'cutoff');
  }
  if (pitchDrop) {
    node(`${id}-pitch`, 'adsr', { attack: [0], decay: [.035], sustain: [0], release: [.01] }, id);
    node(`${id}-depth`, 'gain', { gain: [150] }, id);
    wire(`${id}-note`, 'gate', `${id}-pitch`, 'gate');
    wire(`${id}-pitch`, 'out', `${id}-depth`, 'in');
    wire(`${id}-depth`, 'out', `${id}-osc`, 'frequency'); // Additive pitch envelope in Hz.
  }
}
function sequence(id, length, notes, clips) {
  node(`${id}-pattern`, 'sequencer', {}, 'root', { length, notes, clips, songLength: 64 });
  wire(`${id}-pattern`, 'out', id, 'midi');
}
synth('kick', { wave: 'sine', level: .25, cutoff: 1400, attack: 0, decay: .18, sustain: 0, release: .08, pan: [1,1], pitchDrop: true });
sequence('kick', 4, [0,1,2,3].map(b => note(b,.5,33,112)), [{ beat: 0, repeats: 16 }]);
synth('snare', { wave: 'noise', level: .14, cutoff: 1800, mode: 'bandpass', attack: 0, decay: .13, sustain: 0, release: .05, pan: [1,.95] });
sequence('snare', 4, [note(1,.4,60), note(3,.4,60), note(3.75,.12,60,40)], [{ beat: 0, repeats: 16 }]);
synth('hat', { wave: 'noise', level: .042, cutoff: 6500, mode: 'highpass', attack: 0, decay: .045, sustain: 0, release: .02, pan: [.7,1] });
sequence('hat', 4, Array.from({ length: 8 }, (_, i) => note(i / 2,.12,60,i % 2 ? 100 : 65)), [{ beat: 0, repeats: 16 }]);
synth('bass', { wave: 'pulse', level: .10, cutoff: 650, q: 1.1, decay: .12, sustain: .35, release: .07, pan: [1,1] });
const roots = [36,32,39,34];
sequence('bass', 16, roots.flatMap((pitch, bar) => [0,.75,1.5,2,2.75,3.5].map((b,i) => note(bar*4+b,.35,pitch+(i===5?12:0),i%2?85:110))),
         [{ beat: 0, repeats: 4 }]);
synth('pad', { wave: 'saw', level: .035, detune: true, attack: .22, decay: .4, sustain: .65, release: .3, modulate: true, pan: [1,.8] });
sequence('pad', 16, roots.flatMap((pitch, bar) => [12,15,19,26].map(n => note(bar*4,3.75,pitch+n,80))), [{ beat: 0, repeats: 4 }]);
synth('pluck', { wave: 'pulse', level: .045, cutoff: 3200, q: 1.4, decay: .18, sustain: 0, release: .1, pan: [.7,1] });
sequence('pluck', 16, roots.flatMap((pitch, bar) => [12,19,24,27,19,24,15,26].map((n,i) => note(bar*4+i*.5,.3,pitch+n,75+i%3*12))),
         [{ beat: 0, repeats: 4 }]);
wire('pluck', 'audio', 'echo', 'in');
synth('lead', { wave: 'sine', level: .065, detune: true, cutoff: 4500, attack: .015, decay: .2, sustain: .6, release: .18, pan: [1,.75] });
sequence('lead', 16, [note(0,.7,72),note(1,1.2,79),note(2.5,.8,75),note(4,1.5,68),note(6,.7,72),
                         note(8,.7,79),note(9,1.2,82),note(10.5,1,79),note(12,1.5,77),note(14,.7,74)],
         [{ beat: 16, repeats: 3 }]);
wire('lead', 'audio', 'echo', 'in');
synth('shimmer', { wave: 'saw', level: .016, cutoff: 3800, mode: 'highpass', attack: .08, decay: .3, sustain: .15, release: .2, pan: [.6,1] });
sequence('shimmer', 16, roots.flatMap((pitch, bar) => [note(bar*4+.5,1.2,pitch+36,70),note(bar*4+2.5,1,pitch+43,65)]),
         [{ beat: 32, repeats: 2 }]);
const automate = (id, nodeId, portId, length, points, extra = {}) => {
  const parent = operations.find((op) => op.op === 'node.create' && op.id === nodeId).parent;
  node(id, 'automation', {}, parent, { length, points: points.map(([beat, values]) => ({ beat, values })), ...extra });
  wire(id, 'out', nodeId, portId);
};
automate('master-fade', 'master-level', 'gain', 64,
         [[0,[0]], [2,[.65]], [56,[.65]], [64,[0]]]);
automate('bass-brightness', 'bass-filter', 'cutoff', 16,
         [[0,[450]], [8,[1600]], [12,[900]], [16,[450]]], { loop: true });
automate('pluck-width', 'pluck-osc', 'width', 8,
         [[0,[.25]], [4,[.65]], [8,[.25]]], { loop: true });
automate('echo-send', 'echo-level', 'gain', 64,
         [[0,[.08]], [16,[.16]], [32,[.22]], [56,[.1]], [64,[0]]], { interpolation: 'hold' });
if (Buffer.byteLength(JSON.stringify({ operations })) > 1024 * 1024 - 1024) throw new Error('Example exceeds one transaction');
fs.writeFileSync(new URL('../examples/track.json', import.meta.url), JSON.stringify({ operations }, null, 2) + '\n');
console.log(`Wrote eight-instrument track: ${operations.length} operations`);
