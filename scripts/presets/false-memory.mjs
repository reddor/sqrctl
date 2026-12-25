import assert from 'node:assert/strict';
import { preset, key, range, unit, level, seconds, hz } from './builder.mjs';

export const falseMemory = [];

// Operators are numbered from 1. A carrier goes to the output, a modulator
// feeds one or more lower-numbered phase inputs. Depth and feedback use cycles.
function carrier(ratio, amount, attack, decay, sustain, curve = -.54) {
  return { ratio, amount, attack, decay, sustain, curve, targets: [] };
}
function mod(to, ratio, depth, attack, decay, sustain = 0, curve = -.6) {
  return { ...carrier(ratio, depth, attack, decay, sustain, curve), targets: [to].flat() };
}

function instrument(info, operators, { voices = 8, bend = 2, index = 1, touch = .85, feedback, accent, release, drift, vibrato }) {
  assert.equal(operators.length, 6);
  const b = preset(...info, { voices, pitchBendRange: bend });
  b.add('key', 'note');
  // Soft playing reduces the modulation index independently of the final VCA.
  b.add('response', 'crossfade', { a: 1 }, {}, 'Velocity to brightness');
  b.wire('key', 'response', 'b', 'velocity');
  b.control('touch', touch, unit, 'response', 'mix', 'Touch sensitivity');
  b.add('depth', 'gain'); b.wire('response', 'depth');
  b.control('index', index, range(0, 1.8), 'depth', 'gain', 'FM index');
  const tail = b.control('release', release, seconds(5), null, 'release', 'Carrier release · seconds');

  // One moving pitch reference preserves the frequency ratios of a whole stack.
  if (drift || vibrato) {
    b.add('motion', 'lfo', { frequency: vibrato ? 5.35 : .46, offset: 1 });
    if (vibrato) {
      b.add('fade-in', 'adsr.curved', { attack: .42, attackCurve: .45, sustain: 1, release: .4 });
      b.wire('key', 'fade-in', 'gate', 'gate');
      b.add('shake', 'gain'); b.wire('fade-in', 'shake');
      b.control('vibrato', vibrato, range(0, .018), 'shake', 'gain', 'Delayed vibrato');
      b.wire('shake', 'motion', 'depth');
    } else {
      b.control('drift', drift, range(0, .017), 'motion', 'depth', 'Tape drift');
      b.add('flutter', 'random.smooth', { frequency: 5.4, depth: .0012 });
    }
    b.add('pitch', 'multiply'); b.wire('key', 'pitch', 'a', 'pitch'); b.wire('motion', 'pitch', 'b');
    if (drift) b.wire('flutter', 'pitch', 'b');
  }
  b.add('vca', 'gain', {}, {}, 'Carrier mix'); b.wire('key', 'vca', 'gain', 'velocity');
  for (const [i, op] of operators.entries()) {
    const n = i + 1, id = 'op' + n, isMod = op.targets.length > 0;
    const { ratio, amount, attack, decay, sustain, curve } = op;
    const name = `${n} · ${isMod ? 'Modulator → ' + op.targets.join(' + ') : 'Carrier'}`;
    const pitch = b.add(id + '-pitch', 'gain', { gain: ratio }, {}, `${n} · Ratio`);
    if (drift || vibrato) b.wire('pitch', pitch);
    else b.wire('key', pitch, 'in', 'pitch');
    const env = b.add(id + '-env', 'adsr.curved', { attack, decay, sustain, decayCurve: curve, releaseCurve: -.56,
      ...(isMod ? { release: Math.min(release, decay) } : {}) }, {}, `${n} · Envelope`);
    b.wire('key', env, 'gate', 'gate');
    if (!isMod) b.wire(tail, env, 'release');
    b.add(id, 'oscillator.phase', {}, {}, name); b.wire(pitch, id, 'frequency');
    const amp = b.add(id + '-level', 'gain', { gain: amount }, {}, `${n} · ${isMod ? 'Depth' : 'Level'}`);
    b.wire(env, amp);
    if (n === accent[0]) b.control('accent', amount, range(0, amount * 2), amp, 'gain', accent[1]);
    if (n === 6) b.control('feedback', feedback, range(0, .18), id, 'feedback', 'Op 6 feedback · cycles');
    if (isMod) {
      const dynamic = b.add(id + '-touch', 'gain', {}, {}, `${n} · Dynamic index`);
      b.wire(amp, dynamic); b.wire('depth', dynamic, 'gain'); b.wire(dynamic, id, 'amplitude');
      for (const target of op.targets) {
        assert(target > 0 && target < n, name);
        b.wire(id, 'op' + target, 'phase');
      }
    } else {
      b.wire(amp, id, 'amplitude'); b.wire(id, 'vca');
    }
  }
  b.output('vca');
  return b;
}

// Run the rack after summing voices. A high-passed wet signal keeps low
// notes centered while the upper harmonics move across the stereo field.
function sound(id, title, tags, description, operators, settings) {
  const { tone, chorus, echo, hall, drive, pump, volume } = settings;
  const info = ['memory-' + id, 'FM · ' + title, description,
    ['instrument', 'synth', 'false-memory', 'false memory', 'dx7', 'fm', 'six-operator', 'modern 80s', 'synthwave', ...tags.split(' ')]];
  const voice = instrument(info, operators, settings);
  const b = preset(...info), synth = b.embed(voice, 'fm-');
  b.wire(b.input('midi', 'midi', 'Keyboard'), synth, 'midi');
  for (const n of voice.graph.nodes.filter(n => n.type === 'group.input')) {
    b.control(n.data.port, n.parameters.default, n.metadata[key].sliders.default, synth, n.data.port, n.name);
  }
  b.add('dc', 'dc.block', { cutoff: tags.includes('bass') ? 12 : 26 }, {}, 'DC removal');
  b.wire(synth, 'dc', 'in', 'audio');
  let last = 'dc';
  const insert = (id, type, params, name) => {
    b.add(id, type, params, {}, name); b.wire(last, id); last = id;
  };
  if (drive) insert('drive', 'saturator', { drive, trim: -drive + 1 }, 'Soft drive');
  insert('tone', 'filter.svf', { q: .64 }, 'Low pass');
  b.control('tone', tone, hz(650, 15500), 'tone', 'cutoff', 'Tone · Hz');
  if (chorus) {
    b.add('drift', 'lfo', { frequency: [.27, .39], depth: [.0022, -.0028], offset: [.013, .018] }, {}, 'Stereo sweep');
    b.add('doubler', 'delay', { feedback: .035 }); b.wire('drift', 'doubler', 'seconds'); b.wire(last, 'doubler');
    b.add('width', 'crossfade'); b.wire(last, 'width', 'a'); b.wire('doubler', 'width', 'b');
    b.control('chorus', chorus, range(0, .55), 'width', 'mix', 'Chorus'); last = 'width';
  }
  if (echo || hall) {
    b.add('wet', 'filter.svf', { cutoff: 250 }, { mode: 'highpass' }, 'Return low cut'); b.wire(last, 'wet');
    b.add('mix', 'gain', {}, {}, 'Dry + returns'); b.wire(last, 'mix');
    if (echo) {
      const [time, feedback, amount] = echo;
      b.add('echo', 'delay', { feedback }); b.wire('wet', 'echo');
      b.control('time', time, range(.04, .9, 'logarithmic'), 'echo', 'seconds', 'L/R echo · seconds');
      b.add('send', 'gain'); b.wire('echo', 'send'); b.wire('send', 'mix');
      b.control('echo', amount, range(0, .6), 'send', 'gain', 'Echo level');
    }
    if (hall) {
      const [decay, amount] = hall;
      b.add('hall', 'reverb', { decay, mix: 1, damping: .42 }, {}, 'Digital hall'); b.wire('wet', 'hall');
      if (echo) b.wire('send', 'hall');
      b.add('space', 'gain'); b.wire('hall', 'space'); b.wire('space', 'mix');
      b.control('space', amount, range(0, 1.2), 'space', 'gain', 'Hall level');
    }
    last = 'mix';
  }
  if (pump) {
    // Transport phase resets to zero on every beat. Smooth both edges, then
    // blend the ramp with unity for a playable floor even when stopped.
    b.add('clock', 'transport.beats'); b.add('ramp', 'slew', { rise: .006, fall: .012 });
    b.wire('clock', 'ramp', 'in', 'phase');
    b.add('duck', 'crossfade', { a: 1 }); b.wire('ramp', 'duck', 'b');
    b.control('pump', pump, range(0, .87), 'duck', 'mix', 'Beat pump');
    insert('pulse', 'gain', {}, 'Quarter-note swell'); b.wire('duck', 'pulse', 'gain');
  }
  insert('level', 'gain', {}, 'Output'); b.control('level', volume, level, 'level', 'gain', 'Level');
  const p = b.finish(last, 'audio');
  p.revision = '1';
  falseMemory.push(p);
}

// Keys. Each pair in Liquid Crystal rings for a different length of time.
// The nearly 14:1 modulator is confined to the shortest, quietest tine.
sound('liquid-crystal', 'Liquid Crystal EP', 'keys electric-piano tine stereo',
  'Glossy FM electric piano. Roll a soft ninth, then hit the top note hard. Two slightly detuned bodies stay warm while the third pair flashes like glass.',
  [
    carrier(1, .104, .003, 5.2, .042), mod(1, 1, .195, .001, 1.65, .063),
    carrier([.998, 1.002], .067, .006, 3.8, .025), mod(3, 2, .147, .002, 2.25, .085),
    carrier(1.002, .055, .001, 1.38, 0), mod(5, 13.986, .315, .001, .61, .004, -.36),
  ], { voices: 12, feedback: .036, accent: [5, 'Glass tine'], release: .56, tone: 11600, chorus: .31, hall: [2.65, .38], volume: .88 });

sound('rental-car', 'Rental Car EP', 'keys electric-piano tape vaporwave stereo',
  'A thrift-store electric piano left on the dashboard all summer. The soft attack wobbles under a short metallic knock. Hold low chords and ride Tape drift.',
  [
    carrier(1, .126, .012, 4.2, .08), mod(1, 1, .26, .004, 1.83, .092),
    mod(2, 3, .136, .001, .49), carrier([2.009, 1.991], .057, .018, 2.64, .13),
    carrier(5.018, .031, .002, .38, 0), mod([4, 5], 2, .124, .001, .22),
  ], { voices: 12, touch: .68, feedback: .075, accent: [5, 'Hammer'], drift: .006, release: .94, tone: 3900, drive: 6, chorus: .36, hall: [2.1, .27], volume: .91 });

sound('read-receipt', 'Read Receipt', 'keys digital ballad stereo',
  'A clean piano attack with a second, breathy chord hiding underneath. Play short notes for the knock. Hold a chord for the late octave and its stereo trails.',
  [
    carrier(1, .13, .002, 2.9, .02), mod(1, 2, .242, .001, 1.08, .045),
    mod(1, 7.008, .135, .001, .24), carrier([1.994, 2.006], .066, .56, 2.4, .44, -.24),
    mod(4, 1, .192, .32, 2.7, .52), mod(5, 2.001, .27, .7, 1.3, .43),
  ], { voices: 12, feedback: .109, accent: [4, 'Late octave'], release: 1.4, tone: 8300, echo: [[.3, .45], .29, .23], hall: [3.8, .49], volume: .77 });

sound('infinite-lobby', 'Infinite Lobby', 'keys organ vaporwave stereo',
  'A hotel organ with chrome drawbars. Four carriers stack octaves and a twelfth over a soft click. Hold the top note across chord changes.',
  [
    carrier(1, .093, .015, .35, .91), carrier(2, .064, .023, .26, .85),
    carrier([2.994, 3.006], .037, .025, .44, .75), carrier(4.005, .029, .003, .26, .44),
    mod([1, 2], 2, .088, .001, .18, .24), mod([3, 4, 5], 6, .128, .001, .09),
  ], { feedback: .067, accent: [3, 'Twelfth'], drift: .002, release: .22, tone: 6100, chorus: .43, hall: [3.5, .47], volume: .87 });

// Bells, mallets and plucks
sound('ghost-login', 'Ghost Login', 'bell chime glass ambient stereo',
  'A startup chime from a computer that never existed. Inharmonic sidebands disappear first, leaving two slowly beating rings. Play isolated notes from C4 up.',
  [
    carrier(1, .118, .002, 4.35, 0, -.68), mod(1, 2.711, .42, .001, 1.48),
    carrier([2.004, 1.996], .056, .005, 3.65, 0), mod(3, 3.504, .25, .001, 2),
    carrier(5.437, .028, .002, .68, 0), mod([2, 5], 1.414, .23, .001, .31),
  ], { feedback: .054, accent: [5, 'Crystal edge'], release: 2.48, tone: 10800, echo: [[.45, .6], .21, .19], hall: [4.6, .67], volume: .9 });

sound('pool-tiles', 'Pool Tiles', 'mallet marimba pluck stereo',
  'A hollow FM marimba with a hard ceramic rim. Leave a sixteenth between hits to let the reflections answer. Softer notes lose the woody rattle.',
  [
    carrier(1, .163, .001, .85, 0, -.72), mod(1, 3.975, .41, .001, .156),
    mod(2, 5.71, .15, .001, .07), carrier(4.021, .055, .002, .26, 0),
    mod(4, 1.5, .2, .001, .19), mod([1, 5], 6.8, .115, .001, .064),
  ], { feedback: .11, accent: [4, 'Ceramic rim'], release: .31, tone: 8700, echo: [[.15, .3], .22, .26], hall: [1.75, .28], volume: .79 });

sound('fiber-optic', 'Fiber Optic', 'pluck sequence arp stereo',
  'A bright sequencer pluck with a wire-thin octave. Send it your own short notes. At 100 BPM its two echoes fall on a dotted eighth and a sixteenth.',
  [
    carrier(1, .148, .001, .45, .066, -.74), mod(1, 1, .41, .001, .375, .09),
    mod(2, 2, .26, .001, .17), mod(3, 3, .16, .001, .091),
    carrier(2.006, .063, .004, .29, 0), mod([2, 5], 4.01, .22, .001, .22),
  ], { voices: 6, feedback: .128, accent: [5, 'Octave wire'], release: .12, drive: 3, tone: 10300, echo: [[.45, .15], .31, .37], volume: .97 });

sound('origami', 'Origami Harp', 'pluck harp koto stereo',
  'A bent, metallic pluck above two unison strings. Roll open chords from the bottom up. Raise Pick for a sharper snap or back it off for a soft harp.',
  [
    carrier(1, .094, .002, 2.27, .01, -.72), carrier([1.006, .994], .085, .011, 2.04, 0, -.7),
    mod([1, 2], 2.005, .26, .001, .53, .07), mod(3, 4, .182, .002, .68),
    carrier(3.018, .04, .002, .71, 0), mod([1, 5], 7.13, .23, .001, .14),
  ], { voices: 10, feedback: .081, accent: [6, 'Pick'], release: .86, drive: 3, tone: 9500, hall: [3, .53], volume: .81 });

// Bass and leads. Carbon stays mono. Tunnel Vision splits a detuned upper
// stack across the speakers above a centered, unmodulated sine foundation.
sound('carbon', 'Carbon Bass', 'bass slap funk mono',
  'Rubber bass with a fast steel pop. Play short notes around E1–E2, ghost the sixteenths, then snap an octave up. Fret controls the clink without thinning the low end.',
  [
    carrier(1, .151, .001, .72, .6), mod(1, 1, .39, .001, .44, .145),
    mod(2, 2, .26, .001, .25, .085), carrier(1, .102, .004, .63, .73),
    mod(4, 5, .28, .001, .135, .014), mod(5, 7.008, .22, .001, .068),
  ], { voices: 2, feedback: .108, accent: [5, 'Fret'], release: .083, drive: 8, tone: 7400, volume: 1.17 });

sound('tunnel', 'Tunnel Vision', 'bass reese darksynth stereo',
  'A deep sine floor under two detuned, snarling octaves. Hold long roots near C2, then sweep FM index upward to turn the upper layer inside out.',
  [
    carrier(1, .165, .009, .61, .91), carrier([1.987, 2.013], .095, .012, .94, .77),
    mod(2, 1, .38, .052, .7, .62), carrier([2.018, 1.982], .073, .027, .8, .78),
    mod(4, 2, .24, .24, .95, .85), mod([3, 5], 1, .254, .71, 1.18, .63),
  ], { voices: 2, touch: .5, feedback: .092, accent: [1, 'Sub floor'], release: .24, drive: 10, tone: 3300, volume: 1.02 });

sound('fire-escape', 'Fire Escape', 'lead flute wind stereo',
  'A breathy digital whistle with a burst of air, delayed vibrato and a long answer in the other ear. Play a sparse melody above C4. Bend range is five semitones.',
  [
    carrier(1, .148, .034, .47, .83), mod(1, 2, .147, .017, .36, .34),
    carrier(2.003, .053, .071, .64, .48), mod([1, 3], 1, .103, .32, .85, .68),
    carrier(3.017, .056, .005, .125, .037), mod(5, 6.734, .53, .001, .15, .13),
  ], { voices: 3, bend: 5, vibrato: .0075, feedback: .154, accent: [5, 'Air'], release: .29, tone: 6900, echo: [[.3, .45], .34, .29], hall: [3.55, .44], volume: 1.09 });

sound('chrome', 'Chrome Rush', 'brass lead poly outrun stereo',
  'A stadium brass hook made from sines. The two midrange operators swell into a raspy unison. Punch short three-note chords or hold one high note for the feedback edge.',
  [
    carrier([1.003, .997], .105, .017, .67, .78), mod(1, 1, .35, .083, .34, .46),
    mod(2, 1, .26, .047, .26, .29), carrier([1.993, 2.007], .065, .027, .43, .64),
    mod([1, 4], 2, .215, .06, .48, .33), mod([3, 5], 1, .26, .018, .41, .47),
  ], { voices: 6, touch: .58, feedback: .128, accent: [4, 'Upper brass'], release: .26, drive: 3, tone: 8100, chorus: .24, hall: [1.9, .31], volume: 1.12 });

// Pads. Longer modulation attacks than carrier attacks let the spectrum
// keep changing after the apparent volume has settled.
sound('pastel-rain', 'Pastel Rain', 'pad bell dreamwave stereo',
  'Bells dissolve into a slow, wide pad as a second modulation stack wakes up. Play an open fifth with a ninth on top. Turn Rain down to leave just the swell.',
  [
    carrier([.997, 1.003], .1, .65, 2.6, .84), mod(1, 2, .27, 1.44, 2.1, .39, -.22),
    carrier([2.008, 1.992], .046, 1.04, 2.75, .77), mod([2, 3], 1, .19, 2.4, 1.7, .47),
    carrier(2, .098, .002, 1.94, 0), mod(5, 5.013, .33, .001, .48, 0),
  ], { voices: 10, feedback: .053, accent: [5, 'Rain'], release: 2.38, tone: 8500, chorus: .33, hall: [4.25, .62], volume: .97 });

sound('scanlines', 'Scanline Choir', 'pad choir vocal stereo',
  'A wordless choir from a low-resolution cutscene. The upper pair slides into a nasal ah as the lower octave settles. Play triads around C3 and hold for two bars.',
  [
    carrier([1.002, .998], .081, .41, 1.3, .74), mod(1, 2, .16, .64, 1.7, .65),
    carrier([2.985, 3.015], .045, .78, 1.74, .79), mod(3, 1, .26, 1.22, 1.44, .62),
    carrier([4.01, 3.99], .029, .29, 1.2, .46), mod([2, 4, 5], 2, .15, 1.87, 2.32, .78),
  ], { touch: .49, feedback: .068, accent: [3, 'Vowel'], drift: .0029, release: 1.91, tone: 3700, chorus: .41, hall: [4.5, .74], volume: 1.01 });

sound('sunset', 'Sunset.exe', 'pad chords synthwave sidechain stereo',
  'A pink horizon in four-on-the-floor time. Press Play to hear the beat pump. Hold broad chords while the two detuned stacks get brighter. The sweep follows the transport without a kick input.',
  [
    carrier([.994, 1.006], .102, .065, .85, .84), mod(1, 1, .31, .011, .84, .56),
    mod(2, 2, .19, .62, 1.53, .74), carrier([1.006, .994], .08, .11, 1.62, .83),
    mod(4, 2, .29, .39, 1.46, .71), mod([1, 3, 5], 1, .24, .72, 1.67, .52),
  ], { touch: .61, feedback: .11, accent: [4, 'Second stack'], release: .92, tone: 7200, chorus: .26, hall: [2.4, .39], pump: .71, volume: 1.25 });

sound('last-train', 'Last Train Home', 'pad ambient cinematic stereo',
  'Half-speed end credits. A dark octave below the key supports a slowly rising metallic halo. Hold just two notes above C3, then let the tail disappear into the next chord.',
  [
    carrier(.5, .089, .51, 2.7, .87), mod(1, 1, .115, 1.31, 2.6, .43),
    carrier([1.004, .996], .072, .84, 3.13, .78), mod(3, .5, .235, 2.4, 2.87, .55),
    carrier([3.007, 2.993], .034, 2.08, 3.67, .57), mod([4, 5], 1.503, .27, 2.9, 3.8, .43),
  ], { voices: 10, touch: .44, feedback: .086, accent: [5, 'Halo'], drift: .0038, release: 3.12, tone: 4050, hall: [5.1, .7], volume: .95 });
