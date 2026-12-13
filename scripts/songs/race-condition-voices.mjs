// The twenty instruments in Race Condition. Each build function describes the
// per-note graph up to finish(), then any shared processors after the voice sum.
import { bpm, rises } from './race-condition-score.mjs';

const frame = partials => Array.from({ length: 32 }, (_, i) => Math.round((partials[i] || 0) * 32000));
const highpass = { mode: 'highpass' }, bandpass = { mode: 'bandpass' };
const part = (id, name, bus, voices, level, pan, sends, build) => ({ id, name, bus, voices, level, pan, sends, build });

export const instruments = [
  part('kick', 'Piston', 'drums', 2, 0.68, 0, { room: .09 }, ({ add, hit, times, plus, finish, post, gate }) => {
    const snap = times('snap', hit('click', .021, -.82, 0), 372);
    const fall = times('fall', hit('pitch-drop', .135, -.77, 0), 93);
    const frequency = plus('fundamental', [snap, fall], 47);
    const skin = add('skin', 'oscillator', { frequency, amplitude: .97 });
    const tick = add('beater', 'exciter.burst', { gate, duration: .011, amplitude: .48, brightness: .66 });
    const dry = finish([skin, tick], hit('body', .41, -.49, .0005));
    return post('weight', 'saturator', { in: dry, drive: 5.5, mix: .75, trim: -1.7 });
  }),
  part('snare', 'Shear', 'drums', 3, 0.56, 0, { room: .47, hall: .115 }, ({ add, hit, times, plus, finish, post }) => {
    const pitch = plus('tune', times('bend', hit('strike', .072, -.68, 0), 78), 185);
    const body = add('shell', 'oscillator.phase', { frequency: pitch, feedback: .075, amplitude: .48 });
    const ring = add('rim', 'oscillator', { frequency: 332, amplitude: .16 });
    const punch = times('punch', [body, ring], hit('head', .18, -.56));
    const hiss = add('wires', 'noise', { amplitude: 1.24 });
    const rasp = add('rasp', 'filter.svf', { in: hiss, cutoff: 2980, q: .76 }, bandpass);
    const air = add('top', 'filter.svf', { in: hiss, cutoff: 7800 }, highpass);
    const sizzle = times('tail', [rasp, times('air', air, .31)], hit('rattle', .33, -.7, .002));
    const dry = finish([sizzle, punch], hit('gate', .45, .4));
    const snap = post('snap', 'saturator', { in: dry, drive: 6, trim: -3.2, mix: .86 });
    const slap = post('slap', 'delay', { in: snap, seconds: [.012, .023], feedback: .15 });
    return [snap, post('flam', 'gain', { in: slap, gain: .31 })];
  }),
  part('pins', 'Pins', 'drums', 3, 0.94, .18, { room: .23 }, ({ add, env, finish }) => {
    const noise = add('foil', 'noise', { amplitude: .25 });
    const mod = add('overtone', 'oscillator', { frequency: 3271, amplitude: .43 });
    const plates = add('alloy', 'oscillator.phase', { frequency: 7235, amplitude: .083, phase: mod });
    const cut = add('air', 'filter.svf', { in: [noise, plates], cutoff: 7400, q: .9 }, highpass);
    return finish(add('silk', 'filter.svf', { in: cut, cutoff: 14200 }), env('pedal', .0008, .26, .12, .036, -.77));
  }),
  part('toms', 'Iron skins', 'drums', 4, 0.54, -.06, { room: .58, hall: .21 }, ({ add, hit, times, plus, finish, post, pitch, gate }) => {
    const fall = plus('tension', times('bend', hit('fall', .23, -.8, 0), .66), 1);
    const f = times('membrane', pitch, fall);
    const mod = add('rim', 'oscillator', { frequency: times('rim-mode', f, 1.586), amplitude: .26 });
    const phase = times('damp', mod, hit('contact', .33, -.67));
    const skin = add('drum', 'oscillator.phase', { frequency: f, amplitude: .76, phase, feedback: .084 });
    const stick = add('stick', 'exciter.burst', { gate, duration: .046, brightness: .23, amplitude: .87 });
    const body = finish([skin, stick], hit('decay', .72, -.64, .0014));
    return post('heat', 'saturator', { in: body, drive: 6, trim: -4.1, mix: .9 });
  }),

  // Two short, irregular voices punctuate the two pitched clocks.
  part('relay', 'Relay', 'drums', 3, 0.39, -.46, { room: .53, taps: .22 }, ({ add, hit, pitch, gate, times, finish }) => {
    const spark = add('spark', 'exciter.burst', { gate, duration: .0024, amplitude: .85, brightness: .79 });
    const tooth = add('ratchet', 'resonator.modal', {
      frequency: pitch, excitation: spark, structure: .19, decay: .105, brightness: .87, damping: .13,
    }, { modes: 5 });
    return finish([times('tip', spark, .45), tooth], hit('stop', .094, -.59));
  }),
  part('bits', 'Packets', 'mixer-sum', 3, 1.3, .44, { taps: .48, hall: .32 }, ({ add, times, pitch, env, finish, post }) => {
    const mod = add('serial', 'oscillator', { frequency: times('ratio', pitch, 2.013), amplitude: .2 });
    const phase = times('index', mod, env('chirp', 0, .074, .1, .018));
    const voice = add('carrier', 'oscillator.phase', { frequency: pitch, amplitude: .154, phase, feedback: .056 });
    const staticNoise = add('static', 'noise.dust', { density: 5600, amplitude: .19 });
    const code = finish([voice, staticNoise], env('bit', .001, .047, .42, .009));
    return post('radio', 'filter.svf', { in: code, cutoff: 4310 });
  }),
  part('thread', 'Thread A', 'music', 3, 0.62, -.32, { taps: .24, room: .4, hall: .16 },
    ({ add, times, plus, pitch, env, velocity, finish, post, motion }) => {
      const saw = add('saw', 'oscillator', { frequency: pitch, amplitude: .46 }, { wave: 'saw' });
      const second = add('reed', 'pulse', { frequency: times('detune', pitch, 2.009), amplitude: .16, width: .32 });
      const accent = times('accent', env('pluck', .004, .21, .03, .04, -.77), velocity);
      const cutoff = plus('minimum', times('bite', accent, 4600), 245);
      const pluck = add('articulation', 'filter.svf', { in: [saw, second], cutoff, q: 1.24 });
      const dry = finish(pluck, env('mute', .003, .26, .18, .066, -.5));
      const line = post('clean', 'filter.svf', { in: dry, cutoff: 98 }, highpass);
      const tone = motion('opening', 'A · shutter', [[0, 390], [8, 570], [15.8, 2900], [16, 1050],
        [23, 3700], [24, 2000], [39.5, 5500], [40, 350], [48, 480], [55, 1870], [63, 6300],
        [64, 2500], [77, 4200], [80, 2600], [87, 6900], [88, 350]], 2600);
      return post('shutter', 'filter.svf', { in: line, cutoff: tone });
    }),
  part('mirror', 'Thread B', 'music', 4, 0.97, .36, { taps: .36, hall: .32 }, ({ add, pitch, env, times, velocity, finish }) => {
    const position = times('spark', env('hammer', .0015, .127, .05, .06, -.69), velocity);
    const wire = add('copper', 'oscillator.wavetable', { frequency: pitch, amplitude: .36, position }, { frames: [
      frame([1, .18, -.22, .06, .04]), frame([.59, -.53, .42, 0, -.24, .1, 0, .12, .06, 0, .085, 0, -.04]),
    ] });
    return finish(wire, env('length', .002, .33, .05, .084, -.63));
  }),

  part('sub', 'Black floor', 'low', 2, 0.72, 0, {}, ({ add, pitch, env, finish, post }) => {
    const sine = add('sine', 'oscillator.wavetable', { frequency: pitch, amplitude: .55 }, { frames: [frame([1, .22, .095])] });
    const body = finish(sine, env('hold', .007, .19, .85, .061));
    return post('round', 'saturator', { in: body, drive: 4, trim: -3.1, mix: .8 });
  }),
  part('motor', 'Overclock', 'low', 2, 0.84, 0, { room: .12 }, ({ add, pitch, times, plus, velocity, env, finish, post, motion }) => {
    const duo = add('drive', 'oscillator', { frequency: times('spread', pitch, [.994, 1.006]), amplitude: .43 }, { wave: 'saw' });
    const phase = add('grind', 'oscillator', { frequency: times('fifth', pitch, 1.5), amplitude: .16 });
    const carrier = add('teeth', 'oscillator.phase', { frequency: times('octave', pitch, 2), phase, amplitude: .32, feedback: .125 });
    const sweep = times('attack', env('valve', .005, .32, .045, .032, -.82), velocity);
    const cutoff = plus('floor', times('travel', sweep, 3350), 245);
    const voice = add('bark', 'filter.svf', { in: [duo, carrier], cutoff, q: 1.05 });
    const line = finish(voice, env('gate', .004, .25, .6, .043));
    const grit = post('crush', 'saturator', { in: line, drive: 13, mix: .88, trim: -9.5 });
    const center = motion('formant', 'Motor · throat', [[0, 160], [15, 290], [16, 600], [18, 330], [19.9, 1600],
      [20, 350], [23.9, 2200], [24, 490], [27.9, 980], [28, 380], [31.8, 2050], [32, 580],
      [35.5, 1580], [37, 440], [39, 2350], [40, 200], [48, 230], [54, 630], [56, 320],
      [63, 2400], [64, 580], [66, 1310], [67, 400], [71.8, 1890], [72, 420], [75, 1200],
      [77, 620], [79.7, 1970], [80, 390], [83.8, 1780], [84, 480], [87.5, 2650], [88, 230]], 800);
    const vowel = post('vowel', 'filter.svf', { in: grit, cutoff: center, q: 1.72 }, bandpass);
    const blend = post('blend', 'crossfade', { a: grit, b: vowel, mix: .49 });
    return post('split', 'filter.svf', { in: blend, cutoff: 104 }, highpass);
  }),
  part('horn', 'Redline', 'music', 4, 0.54, 0, { hall: .37, room: .2 },
    ({ add, pitch, times, plus, env, finish, post, motion }) => {
      const ramp = env('lip', .002, .36, 0, .06, -.66);
      const f = times('pitch', pitch, plus('scoop', times('slide', ramp, -.052), 1));
      const low = add('bore', 'oscillator', { frequency: times('wide', f, [.991, 1.009]), amplitude: .29 }, { wave: 'saw' });
      const high = add('edge', 'oscillator', { frequency: times('narrow', f, [2.009, 1.991]), amplitude: .21 }, { wave: 'saw' });
      const center = add('center', 'oscillator.phase', { frequency: f, feedback: -.142, amplitude: .34 });
      const brass = finish([low, high, center], env('breath', .064, .75, .59, .29, -.37, -.52));
      const weight = post('transformer', 'saturator', { in: brass, drive: 10, trim: -9.6, mix: .92 });
      const tone = motion('blast', 'Brass · flare', [[0, 315], [7, 680], [15.5, 510], [16, 1350], [23, 580],
        [24, 2700], [28, 870], [31.5, 1620], [32, 2680], [39.5, 1380], [40, 370], [52, 460],
        [58, 950], [63, 4300], [64, 3200], [67, 1260], [72, 3100], [76, 1580], [80, 4100],
        [83.8, 1560], [87, 5400], [88, 2900], [90, 330], [93, 220]], 2150);
      const top = post('bell', 'filter.svf', { in: weight, cutoff: tone, q: .82 });
      return post('clear', 'filter.svf', { in: top, cutoff: 116 }, highpass);
    }),
  part('fault', 'Fault line', 'air', 2, 0.62, 0, { hall: .56, room: .24 }, ({ add, times, plus, hit, pitch, finish, post }) => {
    const f = times('pitch', pitch, plus('bottom', times('dive', hit('drop', 1.75, -.9, 0), 2.55), .81));
    const core = add('core', 'oscillator.phase', { frequency: f, feedback: .127, amplitude: .54 });
    const noise = add('debris', 'noise.color', { amplitude: 1.58 }, { color: 'pink' });
    const cutoff = plus('dust', times('fall', hit('shock', .72, -.84), 6700), 320);
    const grit = add('shear', 'filter.svf', { in: noise, cutoff, q: .87 });
    const crash = finish([core, grit], hit('tail', 3.2, -.7, .002));
    return post('overload', 'saturator', { in: crash, drive: 6, trim: -4, mix: .87 });
  }),

  // The same five-note figure changes hands from a struck tine to a bowed lead.
  part('glass', 'Glass key', 'music', 7, 0.48, -.06, { hall: .62, taps: .48 },
    ({ add, pitch, times, env, velocity, finish, post }) => {
      const bell = add('tine', 'oscillator', { frequency: times('inharmonic', pitch, 3.008), amplitude: .275 });
      const bite = times('hammer', env('contact', .001, .81, .02, .12, -.87), velocity);
      const phase = times('index', bite, bell);
      const core = add('body', 'oscillator.phase', { frequency: pitch, phase, amplitude: .44, feedback: .03 });
      const wire = add('wire', 'oscillator', { frequency: times('strings', pitch, [1.996, 2.005]), amplitude: .134 });
      const ring = times('ring', wire, env('string', .002, 1.62, .05, .26, -.74));
      const key = finish([core, ring], env('damper', .003, 2.8, .075, .88, -.74));
      return post('felt', 'filter.svf', { in: key, cutoff: 5150 });
    }),
  part('cipher', 'Cipher', 'music', 2, 0.59, 0, { hall: .42, taps: .32 },
    ({ add, pitch, times, plus, env, velocity, finish, post, motion }) => {
      const depth = env('open', .46, .2, .88, .18, 0, .35);
      const vibrato = add('vibrato', 'lfo', { frequency: 5.34, depth: .0054 });
      const scoop = times('glide', env('bend', 0, .115, 0, .1, -.58), -.024);
      const center = plus('tune', [times('vibrato-depth', depth, vibrato), scoop], 1);
      const f = times('pitch', pitch, center);
      const position = times('pressure', velocity, env('bow', .087, .58, .54, .31, -.34, -.19));
      const main = add('ribbon', 'oscillator.wavetable', { frequency: f, amplitude: .51, position }, { frames: [
        frame([1, .32, .26, -.08, -.04, 0, .026]),
        frame([1, .52, .45, .2, .06, -.1, -.16, -.08, 0, .07, .04]),
        frame([1, .78, .35, -.28, -.16, -.04, .36, .34, .18, .04, -.11, -.07, 0, .04, .04, .05]),
      ] });
      const sides = add('double', 'oscillator', { frequency: times('spread', f, [1.005, .995]), amplitude: .122 }, { wave: 'saw' });
      const line = finish([main, sides], env('phrase', .033, .52, .84, .19, -.44, -.48));
      const cutoff = motion('light', 'Cipher · edge', [[0, 770], [24, 1650], [32, 2350], [39, 3200],
        [40, 890], [48, 1250], [55, 2400], [63, 1350], [64, 3700], [72, 4600], [80, 2950],
        [85, 5350], [87.5, 3450], [88, 1250]], 3100);
      return post('smooth', 'filter.svf', { in: line, cutoff });
    }),
  part('bows', 'Short bows', 'music', 5, 0.78, .12, { hall: .36, room: .37 }, ({ add, times, pitch, velocity, env, plus, finish, post }) => {
    const ensemble = add('section', 'oscillator', { frequency: times('spread', pitch, [.993, 1.007]), amplitude: .19 }, { wave: 'saw' });
    const center = add('center', 'oscillator', { frequency: pitch, amplitude: .11 }, { wave: 'saw' });
    const noise = add('hair', 'noise.color', { amplitude: .18 }, { color: 'pink' });
    const pressure = times('pressure', env('bow', .022, .19, .29, .085, -.63), velocity);
    const cutoff = plus('floor', times('motion', pressure, 4950), 800);
    const strings = add('resin', 'filter.svf', { in: [ensemble, center, noise], cutoff, q: .8 });
    const line = finish(strings, env('stroke', .024, .17, .41, .113, -.36, -.21));
    return post('thin', 'filter.svf', { in: line, cutoff: 305 }, highpass);
  }),
  part('vault', 'Long strings', 'music', 10, 0.49, 0, { hall: .59 }, ({ add, pitch, times, env, finish, post, motion }) => {
    const shift = add('drift', 'random.smooth', { frequency: [.76, .63], depth: .0038, offset: [.995, 1.005] });
    const front = add('violins', 'oscillator', { frequency: times('tuning', pitch, shift), amplitude: .124 }, { wave: 'saw' });
    const width = add('chorus', 'lfo', { frequency: [.24, .32], depth: .156, offset: .49 });
    const back = add('violas', 'pulse', { frequency: times('unison', pitch, [1.003, .997]), amplitude: .076, width });
    const line = finish([front, back], env('swell', .73, 1.3, .81, 1.45, -.21, -.26));
    const cutoff = motion('veil', 'Strings · light', [[0, 475], [7, 1610], [9, 640], [15.8, 2050], [16, 870],
      [23, 1940], [24, 1150], [31, 2540], [32, 1280], [39.6, 3350], [40, 690], [46, 2540],
      [48, 1720], [55, 3620], [56, 1060], [63.4, 4110], [64, 1830], [71, 2810], [76, 1950],
      [87.5, 4810], [88, 980], [92, 1620], [95, 490]], 1800);
    const blend = post('tone', 'filter.svf', { in: line, cutoff, q: .76 });
    return post('clear', 'filter.svf', { in: blend, cutoff: 178 }, highpass);
  }),

  part('fan', 'Cold aisle', 'air', 2, 0.59, 0, { hall: .5 }, ({ add, pitch, times, env, finish }) => {
    const dust = add('dust', 'noise.color', { amplitude: [.42, .42] }, { color: 'pink' });
    const blades = add('fan', 'oscillator', { frequency: times('detune', pitch, [.992, 1.008]), amplitude: .09 }, { wave: 'saw' });
    const movement = add('gusts', 'random.smooth', { frequency: [.31, .45], offset: 485, depth: 362 });
    const hum = add('duct', 'filter.svf', { in: [dust, blades], cutoff: movement, q: 1.45 }, bandpass);
    return finish(hum, env('power', .39, .86, .77, 1.3));
  }),
  part('wire', 'High wire', 'air', 3, 0.92, 0, { hall: .84, taps: .34 }, ({ add, pitch, times, env, finish, post }) => {
    const wobble = add('friction', 'random.smooth', { frequency: [.61, .47], depth: .014, offset: [1.002, .998] });
    const f = times('pitch', pitch, wobble);
    const glass = add('mode', 'oscillator', { frequency: times('ratio', f, 1.412), amplitude: .32 });
    const phase = times('scrape', glass, env('draw', 1.2, 2.4, .18, .82));
    const steel = add('tension', 'oscillator.phase', { frequency: f, phase, feedback: .078, amplitude: .081 });
    const tone = finish(steel, env('ring', 1.17, 1.72, .46, 1.23));
    return post('hollow', 'filter.svf', { in: tone, cutoff: 930 }, highpass);
  }),
  part('rise', 'Stack overflow', 'air', 1, 0.35, 0, { hall: .28 }, ({ add, env, times, finish, motion, post }) => {
    const pulse = add('pulse', 'lfo', { frequency: bpm / 15, offset: .75, depth: .245 });
    const wind = add('wind', 'noise', { amplitude: [.76, .76] });
    const feed = finish(times('chop', wind, pulse), env('lift', 1.55, .4, 1, .055, 0, .45));
    const climb = motion('climb', 'Ascent · frequency', [[0, 130], ...rises.flatMap(([start, end]) =>
      [[start, 130], [start + (end - start) * .55, 680], [end - .41, 3150], [end - .01, 7020]])], 1800);
    const howl = post('whine', 'filter.svf', { in: feed, cutoff: climb, q: 3.9 }, bandpass);
    return post('catch', 'saturator', { in: howl, drive: 3, trim: -5.8, mix: .8 });
  }),
  part('vent', 'Pressure vent', 'air', 2, 0.72, -.15, { room: .34, hall: .55 }, ({ add, hit, times, plus, finish }) => {
    const spray = add('spray', 'noise', { amplitude: [.41, .41] });
    const thin = add('air', 'filter.svf', { in: spray, cutoff: 3100 }, highpass);
    const cutoff = plus('minimum', times('depth', hit('splash', 1.88, -.39), 11300), 1850);
    const crash = add('shimmer', 'filter.svf', { in: thin, cutoff });
    return finish(crash, hit('tail', 2.9, -.67, .012));
  }),
];
