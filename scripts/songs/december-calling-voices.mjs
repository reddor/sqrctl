// December Calling. All voices run inside SQRCTL, including the percussion.
const high = { mode: 'highpass' }, band = { mode: 'bandpass' }, saw = { wave: 'saw' };
const part = (id, name, bus, voices, level, pan, sends, build) => ({ id, name, bus, voices, level, pan, sends, build });
const frame = (...partials) => Array.from({ length: 32 }, (_, i) => Math.round((partials[i] || 0) * 32000));

// Two moving delay taps with opposite excursions, shared by all notes of a part.
function chorus(post, dry, speed, depth, amount) {
  const sweep = post('sweep', 'lfo', { frequency: speed, depth: [depth, -depth], offset: [.009, .012] });
  const shifted = post('chorus', 'delay', { in: dry, seconds: sweep, feedback: .08 });
  return [dry, post('width', 'gain', { in: shifted, gain: amount })];
}

export const instruments = [
  part('kick', 'Box kick', 'kit', 2, .76, 0, {}, ({ add, gate, hit, times, plus, finish, post }) => {
    const knock = times('knock', hit('attack', .022, -.67, 0), 223);
    const dive = times('drop', hit('tension', .134, -.58, 0), 78);
    const drum = add('head', 'oscillator.phase', { frequency: plus('tune', [knock, dive], 55), amplitude: .95, feedback: .043 });
    const tick = add('beater', 'exciter.burst', { gate, brightness: .48, duration: .026, amplitude: 1.24 });
    const dry = finish([drum, tick], hit('felt', .31, -.55, .0005));
    return post('weight', 'saturator', { in: dry, drive: 5.2, mix: .8, trim: -1.7 });
  }),
  part('snare', 'Red snare', 'kit', 3, .73, 0, { plate: .72, hall: .13 },
    ({ add, pitch, plus, times, hit, finish, post }) => {
      const tune = plus('tune', pitch, times('drop', hit('pitch-fall', .084, -.68, 0), 112));
      const body = add('drum', 'oscillator.phase', { frequency: tune, amplitude: .87, feedback: .072 });
      const rim = add('rim', 'oscillator', { frequency: times('rim-mode', pitch, 1.73), amplitude: .39 });
      const punch = times('thud', [body, rim], hit('skin', .21, -.6));
      const buzz = add('noise', 'noise', { amplitude: 1.84 });
      const wire = add('wire', 'filter.svf', { in: buzz, cutoff: 3180, q: .86 }, band);
      const air = add('breath', 'filter.svf', { in: buzz, cutoff: 6900 }, high);
      const snap = times('snap', [wire, times('sheen', air, .23)], hit('wires', .345, -.5, .003));
      const dry = finish([punch, snap], hit('gate', .284, .63));
      return post('crunch', 'saturator', { in: dry, drive: 5, mix: .86, trim: -2.6 });
    }),
  part('clap', 'Mittens', 'kit', 4, .46, .04, { plate: .57 }, ({ add, hit, times, velocity, finish, post }) => {
    const noise = add('hands', 'noise', { amplitude: [2.26, 2.26] });
    const palm = add('cup', 'filter.svf', { in: noise, cutoff: [1110, 1230], q: 1.32 }, band);
    const top = add('fingers', 'filter.svf', { in: noise, cutoff: 2790, q: .97 }, band);
    const halo = times('room', hit('bloom', .285, -.59, .014), velocity);
    const dry = finish([palm, times('bright', top, .44)], [hit('contact', .031, -.57), halo]);
    return post('flatten', 'saturator', { in: dry, drive: 5.8, mix: .85, trim: -3 });
  }),
  part('hat', 'Tinsel hat', 'kit', 2, .66, -.25, { plate: .18 }, ({ add, env, pitch, times, finish }) => {
    const hiss = add('noise', 'noise', { amplitude: .51 });
    const mod = add('brass', 'oscillator', { frequency: times('ratio', pitch, 34.21), amplitude: .46 });
    const ring = add('ring', 'oscillator.phase', { frequency: times('tone', pitch, 77.36), phase: mod, amplitude: .13 });
    const edge = add('thin', 'filter.svf', { in: [ring, hiss], cutoff: 7040, q: .96 }, high);
    return finish(add('soften', 'filter.svf', { in: edge, cutoff: 14100 }), env('pedal', .001, .246, .14, .053, -.6));
  }),

  // A shaker full of small, differently tuned bells. The second strike
  // is softer and slower as the pellets bounce back against the shells.
  part('sleigh', 'Sleigh bells', 'kit', 3, .51, .19, { plate: .39, hall: .37 },
    ({ add, times, pitch, hit, finish, post }) => {
      const mod = add('pellet', 'oscillator', { frequency: times('clink', pitch, [5.67, 6.13]), amplitude: .295 });
      const small = add('brass', 'oscillator.phase', { frequency: times('tiny', pitch, [20.07, 20.81]), phase: mod, amplitude: .142 });
      const large = add('silver', 'oscillator.phase', { frequency: times('deep', pitch, [13.21, 12.32]), phase: mod, amplitude: .097 });
      const ring = add('shells', 'oscillator', { frequency: [4563, 4338], amplitude: .057 });
      const bounce = add('bounce', 'random.smooth', { frequency: [74, 81], depth: .67, offset: 1 });
      const bells = times('jingles', [small, large, ring], bounce);
      const shake = add('rattle', 'noise.dust', { density: [32000, 30000], amplitude: .52 });
      const hiss = add('sieve', 'filter.svf', { in: shake, cutoff: [8280, 8940], q: 1.27 }, band);
      const chink = add('shine', 'filter.svf', { in: [bells, hiss], cutoff: 2740 }, high);
      const shape = [hit('up', .097, -.57, .004), times('return', hit('back', .31, -.52, .046), .62)];
      const dry = finish(chink, shape);
      const scatter = post('scatter', 'delay', { in: dry, seconds: [.0274, .0357], feedback: .32 });
      return [dry, post('jangle', 'gain', { in: scatter, gain: .65 })];
    }),
  part('tom', 'Concert toms', 'kit', 3, .73, -.13, { plate: .64, hall: .26 },
    ({ add, post, pitch, gate, times, plus, hit, finish }) => {
      const f = times('tune', pitch, plus('slide', times('bend', hit('flex', .162, -.57, 0), .48), 1));
      const skin = add('skin', 'oscillator.phase', { frequency: f, amplitude: .82, feedback: .071 });
      const rim = add('ring', 'oscillator', { frequency: times('mode', f, 1.61), amplitude: .23 });
      const tap = add('stick', 'exciter.burst', { gate, brightness: .42, amplitude: 1.19, duration: .048 });
      const dry = finish([skin, rim, tap], hit('felt', .553, -.62));
      return post('warmth', 'saturator', { in: dry, drive: 4, mix: .69, trim: -1.7 });
    }),
  part('crash', 'Foil', 'kit', 2, .64, -.17, { hall: .57 }, ({ add, hit, times, plus, finish }) => {
    const foam = add('noise', 'noise', { amplitude: [.52, .52] });
    const cymbal = add('edge', 'filter.svf', { in: foam, cutoff: 3460 }, high);
    const cutoff = plus('base', times('fall', hit('tilt', 2.6, -.43), 11900), 3700);
    return finish(add('bronze', 'filter.svf', { in: cymbal, cutoff }), hit('tail', 3.17, -.74, .005));
  }),

  part('bass', 'Elastic bass', 'band', 2, .75, 0, {}, ({ add, times, env, pitch, velocity, plus, finish, post }) => {
    const bite = times('pick', env('pluck', .003, .316, .063, .056, -.66), velocity);
    const f = times('pitch', pitch, plus('curve', times('bend', bite, .019), 1));
    const sub = add('body', 'oscillator.wavetable', { frequency: f, amplitude: .88, position: bite }, { frames: [
      frame(1, .32, .14, .03, -.018), frame(1, .64, .4, .15, -.14, -.11, .13, .11, -.02, .04),
    ] });
    const pick = add('string', 'pulse', { frequency: f, amplitude: .21, width: .32 });
    const snap = add('snap', 'filter.svf', { in: pick, cutoff: plus('base', times('edge', bite, 1840), 175), q: 1.15 });
    const dry = finish([sub, snap], env('mute', .005, .461, .61, .069, -.42));
    const clean = post('clean', 'filter.svf', { in: dry, cutoff: 31, q: .73 }, high);
    return post('amp', 'saturator', { in: clean, drive: 4.1, mix: .77, trim: -2.8 });
  }),
  // A slow pulse-width sweep, softly detuned saw and short stereo chorus.
  part('pad', 'Polar strings', 'band', 10, .42, 0, { hall: .33 },
    ({ add, pitch, times, env, finish, post, motion }) => {
      const drift = add('drift', 'random.smooth', { frequency: [.45, .68], depth: .0024, offset: [.997, 1.003] });
      const width = add('width', 'lfo', { frequency: [.23, .29], offset: .36, depth: .135 });
      const bow = add('saw', 'oscillator', { frequency: times('tuning', pitch, drift), amplitude: .29 }, saw);
      const pulse = add('silk', 'pulse', { frequency: pitch, width, amplitude: -.143 });
      const dry = finish([bow, pulse], env('swell', .107, 1.6, .77, .77, -.43, -.4));
      const cutoff = motion('tone', 'Strings · colour', [[0, 1410], [7, 3110], [8, 1770], [23, 2960],
        [24, 1040], [31, 1370], [39, 2950], [40, 2110], [48, 2630], [55.5, 2020], [56, 630],
        [60, 1090], [64, 1620], [71.8, 3540], [72, 2130], [86, 3190], [95, 2530], [102, 1440], [104, 650]], 1860);
      const soft = post('velvet', 'filter.svf', { in: dry, cutoff, q: .68 });
      const clear = post('cut', 'filter.svf', { in: soft, cutoff: 176 }, high);
      return chorus(post, clear, .48, .00178, .74);
    }),
  part('chops', 'Offbeat brass', 'band', 7, .6, -.24, { plate: .38, hall: .13 },
    ({ add, pitch, times, env, velocity, plus, finish, post }) => {
      const brass = add('reeds', 'oscillator', { frequency: times('pair', pitch, [.997, 1.003]), amplitude: .49 }, saw);
      const hollow = add('pulse', 'pulse', { frequency: times('octave', pitch, 2), amplitude: -.134, width: .32 });
      const breath = times('pressure', velocity, env('snap', .012, .32, .06, .112, -.71));
      const cutoff = plus('felt', times('flare', breath, 4810), 520);
      const tone = add('lip', 'filter.svf', { in: [brass, hollow], cutoff, q: 1.2 });
      const dry = finish(tone, env('gate', .009, .334, .29, .146, -.57));
      return post('thin', 'filter.svf', { in: dry, cutoff: 253 }, high);
    }),
  part('keys', 'Pearl piano', 'band', 10, .4, .19, { echo: .14, hall: .36 },
    ({ add, pitch, times, env, velocity, finish, post }) => {
      const hammer = times('touch-tone', velocity, env('hammer', .001, .91, .038, .103, -.78));
      const tine = add('bar', 'oscillator', { frequency: times('metal', pitch, 2.003), amplitude: .34 });
      const core = add('reed', 'oscillator.phase', { frequency: pitch, phase: times('weight', tine, hammer), feedback: .032, amplitude: .53 });
      const glass = add('sparkle', 'oscillator', { frequency: times('chime', pitch, [6.985, 7.013]), amplitude: .255 });
      const dry = finish([core, times('tap', glass, hammer)], env('pedal', .003, 2.37, .1, .49, -.64));
      const clear = post('low-cut', 'filter.svf', { in: dry, cutoff: 116 }, high);
      return chorus(post, clear, .63, .00127, .49);
    }),
  part('strings', 'High violins', 'band', 4, .45, .08, { hall: .64 },
    ({ add, pitch, times, env, finish, post }) => {
      const drift = add('vibrato', 'lfo', { frequency: [4.69, 5.13], depth: .0038, offset: [.994, 1.006] });
      const a = add('section', 'oscillator', { frequency: times('bow', pitch, drift), amplitude: .257 }, saw);
      const b = add('desks', 'oscillator', { frequency: times('desk', pitch, [1.002, .998]), amplitude: .201 }, saw);
      const dry = finish([a, b], env('rise', .44, .78, .83, .67, -.32, -.21));
      const top = post('dark', 'filter.svf', { in: dry, cutoff: 3290, q: .64 });
      return chorus(post, top, .29, .0028, .44);
    }),

  // Centre the fundamental and let the upper, slightly inharmonic modes
  // spread to either side. The fastest decay belongs to the hammer.
  part('bell', 'Glass telephone', 'tune', 6, .59, -.06, { echo: .31, hall: .55, plate: .16 },
    ({ add, pitch, times, env, velocity, finish, post, motion }) => {
      const strike = times('hardness', velocity, env('contact', .001, .46, .01, .16, -.73));
      const bar = add('bar', 'oscillator', { frequency: times('ratio', pitch, 3.008), amplitude: .268 });
      const body = add('bell', 'oscillator.phase', { frequency: pitch, phase: times('impact', strike, bar), amplitude: .52 });
      const chime = add('chime', 'oscillator', { frequency: times('pair', pitch, [2.002, 1.998]), amplitude: .275 });
      const wire = add('edge', 'oscillator', { frequency: times('partial', pitch, [5.391, 5.417]), amplitude: .24 });
      const ring = times('ring', [chime, wire], env('quench', .002, .87, .028, .29, -.69));
      const dry = finish([body, ring], env('tail', .003, 1.92, .075, .69, -.66));
      const gain = motion('distance', 'Bells · distance', [[0, 1], [7.75, 1], [8, .74], [23.9, .74], [24, .93],
        [40, .79], [47.85, .79], [48, 1], [55.75, 1], [56, .84], [71, .86], [72, .71], [87.8, .71], [88, 1], [104, 1]], 1);
      return post('level', 'gain', { in: dry, gain });
    }),
  part('lead', 'December', 'tune', 3, .75, 0, { echo: .24, hall: .41, plate: .2 },
    ({ add, pitch, plus, times, env, velocity, finish, post, motion }) => {
      const scoop = times('scoop', env('slide', 0, .099, 0, .07, -.5), -.042);
      const vibrato = add('vibrato', 'lfo', { frequency: 5.34, depth: .0075 });
      const late = times('hold', vibrato, env('delay', .39, .12, .91, .21, 0, .5));
      const f = times('tuning', pitch, plus('bend', [scoop, late], 1));
      const pressure = times('breath', velocity, env('edge', .036, .523, .29, .14, -.63));
      const voice = add('vowel', 'oscillator.wavetable', { frequency: f, amplitude: .61, position: pressure }, { frames: [
        frame(1, .26, .21, .049, -.045, -.06, -.021, .021),
        frame(1, .57, .41, .15, -.124, -.21, -.12, .079, .127, .06, -.014, -.044),
      ] });
      const silk = add('double', 'oscillator', { frequency: times('pair', f, [.995, 1.005]), amplitude: -.264 }, saw);
      const air = add('breathing', 'noise', { amplitude: .108 });
      const consonant = add('whisper', 'filter.svf', { in: air, cutoff: 3180, q: .87 }, band);
      const cutoff = plus('body', times('open', pressure, 3430), 1380);
      const dry = finish(add('tone', 'filter.svf', { in: [voice, silk, times('air', consonant, pressure)], cutoff }),
        env('length', .028, .52, .76, .15, -.37, -.41));
      const clear = post('clean', 'filter.svf', { in: dry, cutoff: 154 }, high);
      const tone = motion('light', 'Lead · brightness', [[0, 3180], [23.9, 3350], [24, 2350], [31, 2460], [39, 4210],
        [40, 3370], [47, 3510], [49, 2480], [56, 1840], [64, 2430], [71, 4260], [72, 3420], [87, 3900],
        [88, 2820], [100, 2610]], 3190);
      return post('silk', 'filter.svf', { in: clear, cutoff: tone });
    }),
  part('choir', 'Backing voices', 'tune', 7, .37, -.12, { hall: .63, echo: .13 },
    ({ add, pitch, times, plus, env, finish, post }) => {
      const drift = add('vibrato', 'lfo', { frequency: [4.9, 5.5], offset: [.996, 1.004], depth: .005 });
      const tone = add('throat', 'oscillator', { frequency: times('voices', pitch, drift), amplitude: .46 }, saw);
      const shape = env('mouth', .091, .47, .28, .23, -.44);
      const low = plus('round', times('jaw', shape, 304), 498);
      const high = plus('open', times('tongue', shape, -489), 1720);
      const a = add('first', 'filter.svf', { in: tone, cutoff: low, q: 3.24 }, band);
      const b = add('second', 'filter.svf', { in: tone, cutoff: high, q: 4.82 }, band);
      const dry = finish([times('chest', a, .65), times('head', b, .49)], env('breath', .11, .33, .71, .31));
      return chorus(post, dry, .37, .00183, .51);
    }),
  part('flute', 'Velvet whistle', 'tune', 3, .45, .08, { hall: .47, echo: .215 },
    ({ add, times, pitch, env, finish, post }) => {
      const wobble = add('vibrato', 'lfo', { frequency: 5.29, depth: .0038, offset: 1 });
      const f = times('tuning', pitch, wobble);
      const pipe = add('pipe', 'oscillator.phase', { frequency: f, amplitude: .43, feedback: .047 });
      const reed = add('hollow', 'pulse', { frequency: times('double', f, [1.004, .996]), amplitude: .144, width: .47 });
      const air = add('air', 'noise', { amplitude: .115 });
      const dry = finish([pipe, reed, air], env('play', .028, .26, .68, .177, -.43, -.2));
      return post('felt', 'filter.svf', { in: dry, cutoff: 1970, q: .82 });
    }),
];
