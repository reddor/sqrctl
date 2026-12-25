import { formantVoice } from '../presets/speech.mjs';
import { bpm, lifts } from './validation-score.mjs';

const hp = { mode: 'highpass' }, bp = { mode: 'bandpass' }, saw = { wave: 'saw' };
const part = (id, name, voices, level, pan, sends, build) => ({ id, name, voices, level, pan, sends, build });

// Retune a local copy of Formant voice. Ease off the glottal saw so the
// consonants cut through, and set tract length independently of pitch.
export function speech({ node, addTo, connections }, id, track, bank) {
  const upper = id === 'female', fx = addTo(id);
  const seq = fx('words', 'sequencer.speech', {}, bank, track);
  const controls = { level: 1, midi: seq + ':midi', voicing: seq + ':voicing', breath: seq + ':breath', hiss: seq + ':hiss' };
  controls.formants = fx('scale', 'multiply', { a: seq + ':formants', b: upper ? [1.125, 1.15, 1.13] : [.97, .985, .99] });
  controls.accent = fx('inflection', 'gain', { in: seq + ':accent', gain: upper ? .61 : .39 });
  const tuning = {
    saw: { amplitude: .36 }, air: { amplitude: 1.02 }, fundamental: { amplitude: .14 },
    edge: { cutoff: 350 }, tract: { q: [5.6, 9, 10] }, weight: { gain: [1, .67, .31] },
    teeth: { q: 1.75, cutoff: 6220 }, radio: { drive: -.8, trim: 1 },
  };
  const local = key => id + '-' + key;
  for (const n of formantVoice.graph.nodes) {
    const root = !n.parent;
    const inputs = root ? controls : { ...n.parameters, ...tuning[n.id] };
    node(root ? id : local(n.parent), local(n.id), n.type, n.name, inputs,
      root ? { ...n.data, voices: 2 } : n.data, n.metadata['org.example.editor']);
  }
  for (const wire of formantVoice.graph.connections)
    connections.push({ ...wire, id: local(wire.id), from: local(wire.from), to: local(wire.to) });
  const cut = fx('low-cut', 'filter.svf', { in: local('unit') + ':audio', cutoff: upper ? 165 : 98 }, hp);
  const presence = fx('presence', 'filter.svf', { in: cut, cutoff: upper ? 2700 : 2190, q: .87 }, bp);
  const edge = fx('clarity', 'gain', { in: presence, gain: .26 });
  return fx('level', 'compressor', { in: [cut, edge], threshold: -13, ratio: 3, attack: .005, release: .063, makeup: 2 });
}

export const instruments = [
  part('grind', 'Grinder', 2, .48, 0, { room: .12 }, ({ add, pitch, plus, times, env, hit, finish, post, motion }) => {
    // Three saws and a narrow pulse share a fast pitch kick. The outer saws
    // beat in stereo. Remove the fundamental here so the sub can stay centred.
    const bend = plus('ratio', times('snap', hit('fall', .052, -.52), .085), 1);
    const root = times('tune', pitch, bend);
    const lower = add('teeth', 'oscillator', { frequency: root, amplitude: .66 }, saw);
    const unison = add('unison', 'oscillator', { frequency: times('split', root, [.984, 1.014]), amplitude: .49 }, saw);
    const higher = add('blade', 'oscillator', { frequency: times('spread', root, [2.012, 1.976]), amplitude: .66 }, saw);
    const width = plus('minimum', times('range', hit('flare', .28, -.17), .26), .24);
    const square = add('buzz', 'pulse', { frequency: times('octave', root, 2), amplitude: -.32, width });
    const bite = plus('floor', times('reach', env('sweep', .012, .43, .22, .06, -.39), 5440), 740);
    const rasp = add('rasp', 'filter.svf', { in: [lower, higher, unison, square], cutoff: bite, q: 1.6 });
    const hard = add('overload', 'saturator', { in: rasp, drive: 10.1, mix: .94 });
    const clean = add('split-low', 'filter.svf', { in: hard, cutoff: 116, q: .68 }, hp);
    const dry = finish(clean, env('gate', .002, .32, .97, .046, -.33));
    // Two moving all-passes against the dry signal carve a travelling notch.
    const frequency = post('travel', 'lfo', { frequency: bpm / 480, offset: [940, 1060], depth: [610, 680] });
    const stage = post('phase-one', 'filter.allpass', { in: dry, frequency });
    const shifted = post('phase-two', 'filter.allpass', { in: stage, frequency });
    const mix = post('depth', 'crossfade', { a: dry, b: shifted, mix: .23 });
    const fired = post('heat', 'saturator', { in: mix, drive: 6.7, mix: .74 });
    // Narrow only the bottom of the detuned pair. L + R stays unchanged.
    const sum = post('sum', 'channel.sum', { in: fired });
    const mid = post('mid', 'gain', { in: sum, gain: .5 });
    const side = post('side', 'add', { a: fired, b: post('subtract', 'gain', { in: mid, gain: -1 }) });
    const widthAboveBass = post('width', 'filter.svf', { in: side, cutoff: 172, q: .68 }, hp);
    const cutoff = motion('opening', 'Grinder · cutoff', [
      [0, 360], [1.8, 1180], [3.65, 7100], [4, 540], [7, 640], [8, 8600], [11.8, 5700],
      [12, 3400], [15.8, 1750], [16, 1060], [19, 2760], [20, 1380], [23.9, 5100],
      [24, 9300], [28, 5900], [31.9, 550], [36, 290], [40, 510], [43, 1490], [46.9, 11200],
      [48, 8100], [52, 5200], [55.9, 8900], [56, 1210], [59, 2900], [60, 1270], [63.95, 4240],
      [64, 7900], [68, 6800], [71.9, 680], [76, 315], [79, 6900], [80, 9800], [87, 5100],
      [88, 1790], [92, 3700], [95.8, 9500], [96, 7200], [99.99, 310], [100, 230],
    ], 7100);
    return post('tone', 'filter.svf', { in: [mid, widthAboveBass], cutoff, q: .84 });
  }),
  part('sub', 'Piston', 2, .55, 0, {}, ({ add, pitch, env, finish }) => {
    const core = add('sine', 'oscillator.phase', { frequency: pitch, feedback: .041, amplitude: .9 });
    return finish(core, env('body', .004, .45, .76, .027, -.24));
  }),
  part('answer', 'Octave jabs', 2, .19, -.08, { taps: .29, room: .27 }, ({ add, pitch, hit, plus, times, env, finish }) => {
    const octave = times('detune', pitch, [.994, 1.009]);
    const edge = add('reed', 'oscillator', { frequency: octave, amplitude: .77 }, saw);
    const nasal = add('hollow', 'pulse', { frequency: pitch, amplitude: -.47, width: .34 });
    const cutoff = plus('rest', times('swing', hit('bend', .26, -.47, .015), 2460), 590);
    const vowel = add('squawk', 'filter.svf', { in: [edge, nasal], cutoff, q: 2.65 }, bp);
    const grit = add('scream', 'saturator', { in: vowel, drive: 10 });
    return finish(grit, env('short', .003, .26, .58, .049));
  }),
  part('kick', 'Four on the floor', 2, .94, 0, { room: .042 }, ({ add, hit, plus, gate, times, finish, post }) => {
    // Export the pumping envelope separately so changing the kick pattern
    // moves the bass accents with it, including the extra kicks in fills.
    const duck = hit('pump', 31 / bpm, .36, .002);
    add('sidechain', 'group.output', { in: duck }, { port: 'duck', kind: 'signal' });
    const snap = times('knock', hit('tip', .018, -.76, 0), 388);
    const dive = times('bend', hit('fall', .149, -.63, 0), 108);
    const frequency = plus('bottom', [snap, dive], 48);
    const skin = add('skin', 'oscillator', { frequency, amplitude: .99 });
    const click = add('click', 'exciter.burst', { gate, duration: .013, amplitude: .51, brightness: .66 });
    const dry = finish([skin, click], hit('thump', .355, -.59, .00043));
    return post('drive', 'saturator', { in: dry, drive: 6.1, trim: -1.65, mix: .86 });
  }),
  part('clap', 'Double clap', 2, .48, 0, { room: .56 }, ({ add, times, hit, finish, post }) => {
    const air = add('hands', 'noise', { amplitude: [1, 1] });
    const crack = add('palms', 'filter.svf', { in: air, cutoff: [1120, 1280], q: 1.13 }, bp);
    const top = add('fingers', 'filter.svf', { in: air, cutoff: 3560, q: .81 }, bp);
    const tail = times('tail', hit('room', .294, -.61, .017), .66);
    const dry = finish([crack, top], [hit('snap', .049, -.49), tail]);
    const repeat = post('flam', 'delay', { in: dry, seconds: [.0105, .012], feedback: .49 });
    return post('glue', 'saturator', { in: [dry, repeat], drive: 4.3, trim: -2.4 });
  }),
  part('hat', 'Open hat', 2, .50, .12, { room: .25 }, ({ add, env, finish }) => {
    const noise = add('air', 'noise', { amplitude: .82 });
    const carrier = add('disc', 'oscillator', { frequency: 3610, amplitude: .52 });
    const ring = add('sizzle', 'oscillator.phase', { frequency: 7460, phase: carrier, amplitude: .21 });
    const high = add('edge', 'filter.svf', { in: [noise, ring], cutoff: 7120, q: .91 }, hp);
    const silk = add('silk', 'filter.svf', { in: high, cutoff: 13800 });
    return finish(silk, env('pedal', .001, .26, .19, .053, -.46));
  }),
  part('tick', 'Sixteenths', 2, .58, -.37, { room: .23 }, ({ add, hit, finish }) => {
    const air = add('foil', 'noise');
    const snap = add('point', 'filter.svf', { in: air, cutoff: 9800, q: .9 }, bp);
    return finish(snap, hit('chip', .064, -.49, .002));
  }),
  part('snare', 'Roll', 3, .46, 0, { room: .33 }, ({ add, pitch, hit, times, plus, finish }) => {
    const frequency = times('drop', pitch, plus('offset', times('dive', hit('bend', .083), .78), 1));
    const head = add('skin', 'oscillator.phase', { frequency, feedback: .093, amplitude: .69 });
    const wires = add('wires', 'noise', { amplitude: 1.3 });
    const snare = add('snap', 'filter.svf', { in: wires, cutoff: 3290, q: .87 }, bp);
    return finish([head, snare], hit('shot', .208, -.52));
  }),
  part('cymbal', 'Ride and crash', 2, .41, -.07, { room: .5 }, ({ add, pitch, times, env, finish }) => {
    const air = add('wash', 'noise', { amplitude: [1, 1] });
    const partial = add('bell', 'oscillator', { frequency: times('ratio', pitch, 3.19), amplitude: .77 });
    const metal = add('plate', 'oscillator.phase', { frequency: times('edge', pitch, 8.67), phase: partial, amplitude: .28 });
    const high = add('shine', 'filter.svf', { in: [air, metal], cutoff: 5840 }, hp);
    return finish(high, env('ring', .002, 1.95, .025, .24, -.77));
  }),
  part('lift', 'Intake', 1, .41, 0, { room: .4 }, ({ add, env, finish, post, motion }) => {
    const air = add('spray', 'noise', { amplitude: [.72, .72] });
    const dry = finish(air, env('swell', 1.68, .01, 1, .044));
    const cutoff = motion('rise', 'Intake · sweep', [[0, 180], ...lifts.flatMap(([a, b]) =>
      [[a, 190], [(a + b) / 2, 810], [b - .23, 3700], [b, 9400]])], 2600);
    return post('jet', 'filter.svf', { in: dry, cutoff, q: 2 }, bp);
  }),
];
