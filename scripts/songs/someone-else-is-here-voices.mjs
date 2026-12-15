// Someone Else Is Here. Voice-local oscillators restart on each note.
// Slow filter and gain rides after finish() run continuously across the cue.
const part = (id, name, bus, voices, level, pan, sends, build) => ({ id, name, bus, voices, level, pan, sends, build });
const frame = (...coeffs) => Array.from({ length: 32 }, (_, i) => Math.round((coeffs[i] || 0) * 32000));
const hp = { mode: 'highpass' }, bp = { mode: 'bandpass' }, saw = { wave: 'saw' };

export const instruments = [
  part('lamp', 'Anglepoise', 'keys', 4, 1.04, -.13, { well: .32, reflection: .63, tile: .19 },
    ({ add, pitch, velocity, env, times, plus, finish, post, motion }) => {
      // The plectrum sweeps through the brighter harmonic frames, then
      // falls back to the same hollow fundamental even as the gate sustains.
      const pluck = env('plectrum', .002, .29, .04, .073, -.76);
      const position = times('hardness', pluck, velocity);
      const main = add('nylon', 'oscillator.wavetable', { frequency: pitch, position, amplitude: .54 }, { frames: [
        frame(1, .14, -.18, .04), frame(1, .54, .12, -.22, -.15, 0, .06, .08),
        frame(.81, .79, .53, .24, -.35, -.26, -.13, .04, .16, .08, .04, 0, -.09, -.03),
      ] });
      const f = times('unison', pitch, 1.0037);
      const second = add('shadow', 'oscillator.morph', { frequency: f, amplitude: .16, shape: .34 });
      const finger = times('fret', add('skin', 'noise.color', { amplitude: .36 }, { color: 'pink' }), pluck);
      const cutoff = plus('felt', times('brightness', position, 6350), 590);
      const body = add('body', 'filter.svf', { in: [main, second, finger], cutoff, q: .79 });
      const key = times('contact', add('pick', 'noise', { amplitude: .095 }), env('tick', .002, .023, 0, .009, -.57));
      const line = finish([body, key], env('damping', .005, .53, .085, .145, -.64));
      const opening = motion('focus', 'Lamp · focus', [
        [0, 770], [3, 1460], [8, 940], [12, 1940], [16, 1180], [19, 2350], [23.9, 3850],
        [24, 1320], [30, 2180], [37, 4280], [39.86, 2450], [40, 510], [43, 1090], [47, 880],
        [51, 2370], [53.5, 4570], [54, 2890], [61.9, 3920], [62, 680], [65.9, 5210], [68, 3120], [78, 5760], [80, 1070], [87, 510],
      ], 1650);
      return post('shade', 'filter.svf', { in: line, cutoff: opening });
    }),
  part('copy', 'Second cursor', 'keys', 3, .92,
    [[0, .58], [18, .28], [31, .48], [39.9, .18], [40, -.36], [50, -.53], [54, .51], [74, .24], [81, .61]],
    { well: .31, reflection: .37 }, ({ add, times, pitch, env, finish, post, motion }) => {
      const mod = add('phase', 'oscillator', { frequency: times('ratio', pitch, 1.997), amplitude: .16 });
      const phase = times('motion', mod, env('metal', .006, .142, .016, .043, -.79));
      const pulse = add('electric', 'oscillator.phase', { frequency: pitch, phase, amplitude: .26, feedback: .095 });
      const tine = add('edge', 'pulse', { frequency: times('unison', pitch, .997), width: .145, amplitude: .062 });
      const line = finish([pulse, tine], env('short', .003, .26, .08, .092, -.69));
      const cutoff = motion('tone', 'Cursor · definition', [
        [0, 1270], [14, 1460], [24, 2170], [31, 1340], [40, 4900], [41, 1180],
        [52, 2050], [65, 3660], [73, 1930], [79, 4230], [80, 1560],
      ], 2450);
      const clear = post('thin', 'filter.svf', { in: line, cutoff: 335 }, hp);
      return post('tone-filter', 'filter.svf', { in: clear, cutoff, q: .82 });
    }),
  part('felt', 'Una corda', 'keys', 7, .66, -.05, { well: .51, tile: .28 },
    ({ add, times, pitch, gate, env, velocity, finish, post }) => {
      const contact = add('hammer', 'exciter.burst', { gate, duration: .024, brightness: .14, amplitude: .235 });
      const bridge = add('bridge', 'resonator.modal', {
        frequency: pitch, excitation: contact, structure: .00056, decay: 2.1, damping: .39, brightness: .79,
      }, { modes: 8 });
      const main = add('wire', 'oscillator.wavetable', { frequency: pitch, amplitude: .67, position: velocity }, { frames: [
        frame(1, .31, .08, -.04), frame(1, .63, -.32, -.21, 0, .16, .12, .06, -.06, -.031),
      ] });
      const pair = add('double', 'oscillator', { frequency: times('stretch', pitch, [2.002, 2.006]), amplitude: .13 });
      const high = times('hard', pair, env('dull', .006, 1.4, .01, .11, -.52));
      const box = finish([main, high, bridge, contact], env('pedal', .005, 4.7, .075, .86, -.65));
      return post('felt', 'filter.svf', { in: box, cutoff: 2560 });
    }),
  part('negative', 'Pre-echo', 'keys', 4, .74, .12, { well: .72, reflection: .18 },
    ({ add, pitch, times, env, finish, post }) => {
      const ringing = add('reverse', 'oscillator.wavetable', {
        frequency: times('drift', pitch, [1.003, .997]), amplitude: .22, position: env('bloom', 1.85, .3, 1, .07, 0, .25),
      }, { frames: [frame(.18, .42, -.14, .2, .28, 0, -.11), frame(1, .34, .17, -.08)] });
      const line = finish(ringing, env('inhale', 1.93, .12, .9, .062, -.1, .62));
      return post('float', 'filter.svf', { in: line, cutoff: 2050 });
    }),

  part('earth', 'Foundation', 'mains', 2, .65, 0, {},
    ({ add, pitch, env, finish, post }) => {
      const tone = add('weight', 'oscillator.wavetable', { frequency: pitch, amplitude: .63 },
        { frames: [frame(1, .24, .12, .055)] });
      const bass = finish(tone, env('hold', .056, .73, .86, .23, -.45, -.46));
      const warm = post('core', 'saturator', { in: bass, drive: 5.2, mix: .8, trim: -3.2 });
      return post('deep', 'filter.svf', { in: warm, cutoff: 153 });
    }),
  part('motor', 'Traction', 'mains', 3, .49, 0, { tile: .09 },
    ({ add, times, plus, pitch, velocity, env, finish, post, motion }) => {
      const teeth = add('rotor', 'oscillator', { frequency: times('spread', pitch, [.9917, 1.0083]), amplitude: .36 }, saw);
      const width = add('pressure', 'lfo', { frequency: [.39, .46], offset: .41, depth: .23 });
      const saws = add('stator', 'pulse', { frequency: times('octave', pitch, [2.009, 1.991]), width, amplitude: .22 });
      const phase = add('cam', 'oscillator', { frequency: times('harmonic', pitch, 3.005), amplitude: .185 });
      const core = add('tearing', 'oscillator.phase', { frequency: pitch, phase, feedback: .118, amplitude: .33 });
      const snap = times('edge', env('pluck', .011, .4, .17, .08, -.72), velocity);
      const cutoff = plus('floor', times('range', snap, 2600), 315);
      const moving = add('magnet', 'filter.svf', { in: [teeth, saws, core], cutoff, q: 1.11 });
      const dry = finish(moving, env('weight', .019, .19, .78, .076, -.35, -.53));
      const drive = motion('drive', 'Traction · overload', [
        [0, 3], [18, 5], [24, 9], [31, 11], [39, 17], [40, 4], [50, 8],
        [54, 13], [66, 16], [72, 12], [79, 21], [80, 3],
      ], 11);
      const grind = post('grind', 'saturator', { in: dry, drive, trim: -9, mix: .93 });
      const clean = post('clear', 'filter.svf', { in: grind, cutoff: 96 }, hp);
      const top = motion('open', 'Traction · vent', [
        [0, 195], [23.8, 410], [24, 690], [28, 470], [31, 1220], [32, 560], [39.7, 2800],
        [40, 145], [53, 430], [54, 1740], [58, 750], [61, 1900], [65, 920], [69, 2710],
        [72, 1190], [77, 3220], [79.7, 4900], [80, 160],
      ], 1190);
      return post('housing', 'filter.svf', { in: clean, cutoff: top, q: .88 });
    }),
  part('bow', 'Single bow', 'pit', 3, .49, -.1, { well: .52, tile: .16 },
    ({ add, pitch, times, plus, env, finish, post, motion }) => {
      const lfo = add('vibrato', 'lfo', { frequency: 4.71, depth: .0065 });
      const tremor = times('movement', lfo, env('delay', .93, .4, .75, .44, -.3, .4));
      const scoop = times('finger', env('settle', 0, .34, 0, .08, -.5), -.026);
      const f = times('frequency', pitch, plus('intonation', [tremor, scoop], 1));
      const main = add('string', 'oscillator', { frequency: f, amplitude: .27 }, saw);
      const hair = add('rosin', 'noise.color', { amplitude: .22 }, { color: 'pink' });
      const position = env('pressure', .71, .8, .59, .25, -.28);
      const lower = add('bridge', 'oscillator.wavetable', { frequency: f, position, amplitude: -.32 }, { frames: [
        frame(1, .33, .28, -.17, 0, .08), frame(.72, .62, -.29, .43, .52, .23, -.15, -.31, .25, .17, .13),
      ] });
      const line = finish([main, lower, hair], env('bow', .38, 1.53, .74, .68, -.28, -.18));
      const body = post('wood', 'filter.svf', { in: line, cutoff: [480, 537], q: 1.85 }, bp);
      const blend = post('mix', 'crossfade', { a: line, b: body, mix: .32 });
      const cutoff = motion('breath', 'Single bow · pressure', [
        [0, 460], [15, 1030], [21, 1790], [31, 1290], [39, 2400], [40, 610], [45, 1540],
        [49, 1040], [53, 2050], [55, 1320], [65, 2740], [73, 1850], [79, 3570], [80, 510],
      ], 1780);
      return post('muffle', 'filter.svf', { in: blend, cutoff });
    }),
  part('screen', 'Divisi', 'pit', 10, .57, 0, { well: .65 },
    ({ add, pitch, env, times, finish, post, motion }) => {
      const drift = add('drift', 'random.smooth', { frequency: [.58, .37], depth: .004, offset: [.995, 1.005] });
      const front = add('front', 'oscillator', { frequency: times('chairs', pitch, drift), amplitude: .143 }, saw);
      const back = add('back', 'oscillator.morph', { frequency: times('desks', pitch, [1.003, .997]), amplitude: .12, shape: .41 });
      const pressure = add('breathing', 'lfo', { frequency: [.227, .184], depth: .19, offset: .84 });
      const body = finish([front, back], times('gesture', pressure, env('rise', 1.51, 2.4, .84, 1.93, -.28, -.16)));
      const top = motion('shade', 'Divisi · bow position', [
        [0, 590], [8, 920], [16, 690], [23.8, 1480], [24, 980], [32, 1260], [39.9, 3350],
        [40, 520], [43, 1940], [47, 1050], [53.5, 3990], [54, 1820], [63, 2250],
        [67, 3350], [72, 2100], [79.5, 5720], [80, 430], [87, 700],
      ], 1490);
      const blend = post('fold', 'filter.svf', { in: body, cutoff: top });
      return post('float', 'filter.svf', { in: blend, cutoff: 196 }, hp);
    }),

  part('foot', 'Footfall', null, 2, .75, 0, { tile: .07 },
    ({ add, hit, times, plus, gate, finish, post, motion }) => {
      const knock = times('knock', hit('contact', .032, -.89, 0), 360);
      const flex = times('bend', hit('flex', .183, -.72, 0), 67);
      const f = plus('pitch', [knock, flex], 46);
      const drum = add('skin', 'oscillator.phase', { frequency: f, amplitude: 1.03, feedback: .044 });
      const head = add('felt', 'exciter.burst', { gate, duration: .026, amplitude: .76, brightness: .46 });
      const dry = finish([drum, head], hit('thud', .51, -.51, .0009));
      const solid = post('weight', 'saturator', { in: dry, drive: 6.4, trim: -1.5, mix: .8 });
      const cutoff = motion('wall', 'Footfall · through the wall', [
        [0, 170], [24, 224], [27, 540], [31, 1700], [39, 3700],
        [40, 280], [54, 4600], [63, 3300], [72, 5700], [79.7, 7300],
      ], 4400);
      return post('distance', 'filter.svf', { in: solid, cutoff });
    }),
  part('strike', 'Contact print', null, 2, .91, 0, { tile: .43, well: .07 },
    ({ add, hit, times, finish, post, motion }) => {
      const sheet = add('sheet', 'noise', { amplitude: [.89, .89] });
      const band = add('snap', 'filter.svf', { in: sheet, cutoff: [1920, 2370], q: .96 }, bp);
      const grit = times('splat', band, hit('contact', .194, -.74, .0011));
      const slap = add('scrape', 'noise.color', { amplitude: [.72, .72] }, { color: 'pink' });
      const body = finish([grit, slap], hit('paper', .412, -.71, .002));
      const flat = post('ink', 'saturator', { in: body, drive: 12, trim: -6.8, mix: .92 });
      const fizz = post('remove-bass', 'filter.svf', { in: flat, cutoff: 360 }, hp);
      const cutoff = motion('bandwidth', 'Contact · bandwidth', [
        [0, 960], [24, 1820], [31, 3520], [39.9, 6800], [40, 580],
        [54, 6680], [60, 3670], [62, 7610], [65, 4900], [71, 6840], [79.7, 10800],
      ], 4800);
      return post('tone', 'filter.svf', { in: fizz, cutoff });
    }),
  part('steam', 'Steam pipe', 'static', 2, .95, 0, {},
    ({ add, env, finish, post, motion }) => {
      // The long noise notes overlap across cuts. Both the center frequency
      // and the amount of unpitched air climb independently of the beat.
      const pink = add('pressure', 'noise.color', { amplitude: [.72, .72] }, { color: 'pink' });
      const white = add('air', 'noise', { amplitude: [.24, .24] });
      const stream = finish([white, pink], env('valve', 1.08, .73, .9, .97));
      const freq = motion('sweep', 'Steam · frequency', [
        [0, 350], [19, 490], [24, 1380], [27, 940], [31, 2370], [33, 1610], [38, 4210],
        [39.85, 6350], [40, 460], [47, 650], [51, 1470], [53.5, 5720], [54, 2150], [58, 1540],
        [63, 3480], [66, 2280], [70, 5140], [73, 3010], [76, 5810], [79.68, 8790], [80, 320],
      ], 2200);
      const form = post('hiss', 'filter.svf', { in: stream, cutoff: freq, q: .91 }, bp);
      const driven = post('valve', 'saturator', { in: form, drive: 10, trim: -5.8, mix: .85 });
      const fizz = post('fizz', 'filter.svf', { in: stream, cutoff: 6500 }, hp);
      const bypass = post('leak', 'gain', { in: fizz, gain: .21 });
      const thin = post('high', 'filter.svf', { in: [driven, bypass], cutoff: 335 }, hp);
      const gain = motion('density', 'Steam · density', [
        [0, .1], [21, .19], [24, .49], [31, .75], [38.9, .86], [40, .1], [47, .12],
        [53, .59], [54, .77], [61, .82], [66, .72], [70, .83], [74, .79], [79, .95], [80, 0],
      ], .61);
      return post('flow', 'gain', { in: thin, gain });
    }),
  part('links', 'Chain', 'static', 4, .68, -.23, { tile: .53, reflection: .119 },
    ({ add, pitch, hit, gate, times, finish, post }) => {
      const noise = add('shake', 'noise', { amplitude: .32 });
      const bright = add('shavings', 'filter.svf', { in: noise, cutoff: 6900 }, hp);
      const strike = add('strike', 'exciter.burst', { gate, duration: .0046, amplitude: .79, brightness: .76 });
      const ring = add('links', 'resonator.modal', {
        frequency: pitch, excitation: strike, decay: .238, structure: .075, brightness: .78, damping: .29,
      }, { modes: 7 });
      const dry = finish([bright, times('steel', ring, .63)], hit('rattle', .155, -.68));
      return post('dark', 'filter.svf', { in: dry, cutoff: 11200 });
    }),

  part('room', 'Fluorescent', null, 2, .73, 0, { well: .37 },
    ({ add, pitch, times, env, finish, post }) => {
      const flutter = add('flutter', 'random.smooth', { frequency: [.89, .62], offset: .79, depth: .18 });
      const dirty = add('dust', 'noise.dust', { density: [271, 319], amplitude: .55 });
      const noise = add('air', 'noise.color', { amplitude: [.29, .29] }, { color: 'pink' });
      const tone = add('ballast', 'oscillator.wavetable', {
        frequency: times('unstable', pitch, [.998, 1.002]), amplitude: .115,
      }, { frames: [frame(.36, 1, .076, .38, 0, .25, 0, .03, 0, .12)] });
      const dry = finish([dirty, noise, tone], times('level', flutter, env('mains', .375, 2.8, .83, 1.16)));
      const hush = post('muffle', 'filter.svf', { in: dry, cutoff: 4960 });
      return post('vent', 'filter.svf', { in: hush, cutoff: 105 }, hp);
    }),
  part('cable', 'Lift cable', 'pit', 3, .67, .11, { well: .68 },
    ({ add, pitch, times, plus, env, finish, post }) => {
      const pull = env('pull', 6.61, .55, 1, 1.3, 0, .19);
      const rise = plus('bend', times('glide', pull, .061), .941);
      const string = times('sweep', pitch, rise);
      const unstable = add('strain', 'random.smooth', { frequency: [1.32, .91], offset: [.998, 1.002], depth: .005 });
      const upper = add('edge', 'oscillator', { frequency: times('inharmonic', string, 1.477), amplitude: .214 });
      const rubbing = add('friction', 'oscillator.phase', {
        frequency: times('grain', string, unstable), phase: times('depth', pull, upper), feedback: .094, amplitude: .114,
      });
      const voice = finish(rubbing, env('lift', 4.12, 1.6, .86, 1.39, -.36, .34));
      return post('shine', 'filter.svf', { in: voice, cutoff: 4250 });
    }),
  part('alarm', 'Alarm circuit', 'pit', 4, .47, 0, { well: .39, tile: .24 },
    ({ add, times, plus, pitch, env, finish, post, motion }) => {
      // Alternating bands of harmonics open slowly around a sustained pedal.
      const bend = plus('tune', times('drop', env('approach', .001, 1.23, .04, .26, -.44), .038), 1);
      const f = times('pitch', bend, pitch);
      const base = add('panel', 'oscillator', { frequency: times('unison', f, [.988, 1.012]), amplitude: .28 }, saw);
      const pressure = env('tone', 1.03, 2.44, .47, .57, -.46);
      const upper = add('buzz', 'oscillator.wavetable', {
        frequency: times('double', f, [2.007, 1.993]), amplitude: -.59, position: pressure,
      }, { frames: [
        frame(1, .34, .12, .23, 0, .05), frame(.39, .46, .71, .94, .72, .26, -.065, -.1, .06, .23),
        frame(.33, .29, .27, .33, .41, .5, .82, 1, .79, .41, .23, .15, .12, .16, .28, .49, .41, .22),
      ] });
      const body = finish([base, upper], env('bloom', .34, 1.83, .67, .77, -.41, -.36));
      const dirt = post('amplifier', 'saturator', { in: body, drive: 11, mix: .92, trim: -8.7 });
      const cutoff = motion('alarm-open', 'Alarm · harmonics', [
        [0, 340], [17, 430], [24, 970], [29, 450], [37, 1570], [39.9, 2360], [40, 320],
        [47, 490], [53.6, 2490], [54, 1640], [58, 730], [62, 1870], [65, 980],
        [69, 2780], [73, 1260], [76, 3300], [79.6, 4920], [80, 180],
      ], 1360);
      const face = post('slot', 'filter.svf', { in: dirt, cutoff, q: 1.08 });
      return post('hollow', 'filter.svf', { in: face, cutoff: 124 }, hp);
    }),
  part('slab', 'Fire door', null, 2, .72, 0, { tile: .61, well: .48 },
    ({ add, pitch, gate, times, plus, hit, finish, post }) => {
      const air = add('impact', 'exciter.burst', { gate, duration: .087, brightness: .22, amplitude: 1.1 });
      const beam = add('steel', 'resonator.modal', {
        frequency: pitch, excitation: air, structure: .133, brightness: .73, decay: 2.7, damping: .29,
      }, { modes: 8 });
      const fall = plus('sink', times('slide', hit('drop', 1.72, -.81, 0), .87), .47);
      const weight = add('concrete', 'oscillator.phase', { frequency: times('tuning', pitch, fall), amplitude: .44, feedback: .133 });
      const voice = finish([times('mass', beam, .47), air, weight], hit('tail', 3.17, -.73, .003));
      return post('crush', 'saturator', { in: voice, drive: 8, trim: -5.8, mix: .91 });
    }),
];
