// Night Ferry • All mixer sources are synthesized in the patch. Times in seconds.
import { rises } from './night-ferry-score.mjs';

const high = { mode: 'highpass' }, band = { mode: 'bandpass' }, saw = { wave: 'saw' };
const frame = (...partials) => Array.from({ length: 32 }, (_, i) => Math.round((partials[i] || 0) * 32000));
const part = (id, name, bus, voices, level, pan, sends, build) => ({ id, name, bus, voices, level, pan, sends, build });

export const instruments = [
  // Two pitch time constants give the kick a short knock and a much slower
  // slide into F#. Only the kick goes directly to the sum and the detectors.
  part('kick', 'Keel', '', 2, .91, 0, {}, ({ add, gate, plus, hit, times, finish, post, motion }) => {
    const transient = times('knock', hit('contact', .024, -.74, 0), 318);
    const drop = times('thump', hit('dive', .158, -.6, 0), 91);
    const body = add('head', 'oscillator', { frequency: plus('tune', [transient, drop], 46.25), amplitude: .95 });
    const tick = add('mallet', 'exciter.burst', { gate, duration: .018, brightness: .57, amplitude: .94 });
    const snap = add('leather', 'filter.svf', { in: tick, cutoff: 2660, q: .96 }, band);
    const dry = finish([body, tick, snap], hit('tail', .368, -.39, .00065));
    const out = post('weight', 'saturator', { in: dry, drive: 6.1, mix: .81, trim: -1.05 });
    const cutoff = motion('focus', 'Kick · focus', [[0, 180], [4, 225], [7, 530], [7.95, 7500],
      [52, 7500], [55.6, 310], [67, 270], [70.5, 720], [71.8, 9600], [103, 9600], [107.6, 225]], 8100);
    return post('lid', 'filter.svf', { in: out, cutoff });
  }),
  part('snap', 'Blue chrome', 'kit', 4, .71, 0, { plate: .62, sky: .105 }, ({ add, plus, times, pitch, hit, finish, post }) => {
    const f = plus('pitch', pitch, times('bend', hit('tension', .061, -.64, 0), 105));
    const drum = add('skin', 'oscillator.phase', { frequency: f, amplitude: .72, feedback: .066 });
    const rim = add('rim', 'oscillator', { frequency: times('rim-mode', pitch, 1.81), amplitude: .23 });
    const head = times('punch', [drum, rim], hit('ring', .179, -.45));
    const noise = add('wire', 'noise', { amplitude: 1.65 });
    const wires = add('rattle', 'filter.svf', { in: noise, cutoff: 3600, q: .76 }, band);
    const snare = times('sizzle', wires, hit('contact', .31, -.59, .002));
    const dry = finish([head, snare], hit('gate', .39, .49));
    return post('edge', 'saturator', { in: dry, drive: 6.3, mix: .82, trim: -3.1 });
  }),
  // The clap is a cluster of short strikes followed by a separate bloom.
  part('clap', 'Palm print', 'kit', 5, .51, 0, { plate: .46 }, ({ add, hit, finish, post, times, velocity }) => {
    const noise = add('hands', 'noise', { amplitude: 2.45 });
    const mids = add('cupped', 'filter.svf', { in: noise, cutoff: 1360, q: 1.04 }, band);
    const air = add('fingers', 'filter.svf', { in: noise, cutoff: 6190, q: .71 }, band);
    const bloom = times('accent', hit('room', .33, -.67, .004), velocity);
    const shape = [hit('skin', .023, -.53), times('size', bloom, .87)];
    const dry = finish([mids, times('air', air, .31)], shape);
    const flat = post('glue', 'saturator', { in: dry, drive: 5.2, mix: 1, trim: -1.9 });
    const wall = post('walls', 'delay', { in: flat, seconds: [.008, .0167], feedback: .09 });
    return [flat, post('spread', 'gain', { in: wall, gain: .45 })];
  }),
  part('open', 'Satin hat', 'kit', 2, 1.08, .13, { plate: .25 }, ({ add, pitch, times, env, finish }) => {
    const noise = add('breath', 'noise', { amplitude: .43 });
    const mod = add('metal', 'oscillator', { frequency: times('tone', pitch, 6.935), amplitude: .51 });
    const plate = add('plate', 'oscillator.phase', { frequency: times('bell', pitch, 15.43), phase: mod, amplitude: .075 });
    const edge = add('edge', 'filter.svf', { in: [noise, plate], cutoff: 6100, q: .93 }, high);
    const top = add('polish', 'filter.svf', { in: edge, cutoff: 13900 });
    return finish(top, env('foot', .001, .31, .12, .048, -.62));
  }),
  part('tick', 'Needle', 'kit', 2, .98, -.37, { plate: .21 }, ({ add, hit, finish, times, velocity, plus }) => {
    const bright = add('nickel', 'noise', { amplitude: .51 });
    const cutoff = plus('floor', times('lift', velocity, 4300), 6800);
    const tip = add('stick', 'filter.svf', { in: bright, cutoff, q: .9 }, band);
    return finish(add('thin', 'filter.svf', { in: tip, cutoff: 5500 }, high), hit('pedal', .079, -.64));
  }),
  part('sand', 'Cassette sand', 'kit', 2, .87, .28, { plate: .14 }, ({ add, env, finish }) => {
    const grains = add('grains', 'noise.dust', { density: [18700, 17500], amplitude: .415 });
    const sieve = add('sieve', 'filter.svf', { in: grains, cutoff: 9250, q: .83 }, high);
    return finish(sieve, env('wrist', .014, .094, .05, .033, -.41, .18));
  }),
  part('wood', 'Teak', 'kit', 3, .65, -.41, { tape: .32, plate: .44 }, ({ add, hit, times, pitch, finish, gate }) => {
    const stick = add('stick', 'exciter.burst', { gate, amplitude: .85, brightness: .55, duration: .013 });
    const rim = add('block', 'oscillator.phase', { frequency: pitch, feedback: .142, amplitude: .59 });
    const ring = add('hollow', 'oscillator', { frequency: times('mode', pitch, 2.41), amplitude: .27 });
    return finish([stick, rim, ring], hit('mute', .097, -.7));
  }),
  part('tom', 'Pontoon', 'kit', 3, .67, .23, { plate: .45, tape: .085 }, ({ add, pitch, times, hit, plus, gate, finish }) => {
    const f = times('tune', pitch, plus('slide', times('bend', hit('flex', .105, -.6, 0), .54), 1));
    const edge = add('edge', 'oscillator', { frequency: times('mode', f, 1.58), amplitude: .31 });
    const phase = times('pressure', edge, hit('hand', .149, -.5));
    const drum = add('membrane', 'oscillator.phase', { frequency: f, phase, amplitude: .76, feedback: .063 });
    const tap = add('slap', 'exciter.burst', { gate, duration: .029, amplitude: 1.13, brightness: .38 });
    return finish([drum, tap], hit('damp', .347, -.56));
  }),

  // One phase-coherent mono voice. The upper partials bark on accented
  // sixteenths and quickly recede, leaving the fundamental for the offbeat.
  part('bass', 'Undercurrent', 'bottom', 2, .94, 0, {}, ({ add, pitch, velocity, times, plus, env, finish, post, motion }) => {
    const bite = times('bite', env('pluck', .004, .254, .092, .04, -.69), velocity);
    const f = times('pitch', pitch, plus('tune', times('pull', bite, .031), 1));
    const round = add('rubber', 'oscillator.wavetable', { frequency: f, position: bite, amplitude: .91 }, { frames: [
      frame(1, .19, .072, -.03), frame(1, .54, .41, .13, -.15, -.17, -.08, .045, .045),
    ] });
    const reed = add('reed', 'pulse', { frequency: times('octave', f, 2), width: .36, amplitude: .225 });
    const cutoff = plus('heel', times('toe', bite, 1510), 110);
    const edge = add('squelch', 'filter.svf', { in: reed, cutoff, q: 1.41 });
    const dry = finish([round, edge], env('length', .004, .31, .72, .045, -.45));
    const dc = post('clean', 'filter.svf', { in: dry, cutoff: 23, q: .72 }, high);
    const hot = post('console', 'saturator', { in: dc, drive: 6.2, mix: .79, trim: -3.4 });
    const tone = motion('tone', 'Bass · bite', [[0, 130], [8, 225], [15.7, 840], [16, 580], [22, 1260], [24, 450],
      [30, 1380], [31.5, 310], [32, 910], [40, 710], [47, 1500], [48, 2010], [55.5, 170], [67, 128],
      [71, 430], [72, 1960], [76, 860], [79.7, 1830], [80, 890], [94, 1460], [96, 1910], [104, 430], [108, 120]], 1060);
    return post('shade', 'filter.svf', { in: hot, cutoff: tone, q: .79 });
  }),
  part('stab', 'Velvet stabs', 'chops', 10, .63, -.1, { tape: .19, sky: .26, plate: .21 },
    ({ add, pitch, velocity, times, env, plus, finish, post, motion }) => {
      const brass = add('brass', 'oscillator', { frequency: times('spread', pitch, [.994, 1.006]), amplitude: .31 }, saw);
      const bar = add('drawbars', 'oscillator.wavetable', { frequency: pitch, amplitude: -.32 },
        { frames: [frame(1, .53, .59, .08, .047, .093, 0, .04)] });
      const snap = times('pressure', velocity, env('throw', .003, .233, .023, .079, -.64));
      const cutoff = plus('felt', times('hardness', snap, 4600), 426);
      const funk = add('quack', 'filter.svf', { in: [brass, bar], cutoff, q: 1.14 });
      const dry = finish(funk, env('damper', .004, .54, .23, .144, -.59));
      const color = post('heat', 'saturator', { in: dry, drive: 5, trim: -3.7, mix: .89 });
      const filter = motion('opening', 'Stabs · opening', [[0, 380], [8, 680], [15.8, 1870], [16, 3500], [23.9, 1190],
        [25, 1410], [30.5, 3900], [32, 2160], [47, 3320], [48, 4940], [55, 460], [65, 380], [71, 1370],
        [72, 5300], [79, 1810], [80, 3110], [95, 4200], [100, 1450], [105, 740]], 2800);
      const tone = post('smoke', 'filter.svf', { in: color, cutoff: filter });
      return post('low-cut', 'filter.svf', { in: tone, cutoff: 209 }, high);
    }),
  part('keys', 'Pool lights', 'front', 9, .45, -.04, { tape: .39, sky: .52, plate: .2 },
    ({ add, pitch, velocity, times, env, finish, post }) => {
      const hammer = times('hardness', env('impact', .001, .65, .063, .09, -.84), velocity);
      const tine = add('tine', 'oscillator', { frequency: times('tuning', pitch, 2.004), amplitude: .32 });
      const core = add('body', 'oscillator.phase', { frequency: pitch, phase: times('index', hammer, tine), feedback: .044, amplitude: .48 });
      const bell = add('chime', 'oscillator', { frequency: times('chime-pitch', pitch, [4.985, 5.02]), amplitude: .23 });
      const key = finish([core, times('felt', bell, hammer)], env('pedal', .003, 2.18, .088, .61, -.59));
      const dry = post('low-cut', 'filter.svf', { in: key, cutoff: 134 }, high);
      const flutter = post('vibrato', 'lfo', { frequency: [.39, .52], depth: .00147, offset: [.013, .019] });
      const wet = post('chorus', 'delay', { in: dry, seconds: flutter, feedback: .11 });
      return [dry, post('stereo', 'gain', { in: wet, gain: .46 })];
    }),
  part('pad', 'Marine layer', 'swell', 10, .68, 0, { sky: .54 }, ({ add, pitch, times, env, finish, post, motion }) => {
    const drift = add('wow', 'random.smooth', { frequency: [.48, .72], offset: [.994, 1.006], depth: .0029 });
    const first = add('strings', 'oscillator', { frequency: times('tape', pitch, drift), amplitude: .178 }, saw);
    const width = add('width', 'lfo', { frequency: [.18, .29], offset: .44, depth: .158 });
    const second = add('cellos', 'pulse', { frequency: times('ensemble', pitch, [1.002, .998]), amplitude: .119, width });
    const octave = add('air', 'oscillator', { frequency: times('high', pitch, [2.009, 1.991]), amplitude: .087 }, saw);
    const cloud = finish([first, second, octave], env('breathe', .42, 1.24, .8, 1.35, -.36, -.31));
    const cutoff = motion('tide', 'Strings · tide', [[0, 367], [3, 1190], [7.7, 2640], [8, 550], [16, 970], [21, 1320],
      [24, 840], [30.9, 3910], [32, 1410], [39, 2080], [46.9, 3560], [48, 610], [56, 430], [61, 1560], [64, 1050],
      [69, 2600], [71.37, 5580], [72, 550], [76, 720], [79.9, 2300], [80, 1770], [87, 3150], [88, 2120],
      [94, 4460], [96, 1300], [100, 980], [104, 520], [108, 2010], [112, 338]], 1740);
    const color = post('silk', 'filter.svf', { in: cloud, cutoff, q: .77 });
    return post('clear', 'filter.svf', { in: color, cutoff: 170 }, high);
  }),
  part('arp', 'Running lights', 'chops', 3, .9, .28, { tape: .39, sky: .39 },
    ({ add, pitch, velocity, env, plus, times, finish, post, motion }) => {
      const string = add('string', 'oscillator', { frequency: pitch, amplitude: .39 }, saw);
      const pick = add('pick', 'pulse', { frequency: times('double', pitch, 2.007), amplitude: -.16, width: .212 });
      const hit = times('strike', velocity, env('pluck', .002, .18, .056, .076, -.75));
      const cutoff = plus('shade', times('open', hit, 6500), 641);
      const dry = finish(add('bite', 'filter.svf', { in: [string, pick], cutoff, q: 1.12 }), env('gate', .002, .25, .16, .089, -.53));
      const bright = motion('beam', 'Arp · beam', [[0, 680], [7, 1700], [15, 520], [24, 710], [30.5, 4600], [32, 1420],
        [39.6, 2860], [43, 1490], [47, 3840], [48, 1010], [54, 4810], [56, 440], [64, 680], [69, 2200],
        [71.45, 6070], [72, 620], [79.7, 4250], [80, 1960], [87, 2920], [88, 2470], [95, 5500], [96, 2380],
        [102, 4470], [104, 980], [108, 340]], 2770);
      const tone = post('color', 'filter.svf', { in: dry, cutoff: bright, q: .79 });
      return post('floor', 'filter.svf', { in: tone, cutoff: 238 }, high);
    }),

  // The lead has a centered core so the tune survives in mono. The outer
  // oscillators and delayed vibrato become prominent on the held notes.
  part('lead', 'Night ferry', 'front', 3, .6, 0, { sky: .44, tape: .395, plate: .16 },
    ({ add, pitch, velocity, times, plus, env, finish, post, motion }) => {
      const lip = times('lip', env('scoop', 0, .126, 0, .04, -.48), -.052);
      const vib = add('vibrato', 'lfo', { frequency: 5.38, depth: .0059 });
      const wave = times('swell', vib, env('delay', .46, .2, .88, .18, 0, .52));
      const f = times('pitch', pitch, plus('bend', [lip, wave], 1));
      const pressure = times('pressure', velocity, env('breath', .022, .58, .38, .14, -.57));
      const core = add('reed', 'oscillator.wavetable', { frequency: f, amplitude: .57, position: pressure }, { frames: [
        frame(1, .28, .23, .08, .045, -.06, -.06), frame(1, .52, .47, .28, -.16, -.26, -.18, .064, .14, .097, .082, .04),
      ] });
      const saws = add('wings', 'oscillator', { frequency: times('spread', f, [.994, 1.006]), amplitude: -.259 }, saw);
      const width = add('shimmer', 'lfo', { frequency: [.65, .49], offset: .36, depth: .119 });
      const pulse = add('octave', 'pulse', { frequency: times('octaves', f, [2.007, 1.993]), amplitude: .091, width });
      const cutoff = plus('base', times('edge', pressure, 4780), 1460);
      const tone = add('sweep', 'filter.svf', { in: [core, saws, pulse], cutoff, q: .85 });
      const line = finish(tone, env('tongue', .022, .44, .75, .19, -.44, -.45));
      const clear = post('clear', 'filter.svf', { in: line, cutoff: 277 }, high);
      const light = motion('light', 'Lead · light', [[0, 760], [23, 860], [29.5, 1470], [32, 2790], [39, 3940],
        [42, 2900], [47.5, 4710], [55, 920], [64, 1160], [71.5, 3400], [72, 1660], [79.7, 2710],
        [80, 3840], [86, 3280], [91, 5110], [95.3, 4330], [96, 1790], [105, 870]], 3250);
      return post('silk', 'filter.svf', { in: clear, cutoff: light });
    }),
  // Vowel-like answers. The first formant drops as the second rises.
  part('vox', 'Vapour', 'front', 3, .64, .13, { sky: .71, tape: .47 },
    ({ add, pitch, times, plus, env, finish, post }) => {
      const fall = times('slide', env('glide', 0, .092, 0, .04, -.49), .087);
      const f = times('pitch', pitch, plus('tune', fall, 1));
      const buzz = add('larynx', 'oscillator', { frequency: f, amplitude: .59 }, saw);
      const breath = add('air', 'noise', { amplitude: .15 });
      const shape = env('mouth', .029, .21, .08, .1, -.33);
      const a = plus('a', times('jaw', shape, 473), 418);
      const b = plus('i', times('tongue', shape, -950), 2280);
      const low = add('round', 'filter.svf', { in: [buzz, breath], cutoff: a, q: 4.1 }, band);
      const top = add('throat', 'filter.svf', { in: [buzz, breath], cutoff: b, q: 6.6 }, band);
      const dry = finish([times('chest', low, .76), times('head', top, .83)], env('length', .011, .36, .44, .088));
      return post('catch', 'saturator', { in: dry, drive: 5.6, mix: .8, trim: -4.5 });
    }),
  part('horn', 'Offshore', 'swell', 4, .61, -.08, { sky: .91, tape: .14 },
    ({ add, pitch, times, plus, env, finish, post }) => {
      const slide = times('slide', env('bend', 0, .79, 0, .27, -.27), -.033);
      const f = times('pitch', pitch, plus('tune', slide, 1));
      const low = add('brass', 'oscillator', { frequency: times('unison', f, [.996, 1.004]), amplitude: .34 }, saw);
      const top = add('lip', 'oscillator.phase', { frequency: times('flare', f, [2.002, 1.998]), amplitude: -.22, feedback: .139 });
      const cutoff = plus('dark', times('open', env('air', .49, 1.14, .21, .44), 1390), 294);
      const color = add('bell', 'filter.svf', { in: [low, top], cutoff, q: .95 });
      const dry = finish(color, env('swell', .32, 1.54, .52, 1.3, -.29, -.25));
      return post('floor', 'filter.svf', { in: dry, cutoff: 102 }, high);
    }),
  part('wind', 'Headwind', 'swell', 2, .41, 0, { sky: .49 },
    ({ add, env, finish, post, motion }) => {
      const spray = add('foam', 'noise', { amplitude: [.67, .67] });
      const dry = finish(spray, env('rise', 1.63, .3, 1, .087, 0, .32));
      const cutoff = motion('tunnel', 'Wind · rise', [[0, 180], ...rises.flatMap(([a, b]) =>
        [[a, 129], [a + (b - a) * .54, 736], [b - .31, 3410], [b, 9360]])], 1540);
      return post('spray', 'filter.svf', { in: dry, cutoff, q: 1.17 }, band);
    }),
  part('wash', 'Whitecaps', 'swell', 2, .67, 0, { sky: .61 }, ({ add, hit, times, plus, finish }) => {
    const hiss = add('foam', 'noise', { amplitude: [.38, .38] });
    const pink = add('water', 'noise.color', { amplitude: [.79, .79] }, { color: 'pink' });
    const cutoff = plus('horizon', times('fall', hit('splash', 3.1, -.45), 13200), 1240);
    const wash = add('tide', 'filter.svf', { in: [hiss, pink], cutoff });
    return finish(add('thin', 'filter.svf', { in: wash, cutoff: 1660 }, high), hit('ebb', 4.2, -.69, .009));
  }),
];
