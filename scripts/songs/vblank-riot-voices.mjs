// All voices run inside SQRCTL. No external samples or plug-ins.
import { bpm, calls, rises } from './vblank-riot-score.mjs';

const hp = { mode: 'highpass' }, bp = { mode: 'bandpass' }, saw = { wave: 'saw' };
const part = (id, name, bus, voices, level, pan, sends, build) => ({ id, name, bus, voices, level, pan, sends, build });

export const instruments = [
  part('kick', 'Concrete', 'beat', 2, .88, 0, { room: .09 },
    ({ add, pitch, hit, gate, env, times, plus, finish, post, motion }) => {
      // A separate short key opens space under the punch. Using the full
      // distorted drum as the key would pin the compressor for the entire beat.
      const trigger = hit('punch', .053, -.35, 0);
      add('key-out', 'group.output', { in: trigger }, { port: 'punch', kind: 'signal' });
      const snap = times('snap', hit('impact', .014, -.71, 0), 1020);
      const dip = times('drop', hit('dive', .088, -.64, 0), 136);
      const tail = times('tail', hit('settle', .175, -.58, 0), 11);
      const sine = add('cone', 'oscillator', { frequency: [pitch, snap, dip, tail], amplitude: .89 });
      const stick = add('tip', 'exciter.burst', { gate, duration: .012, amplitude: 1.24, brightness: .72 });
      const thwack = times('crack', add('cap', 'oscillator', { frequency: [snap, plus('ring', dip, 1370)] }),
        hit('contact', .022, -.58, .0002));
      // Overload a second copy, emphasize the moving midrange and clip
      // again. Keep the clean cone in parallel for a stable tuned bottom.
      const hot = add('preamp', 'saturator', { in: [sine, stick], drive: 17.8, bias: .24 });
      const center = plus('throat', times('travel', hit('bite', .25, -.45, 0), 990), 435);
      const bark = add('scoop', 'filter.svf', { in: hot, cutoff: center, q: 1.76 }, bp);
      const thin = add('edge', 'filter.svf', { in: hot, cutoff: 116, q: .64 }, hp);
      const fuzz = add('overload', 'saturator', { in: [thin, bark], drive: 14.4 });
      const mids = add('split', 'filter.svf', { in: fuzz, cutoff: 142, q: .66 }, hp);
      const growl = times('growl', mids, plus('push', times('burst', trigger, .34), .52));
      const teeth = add('teeth', 'filter.svf', { in: mids, cutoff: 1860, q: 1.07 }, bp);
      const rip = add('rip', 'saturator', { in: teeth, drive: 13.5, trim: -8.3 });
      const tok = add('hammer', 'oscillator.phase', {
        frequency: plus('point', times('whip', hit('sweep', .051, -.57, 0), 2270), 590), feedback: .123,
      });
      const knock = times('knock', tok, hit('strike', .046, -.49, .0003));
      const body = finish([sine, growl, rip, times('click', [stick, thwack, knock], .73)],
        env('length', .00022, .306, .36, .021, -.19));
      const grit = motion('heat', 'Concrete · drive', [[0, 0], [7, 0], [8, 3], [16, 5], [24, 2], [38, 6], [40, 3],
        [55, 5], [56, 0], [75, 0], [80, 7], [88, 4], [96, 7], [104, 0], [111, 1], [112, 5], [128, 7], [140, 4]], 4);
      const clip = post('bus', 'saturator', { in: body, drive: grit, mix: .61, trim: -3.2 });
      const bite = post('presence', 'filter.svf', { in: clip, cutoff: 3500, q: .79 }, hp);
      const spark = post('spark', 'gain', { in: bite, gain: .65 });
      return post('cabinet', 'filter.svf', { in: [clip, spark], cutoff: 11400, q: .68 });
    }),
  part('back', 'Warehouse clap', 'beat', 2, .68, 0, { room: .55, hall: .14 },
    ({ add, times, hit, finish, post }) => {
      const hiss = add('noise', 'noise', { amplitude: 1.37 });
      const body = add('palms', 'filter.svf', { in: hiss, cutoff: 1260, q: 1.17 }, bp);
      const air = add('fingers', 'filter.svf', { in: hiss, cutoff: 4460, q: .8 }, bp);
      const smack = times('snap', [body, air], hit('whip', .061, -.52));
      const trail = times('slap', body, hit('tail', .28, -.58, .021));
      const dry = finish([smack, trail], hit('gate', .44, .47));
      const l = post('first', 'delay', { in: dry, seconds: [.0095, .012], feedback: 0 });
      const r = post('second', 'delay', { in: dry, seconds: [.021, .023], feedback: 0 });
      return post('heat', 'saturator', { in: [dry, l, r], drive: 5.7, trim: -4.2 });
    }),
  part('snare', 'Rivet', 'beat', 4, .58, -.05, { room: .42, hall: .11 },
    ({ add, times, pitch, hit, finish, post }) => {
      const bend = times('bend', hit('down', .063, -.72, 0), 163);
      const shell = add('shell', 'oscillator.phase', { frequency: [pitch, bend], feedback: .104, amplitude: .7 });
      const wire = add('wire', 'noise', { amplitude: 1.48 });
      const fizz = add('top', 'filter.svf', { in: wire, cutoff: 3240, q: 1.1 }, bp);
      const dry = finish([times('body', shell, hit('drum', .126, -.52)), fizz], hit('tail', .21, -.59));
      return post('crunch', 'saturator', { in: dry, drive: 7, trim: -2.6 });
    }),
  part('hat', 'Tin foil', 'beat', 2, .95, .19, { room: .23 },
    ({ add, env, finish }) => {
      const n = add('air', 'noise', { amplitude: .425 });
      const m = add('ring', 'oscillator', { frequency: 2897, amplitude: .57 });
      const steel = add('steel', 'oscillator.phase', { frequency: 7799, phase: m, amplitude: .131 });
      const shine = add('cut', 'filter.svf', { in: [n, steel], cutoff: 7740, q: .94 }, hp);
      return finish(add('top', 'filter.svf', { in: shine, cutoff: 14800 }), env('pedal', .0005, .21, .19, .035, -.52));
    }),
  part('ride', 'Rings', 'beat', 3, .64, -.24, { room: .36, hall: .15 },
    ({ add, hit, times, finish }) => {
      const mod = add('mode', 'oscillator', { frequency: 4722, amplitude: .51 });
      const bell = add('bell', 'oscillator.phase', { frequency: 6864, phase: mod, feedback: .072, amplitude: .117 });
      const coat = add('bronze', 'noise', { amplitude: .32 });
      const shine = add('air', 'filter.svf', { in: [coat, bell], cutoff: 5710, q: .86 }, hp);
      return finish([shine, times('tip', bell, hit('hit', .09))], hit('decay', .63, -.65, .0014));
    }),
  part('tom', 'Hex pads', 'beat', 3, .63, -.17, { room: .39, taps: .14 },
    ({ add, pitch, times, hit, gate, finish, post }) => {
      const f = [pitch, times('bend', hit('fall', .115, -.65, 0), 138)];
      const a = add('thump', 'oscillator.phase', { frequency: f, feedback: .114, amplitude: .77 });
      const b = add('head', 'exciter.burst', { gate, duration: .025, amplitude: .61, brightness: .35 });
      return post('grit', 'saturator', { in: finish([a, b], hit('decay', .32, -.54)), drive: 7, trim: -3 });
    }),

  part('bass', 'Undertow', 'music', 2, .49, 0, {},
    ({ add, pitch, times, plus, env, finish, post, motion }) => {
      const core = add('sub', 'oscillator', { frequency: pitch, amplitude: .69 });
      const f = times('unison', pitch, [1.987, 2.013]);
      const low = add('saws', 'oscillator', { frequency: f, amplitude: .47 }, saw);
      const reed = add('reed', 'pulse', { frequency: times('pair', pitch, [2.023, 1.977]), amplitude: .22, width: .43 });
      const opening = plus('min', times('bite', env('pluck', .004, .22, .09, .038), 1090), 199);
      const rasp = add('snarl', 'filter.svf', { in: [low, reed], cutoff: opening, q: 1.2 });
      const tone = finish([core, rasp], env('shape', .005, .25, .79, .046));
      const drive = post('press', 'saturator', { in: tone, drive: 8.2, mix: .8, trim: -4 });
      const freq = motion('cover', 'Undertow · filter', [[0,131], [6.9,820], [8,1450], [55,1580], [56,136],
        [62,315], [64,1450], [67,378], [71.9,2800], [76,240], [80,3400], [104,231], [110,760], [112,1750]], 1200);
      return post('veil', 'filter.svf', { in: drive, cutoff: freq, q: .76 });
    }),
  part('acid', 'Etch', 'music', 2, .55, -.095, { taps: .26, room: .3 },
    ({ add, pitch, times, env, plus, velocity, finish, post, motion }) => {
      const osc = add('ramp', 'oscillator', { frequency: pitch, amplitude: .58 }, saw);
      const square = add('sub', 'pulse', { frequency: times('half', pitch, .5), width: .41, amplitude: .15 });
      const accent = times('accent', velocity, velocity);
      const sweep = times('pluck', accent, env('twang', .001, .218, .04, .025, -.74));
      const cutoff = plus('floor', times('span', sweep, 3070), 216);
      const squelch = add('resonance', 'filter.svf', { in: [osc, square], cutoff, q: 4.65 });
      const dry = finish(squelch, env('gate', .001, .16, .43, .029));
      const fuzz = post('diodes', 'saturator', { in: dry, drive: 12, trim: -3 });
      const hz = motion('spin', 'Etch · cutoff', [[0,380], [24,540], [26,2100], [27.9,830], [30,3800], [32,900],
        [35,3200], [36,1280], [39.5,6600], [96,4700], [99,1100], [100,3900], [102.8,6700], [132,1450], [136,5400]], 2700);
      const lp = post('tweak', 'filter.svf', { in: fuzz, cutoff: hz, q: 1.19 });
      return post('cut', 'filter.svf', { in: lp, cutoff: 142 }, hp);
    }),

  part('stab', 'Illegal chord', 'music', 8, .43, .06, { room: .48, taps: .2, hall: .13 },
    ({ add, pitch, times, plus, hit, env, finish, post }) => {
      const scoop = plus('tune', times('fall', hit('scoop', .055, -.6, 0), .035), 1);
      const f = times('pitch', pitch, scoop);
      const section = add('brass', 'oscillator', { frequency: times('split', f, [.993, 1.007]), amplitude: .4 }, saw);
      const reed = add('edge', 'pulse', { frequency: f, amplitude: .19, width: .32 });
      const fm = add('hammer', 'oscillator', { frequency: times('ratio', f, 2.003), amplitude: .32 });
      const key = add('piano', 'oscillator.phase', { frequency: f, amplitude: .39, phase: times('attack', fm, hit('metal', .114, -.78)) });
      const bright = plus('floor', times('arc', hit('whack', .21, -.6), 5400), 720);
      const stack = add('bloom', 'filter.svf', { in: [section, reed, key], cutoff: bright, q: .87 });
      const chords = finish(stack, env('release', .002, .19, .29, .095, -.47));
      const body = post('desk', 'saturator', { in: chords, drive: 8.5, trim: -5.3 });
      return post('thin', 'filter.svf', { in: body, cutoff: 204 }, hp);
    }),
  part('hoover', 'Vacuum cleaner', 'music', 2, .5, 0, { room: .28, hall: .27, taps: .2 },
    ({ add, pitch, times, plus, hit, env, finish, post }) => {
      // A fast rise from below the key, then a slower fall back to pitch.
      const bend = times('up', hit('climb', .42, -.14, .067), .83);
      const pull = times('down', hit('pull', .081, -.13, 0), -.26);
      const f = times('siren', pitch, plus('bend', [bend, pull], 1));
      const width = add('swing', 'lfo', { frequency: [3.8, 4.13], depth: .32, offset: .49 });
      const a = add('hive', 'pulse', { frequency: times('wide', f, [.978, 1.023]), amplitude: .32, width });
      const b = add('sting', 'pulse', { frequency: times('narrow', f, [1.009, .991]), amplitude: .32, width });
      const sub = add('octave', 'oscillator', { frequency: times('low', f, .5), amplitude: .46 }, saw);
      const high = add('buzz', 'oscillator', { frequency: times('high', f, [1.979, 2.028]), amplitude: .28 }, saw);
      const dry = finish([a, b, sub, high], env('swarm', .008, .29, .76, .115));
      const edge = post('clamp', 'saturator', { in: dry, drive: 6.7, trim: -3 });
      const mod = post('motion', 'lfo', { frequency: [.35, .29], offset: [.012, .017], depth: .0038 });
      const smear = post('swirl', 'delay', { in: edge, seconds: mod, feedback: .28 });
      const wide = post('blend', 'crossfade', { a: edge, b: smear, mix: .29 });
      const thin = post('body', 'filter.svf', { in: wide, cutoff: 173 }, hp);
      return post('baffle', 'filter.svf', { in: thin, cutoff: 4960, q: .72 });
    }),
  part('lead', 'Raster blade', 'music', 2, .5, 0, { taps: .22, hall: .28, room: .22 },
    ({ add, pitch, times, plus, hit, env, velocity, finish, post, motion }) => {
      const lfo = add('vibrato', 'lfo', { frequency: 5.85, depth: .006 });
      const vib = times('depth', env('hold', .28, .2, .9, .06, 0, .3), lfo);
      const bend = times('scoop', hit('swoop', .069, -.56, 0), -.046);
      const f = times('centre', pitch, plus('tune', [vib, bend], 1));
      const stack = [[1,.45], [[.994, 1.006],.3], [[1.012, .988],.24], [[.979, 1.021],.14], [[2.011, 1.989],.115]];
      const waves = stack.map(([detune, amplitude], j) => add('blade-' + j, 'oscillator',
        { frequency: j ? times('offset-' + j, f, detune) : f, amplitude }, saw));
      const octave = add('square', 'pulse', { frequency: times('octave', f, .5), amplitude: .24, width: .47 });
      const accent = times('touch-filter', velocity, env('flare', .004, .28, .32, .06, -.5));
      const cutoff = plus('base', times('travel', accent, 6400), 1620);
      const filter = add('edge', 'filter.svf', { in: [...waves, octave], cutoff, q: 1.05 });
      const dry = finish(filter, env('gate', .003, .13, .82, .061, -.43));
      const drive = post('overload', 'saturator', { in: dry, drive: 6.4, trim: -3.2 });
      const tone = motion('light', 'Raster blade · light', [[0, 1300], [40, 2600], [47.9, 5800], [48, 4800],
        [55, 8200], [64, 1240], [67, 2700], [72, 4500], [76, 860], [88, 6100], [95.8, 7700], [112, 5900], [127, 9100]], 5100);
      const lp = post('cover', 'filter.svf', { in: drive, cutoff: tone });
      return post('weight', 'filter.svf', { in: lp, cutoff: 173 }, hp);
    }),
  part('reply', 'Shadow', 'music', 2, .42, -.12, { taps: .3, hall: .39 },
    ({ add, pitch, times, env, finish }) => {
      const sub = add('octave', 'oscillator', { frequency: times('detune', pitch, [.498, .502]), amplitude: .27 }, saw);
      const mod = add('mod', 'oscillator', { frequency: times('ratio', pitch, 2.01), amplitude: .132 });
      const main = add('main', 'oscillator.phase', { frequency: pitch, phase: mod, feedback: -.096, amplitude: .48 });
      return finish([sub, main], env('call', .013, .39, .71, .105));
    }),
  part('chip', 'Copper list', 'music', 2, .46, -.13, { taps: .42, hall: .2 },
    ({ add, pitch, times, env, finish, post, motion }) => {
      const width = add('bits', 'lfo', { frequency: 6.4, depth: .13, offset: .31 });
      const pulse = add('pulse', 'pulse', { frequency: pitch, width, amplitude: .265 });
      const sine = add('chime', 'oscillator', { frequency: times('octave', pitch, .5), amplitude: .15 });
      const raw = finish([pulse, sine], env('blip', .001, .078, .36, .014, -.34));
      const cutoff = motion('clock', 'Copper · clock', [[0,2020], [6.8,5100], [32,1350], [39.5,3250], [59,1300], [63.9,3160],
        [71,3680], [76,2730], [79,7520], [88,3410], [104,7390], [110,2200], [112,5700], [120,3800], [128,5570], [142.5,1690]], 3800);
      return post('speaker', 'filter.svf', { in: raw, cutoff, q: .81 });
    }),
  part('pad', 'Phosphor', 'music', 8, .45, 0, { hall: .7 },
    ({ add, pitch, times, env, finish, post, motion }) => {
      const drift = add('drift', 'random.smooth', { frequency: [.62, .51], offset: [.994, 1.006], depth: .004 });
      const layer = add('strings', 'oscillator', { frequency: times('tune', pitch, drift), amplitude: .179 }, saw);
      const pwm = add('width', 'lfo', { frequency: [.31, .45], offset: .51, depth: .22 });
      const reed = add('reeds', 'pulse', { frequency: times('octave', pitch, [2.009, 1.991]), amplitude: .092, width: pwm });
      const dry = finish([layer, reed], env('breathe', .24, .81, .76, .52, -.41, -.36));
      const cutoff = motion('color', 'Phosphor · glow', [[0,360], [6,1550], [40,970], [55,2110], [56,460], [63.9,3700],
        [64,780], [71.9,2350], [79,3410], [88,1730], [111,2970], [112,1650], [127,3400]], 1850);
      const lp = post('veil', 'filter.svf', { in: dry, cutoff });
      return post('split', 'filter.svf', { in: lp, cutoff: 163 }, hp);
    }),
  part('bell', 'Glass monitor', 'music', 5, .61, .095, { hall: .6, taps: .4 },
    ({ add, pitch, times, env, hit, finish }) => {
      const partial = add('partial', 'oscillator', { frequency: times('ratio', pitch, 3.006), amplitude: .34 });
      const mod = times('clink', partial, hit('strike', .44, -.76));
      const fm = add('glass', 'oscillator.phase', { frequency: pitch, amplitude: .49, phase: mod, feedback: .035 });
      const ping = add('ring', 'oscillator', { frequency: times('ringing', pitch, [2.002, 1.998]), amplitude: .18 });
      return finish([fm, ping], env('key-up', .002, .94, .08, .58, -.61));
    }),

  part('radio', 'S T R O B O H O L I C S', 'mixer-sum', 2, .75, 0, { room: .29 },
    ({ add, pitch, hit, times, plus, env, finish, motion, post }) => {
      // A miniature formant synthesizer. Follow the /r/ into two /oʊ/
      // diphthongs, open the jaw on /ɒ/ and close on /lɪ/. The consonants
      // run independently of the pitched source, including the final /ks/.
      const bend = plus('tune', times('stress', hit('accent', .21, -.27, 0), .144), .945);
      const carrier = add('larynx', 'oscillator', { frequency: times('tuning', pitch, bend), amplitude: .73 }, saw);
      const dry = finish(carrier, env('speech', .009, .23, .79, .019));
      const timeline = (key, label, pairs) => motion(key, label, [[0, pairs[0][1]],
        ...calls.flatMap(b => pairs.map(([t, v]) => [b + t / 16, v]))], pairs[0][1]);
      const vowels = [
        [0,370,1280,1630], [1.86,380,1190,1550], [2.4,540,910,2490], [3.7,480,850,2420],
        [4.85,355,735,2240], [5.4,300,860,2120], [5.9,505,986,2410], [7,460,872,2390],
        [7.85,350,770,2220], [8.14,720,1150,2670], [9.44,774,1180,2650], [10.25,690,1120,2570],
        [10.72,350,980,2740], [11.18,339,1240,2700], [11.59,425,2070,2720], [12.85,407,2150,2710], [13.2,380,2320,2880],
      ];
      const noise = post('air', 'noise', { amplitude: .89 });
      const breaths = timeline('breath', 'Radio · aspiration', [[0,0],[1.31,0],[1.4,.33],[1.83,0],[5.3,0],[5.36,.19],
        [5.61,0],[7.83,0],[8.09,.36],[8.52,.31],[8.91,0],[13.31,0],[13.43,.41],[13.64,0]]);
      const breath = post('whisper', 'gain', { in: noise, gain: breaths });
      const edge = post('glottis', 'dc.block', { in: [dry, breath], cutoff: 810 });
      const throat = [5.7, 9.5, 11].map((q, j) => {
        const name = 'formant-' + (j + 1);
        const cutoff = timeline(name, 'Radio · F' + (j + 1), vowels.map(v => [v[0], v[j + 1]]));
        const band = post(name + '-bp', 'filter.svf', { in: edge, cutoff, q }, bp);
        return post(name + '-trim', 'gain', { in: band, gain: [1, .61, .38][j] });
      });
      const fricatives = timeline('hiss', 'Radio · S T K S', [[0,0],[.17,.37],[.94,.39],[1.15,0],[1.31,0],[1.38,.73],[1.59,0],
        [13.3,0],[13.4,.59],[13.58,.22],[13.83,.41],[14.67,.37],[15.24,0]]);
      const s = post('teeth', 'filter.svf', { in: noise, cutoff: 6270, q: 1.53 }, bp);
      const consonants = post('sibilance', 'gain', { in: s, gain: fricatives });
      return post('am', 'saturator', { in: [...throat, consonants], drive: 6, trim: -2.4 });
    }),
  part('crash', 'Shards', 'air', 2, .6, -.05, { hall: .43, room: .48 },
    ({ add, hit, plus, times, finish }) => {
      const hiss = add('dust', 'noise', { amplitude: [.54, .54] });
      const foil = add('edge', 'filter.svf', { in: hiss, cutoff: 4620, q: .81 }, hp);
      const cutoff = plus('min', times('fall', hit('wash', 2.45, -.23), 11500), 2500);
      return finish(add('shimmer', 'filter.svf', { in: foil, cutoff }), hit('crash', 2.4, -.66, .006));
    }),
  part('sweep', 'Flyback', 'air', 1, .49, 0, { hall: .34 },
    ({ add, env, times, finish, post, motion }) => {
      const noise = add('spray', 'noise', { amplitude: [.7, .7] });
      const chop = add('pulses', 'lfo', { frequency: bpm / 15, offset: .79, depth: .2 });
      const dry = finish(times('chop', noise, chop), env('lift', 1.82, .2, 1, .036, 0, .35));
      const cutoff = motion('climb', 'Flyback · frequency', [[0,120], ...rises.flatMap(([b, to]) =>
        [[b, 170], [b + (to - b) * .56, 890], [to - .32, 3260], [to - .01, 8750]])], 1750);
      const thin = post('lift', 'filter.svf', { in: dry, cutoff, q: 2.64 }, bp);
      return post('valve', 'saturator', { in: thin, drive: 2.2, trim: -4 });
    }),
  part('boom', 'Tube implosion', 'air', 1, .71, 0, { hall: .67 },
    ({ add, pitch, times, plus, hit, finish, post }) => {
      const ratio = plus('drop', times('arc', hit('whine', 1.69, -.91, 0), 3.2), .81);
      const f = times('pitch', pitch, ratio);
      const a = add('pressure', 'oscillator.phase', { frequency: f, amplitude: .63, feedback: .125 });
      const n = add('fracture', 'noise.color', { amplitude: [1.6, 1.6] }, { color: 'pink' });
      const cutoff = plus('floor', times('fall', hit('blast', .91, -.69), 6300), 226);
      const grit = add('debris', 'filter.svf', { in: n, cutoff, q: 1 });
      const dry = finish([a, grit], hit('tail', 3.2, -.69, .002));
      return post('dust', 'saturator', { in: dry, drive: 5.2, trim: -4.7 });
    }),
];
