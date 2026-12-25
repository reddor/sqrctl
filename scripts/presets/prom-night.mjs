import { preset, key, oscillator, range, hz, seconds, unit, level } from './builder.mjs';

export const promNight = [];

// Keep the chorus, delays and halls running across note changes. Only the
// gated snare needs its own room per hit so a flam can have two closing gates.
function sound(id, title, tags, description, options = {}) {
  const { voices = 8, bend = 2, chorus, echo, hall, arp } = options;
  const info = [`prom-${id}`, `’86 · ${title}`, description,
    ['instrument', 'synth', '80s', '1980s', 'prom-night-86', 'prom night', 'synthpop', ...tags.split(' ')]];
  const voice = preset(...info, { voices, pitchBendRange: bend });
  voice.add('note', 'note');
  function save(source, volume) {
    let b = voice;
    let last = b.add('velocity', 'gain', {}, {}, 'Playing dynamics');
    for (const layer of [source].flat()) b.wire(layer, last);
    b.wire('note', last, 'gain', 'velocity');
    if (chorus || echo || hall || arp) {
      voice.output(last);
      b = preset(...info);
      const synth = b.embed(voice, 'voice-');
      let midi = b.input('midi', 'midi', 'Keyboard');
      if (arp) {
        b.add('arp', 'midi.arpeggiator', {}, { direction: 'updown', octaves: 2 }, 'Two octaves');
        b.wire(midi, 'arp');
        b.control('rate', .25, range(.125, 1, 'linear', .125), 'arp', 'rate', 'Beats per step');
        b.control('gate', .56, range(.1, .95), 'arp', 'gate', 'Gate length');
        midi = 'arp';
      }
      b.wire(midi, synth, 'midi');
      for (const n of voice.graph.nodes.filter(n => n.type === 'group.input')) {
        b.control(n.data.port, n.parameters.default, n.metadata[key].sliders.default, synth, n.data.port, n.name);
      }
      // Unequal pulse widths and phase modulation can bias the sum. Remove
      // that offset before feeding the wet paths, once for the whole chord.
      last = b.add('dry', 'dc.block', { cutoff: 21 }, {}, 'Voice sum · DC removal');
      b.wire(synth, last, 'in', 'audio');
    }
    if (chorus) {
      b.add('ensemble', 'lfo', { frequency: [.39, .53], depth: [.0024, -.0019], offset: [.014, .018] }, {}, 'Stereo sweep');
      b.add('bucket', 'delay', { feedback: .06 }, {}, 'Chorus line');
      b.wire(last, 'bucket'); b.wire('ensemble', 'bucket', 'seconds');
      last = blend(b, 'chorus', last, 'bucket', chorus, 'Chorus', .6);
    }
    if (echo) {
      const [time, feedback, mix] = echo;
      filter(b, 'darken', last, 4200);
      b.add('repeats', 'delay', { feedback });
      b.wire('darken', 'repeats');
      b.control('time', time, range(.045, .75, 'logarithmic'), 'repeats', 'seconds', 'L/R echo · seconds');
      last = blend(b, 'echo', last, 'repeats', mix, 'Echo', .6);
    }
    if (hall) {
      const [decay, mix] = hall;
      b.add('hall', 'reverb', { decay, damping: .43 }, {}, 'Digital hall');
      b.wire(last, 'hall');
      b.control('space', mix, range(0, .65), 'hall', 'mix', 'Hall mix');
      last = 'hall';
    }
    b.add('output-level', 'gain'); b.wire(last, 'output-level');
    b.control('level', volume, level, 'output-level', 'gain', 'Output level');
    const p = b.finish('output-level', 'audio');
    p.revision = '1';
    promNight.push(p);
  }
  return { ...voice, save };
}

function blend(b, port, a, other, mix, name, max = 1) {
  const id = b.add(`${port}-mix`, 'crossfade');
  b.wire(a, id, 'a'); b.wire(other, id, 'b');
  b.control(port, mix, range(0, max), id, 'mix', name);
  return id;
}
function gain(b, id, source, amount) {
  b.add(id, 'gain', typeof amount === 'number' || Array.isArray(amount) ? { gain: amount } : {});
  for (const layer of [source].flat()) b.wire(layer, id);
  if (typeof amount === 'string') b.wire(amount, id, 'gain');
  return id;
}
function filter(b, id, source, cutoff, q = .7, mode = 'lowpass') {
  b.add(id, 'filter.svf', { cutoff, q }, { mode });
  for (const layer of [source].flat()) b.wire(layer, id);
  return id;
}
function adsr(b, id, attack, decay, sustain, release, decayCurve = -.5) {
  b.add(id, 'adsr.curved', { attack, decay, sustain, release, attackCurve: -.24, decayCurve, releaseCurve: -.54 });
  b.wire('note', id, 'gate', 'gate');
  return id;
}
function keys(b, source, attack, decay, sustain, release) {
  adsr(b, 'env', attack, decay, sustain, release);
  b.control('attack', attack, seconds(2), 'env', 'attack', 'Attack · seconds');
  b.control('release', release, seconds(4), 'env', 'release', 'Release · seconds');
  return gain(b, 'amp', source, 'env');
}
function hit(b, id, decay, decayCurve = -.65, attack = .0006) {
  b.add(id, 'envelope.percussive', { attack, decay, decayCurve });
  b.wire('note', id, 'trigger', 'gate');
  return id;
}
function burst(b, duration, amplitude, brightness) {
  b.add('strike', 'exciter.burst', { duration, amplitude, brightness });
  b.wire('note', 'strike', 'gate', 'gate');
  return 'strike';
}
function sweep(b, source, cutoff, sweepHz, q, attack, decay, sustain) {
  adsr(b, 'contour', attack, decay, sustain, .42, -.56);
  gain(b, 'excursion', 'contour');
  b.control('sweep', sweepHz, hz(0, 10000), 'excursion', 'gain', 'Filter sweep · Hz');
  gain(b, 'accent', 'excursion'); b.wire('note', 'accent', 'gain', 'velocity');
  filter(b, 'tone', source, cutoff, q);
  b.control('cutoff', cutoff, hz(60, 8500), 'tone', 'cutoff', 'Cutoff · Hz');
  b.wire('accent', 'tone', 'cutoff');
  return 'tone';
}

// Bass and stabs
{
  const b = sound('night-drive', 'Night Drive Bass', 'bass analog italo synthwave',
    'Octave pulse, saw and a round sub through a fast resonant pluck. Alternate low and high eighths around C2. Dig in to open the filter.', { voices: 2 });
  oscillator(b, 'saw', .17);
  b.add('octave', 'multiply', { b: 2.003 }); b.wire('note', 'octave', 'a', 'pitch');
  b.add('pulse', 'pulse', { amplitude: .075, width: .32 }); b.wire('octave', 'pulse', 'frequency');
  oscillator(b, 'sub', .125, .5, 'sine');
  sweep(b, ['saw', 'pulse'], 235, 3200, 1.65, .001, .24, .025);
  b.control('pluck', .24, range(.055, .8, 'logarithmic'), 'contour', 'decay', 'Pluck · seconds');
  b.control('sub', .125, range(0, .2), 'sub', 'amplitude', 'Sub octave');
  b.add('drive', 'saturator', { drive: 10, trim: -8 }); b.wire('tone', 'drive'); b.wire('sub', 'drive');
  b.add('centre', 'dc.block', { cutoff: 11 }); b.wire('drive', 'centre');
  b.save(keys(b, 'centre', .002, .22, .58, .072), .98);
}
{
  const b = sound('slap-bracelet', 'Slap Bracelet Bass', 'bass fm funk',
    'A rubbery FM bass with a separate high metallic pop. Play ghost notes softly, then smack the octave above for the slap.', { voices: 3 });
  oscillator(b, 'growl', .44, 1, 'sine');
  oscillator(b, 'fret', 1, 5.01, 'sine');
  gain(b, 'growl-depth', 'growl', adsr(b, 'bite', .001, .36, .12, .09));
  gain(b, 'clank', 'fret', hit(b, 'pluck', .092));
  gain(b, 'pop', 'clank'); b.control('pop', .24, range(0, .55), 'pop', 'gain', 'Slap');
  gain(b, 'touch', ['growl-depth', 'pop']); b.wire('note', 'touch', 'gain', 'velocity');
  b.add('string', 'oscillator.phase', { amplitude: .23 });
  b.wire('note', 'string', 'frequency', 'pitch'); b.wire('touch', 'string', 'phase');
  b.control('feedback', .054, range(0, .15), 'string', 'feedback', 'Edge · cycles');
  b.control('bite', .36, range(.06, .95), 'bite', 'decay', 'Bite · seconds');
  oscillator(b, 'fundamental', .065, 1, 'sine');
  b.save(keys(b, ['fundamental', 'string'], .001, .48, .43, .105), 1.05);
}
{
  const b = sound('shoulder-pads', 'Shoulder Pad Brass', 'brass poly analog stereo',
    'Three detuned saws and a filter that opens with a little bwaah. Punch syncopated triads in the middle register. Turn up Swell for a slower entrance.',
    { chorus: .22, hall: [1.65, .13] });
  oscillator(b, 'centre', .085);
  oscillator(b, 'wide', .065, [.994, 1.006]);
  oscillator(b, 'upper', .036, [2.007, 1.993]);
  sweep(b, ['centre', 'wide', 'upper'], 510, 5600, 1.04, .072, .36, .31);
  b.control('swell', .072, seconds(.55), 'contour', 'attack', 'Swell · seconds');
  b.save(keys(b, 'tone', .014, .43, .74, .22), .8);
}
{
  const b = sound('freeze-frame', 'Freeze Frame Hit', 'orchestra stab brass one-shot stereo',
    'One key fires the whole orchestra. A falling octave stack, a fifth, a timpani thump and a splash of noise go straight into the hall. Try a single low C on the last offbeat.',
    { voices: 3, hall: [2.4, .31] });
  hit(b, 'fall', .34, .18);
  gain(b, 'sag', 'fall'); b.control('drop', .064, range(0, .16), 'sag', 'gain', 'Pitch drop');
  b.add('ratio', 'add', { b: 1 }); b.wire('sag', 'ratio', 'a');
  b.add('pitch', 'multiply'); b.wire('note', 'pitch', 'a', 'pitch'); b.wire('ratio', 'pitch', 'b');
  for (const [id, ratio, amplitude] of [['cellos', .5, .11], ['horns', [.994, 1.006], .125], ['fifth', 1.498, .06], ['violins', [2.015, 1.985], .09]]) {
    gain(b, id + '-pitch', 'pitch', ratio);
    b.add(id, 'oscillator', { amplitude }, { wave: 'saw' }); b.wire(id + '-pitch', id, 'frequency');
  }
  filter(b, 'section', ['cellos', 'horns', 'fifth', 'violins'], 4800);
  b.control('tone', 4800, hz(600, 11000), 'section', 'cutoff', 'Brilliance · Hz');
  gain(b, 'stab', 'section', hit(b, 'length', .39, -.22, .006));
  b.control('length', .39, range(.12, .85), 'length', 'decay', 'Hit · seconds');
  oscillator(b, 'kettle', .18, .5, 'sine');
  gain(b, 'drum', 'kettle', hit(b, 'skin', .18));
  b.save(['stab', 'drum', burst(b, .095, .18, .67)], .93);
}

// Digital keys. Phase depth is in cycles, with a different decay for each
// modulator so that the bright strike can disappear before the fundamental.
function pair(b, id, ratio, amplitude, depth, decay, sustain, carrier = 1) {
  oscillator(b, id + '-mod', 1, ratio, 'sine');
  adsr(b, id + '-env', .001, decay, sustain, .36, -.62);
  gain(b, id + '-index', id + '-env', depth);
  gain(b, id + '-touch', id + '-index'); b.wire('note', id + '-touch', 'gain', 'velocity');
  b.wire(id + '-touch', id + '-mod', 'amplitude');
  b.add(id, 'oscillator.phase', { amplitude });
  if (carrier === 1) b.wire('note', id, 'frequency', 'pitch');
  else {
    b.add(id + '-pitch', 'multiply', { b: carrier }); b.wire('note', id + '-pitch', 'a', 'pitch');
    b.wire(id + '-pitch', id, 'frequency');
  }
  b.wire(id + '-mod', id, 'phase');
  return id;
}
{
  const b = sound('after-hours', 'After Hours EP', 'keys electric-piano dx fm ballad stereo',
    'Power ballad electric piano. A soft two-operator body and a much brighter second pair under a wide chorus. Roll a major ninth gently, then hit the top note hard for the glass.',
    { voices: 12, chorus: .38, hall: [2.35, .18] });
  pair(b, 'body', 1, .146, .24, 1.65, .075);
  pair(b, 'tine', 13.995, .067, .28, .5, 0, [1.996, 2.004]);
  b.control('glass', .28, range(0, .48), 'tine-index', 'gain', 'Glass · cycles');
  gain(b, 'shimmer', 'tine', adsr(b, 'ring', .001, 1.28, 0, .32));
  filter(b, 'silk', ['body', 'shimmer'], 9600);
  b.control('tone', 9600, hz(1800, 13000), 'silk', 'cutoff', 'Tone · Hz');
  const piano = keys(b, 'silk', .002, 4.8, .055, .46);
  b.control('decay', 4.8, range(.75, 9), 'env', 'decay', 'Body · seconds');
  b.save(piano, 1.15);
}
{
  const b = sound('mall-fountain', 'Mall Fountain', 'keys bell pad fantasia digital stereo',
    'A crystalline bell gives way to a soft string cloud. Tap high notes for the chime or hold a chord until the pulse waves take over. Try open fifths above C4.',
    { voices: 10, hall: [3.8, .32] });
  pair(b, 'chime', 3.507, .18, .33, .85, .01);
  gain(b, 'bell', 'chime', adsr(b, 'ring', .002, 2.4, 0, 1.28));
  b.control('ring', 2.4, range(.4, 6), 'ring', 'decay', 'Bell · seconds');
  b.add('detune', 'multiply', { b: [.997, 1.003] }); b.wire('note', 'detune', 'a', 'pitch');
  b.add('cloud', 'pulse', { amplitude: .095 }); b.wire('detune', 'cloud', 'frequency');
  b.add('width', 'lfo', { frequency: [.17, .27], depth: .18, offset: .46 }); b.wire('width', 'cloud', 'width');
  filter(b, 'soft', 'cloud', 1800);
  gain(b, 'bloom', 'soft', adsr(b, 'rise', .69, 1.6, .76, 1.75));
  b.control('bloom', .69, seconds(2.5), 'rise', 'attack', 'Bloom · seconds');
  b.control('pad', .095, range(0, .16), 'cloud', 'amplitude', 'String layer');
  b.save(['bell', 'bloom'], 1.04);
}
{
  const b = sound('poolside', 'Poolside Marimba', 'keys mallet fm pluck stereo',
    'Hollow FM mallets with a wooden knock and bouncing stereo repeats. Leave space between notes. The echoes land on a dotted eighth and a quarter at 120 BPM.',
    { echo: [[.375, .5], .29, .28] });
  pair(b, 'bar', 3.96, .215, .42, .16, 0);
  b.control('hardness', .42, range(.04, .75), 'bar-index', 'gain', 'Mallet hardness');
  oscillator(b, 'overtone', .07, 4.025, 'sine');
  gain(b, 'wood', ['overtone', burst(b, .017, .085, .45)], hit(b, 'knock', .11));
  gain(b, 'body', 'bar', adsr(b, 'env', .002, .79, 0, .34, -.71));
  b.control('decay', .79, range(.18, 2), 'env', 'decay', 'Ring · seconds');
  b.save(['body', 'wood'], .85);
}
{
  const b = sound('laserdisc', 'Laserdisc Arp', 'arp arpeggiator pulse synthwave stereo',
    'Press Play and hold a chord. A narrow pulse runs up and down two octaves in sixteenths. The left and right echoes fill in the gaps. Rate follows the transport, echo times are in seconds.',
    { voices: 4, arp: true, echo: [[.1875, .375], .32, .29] });
  b.add('pulse', 'pulse', { amplitude: .128 }); b.wire('note', 'pulse', 'frequency', 'pitch');
  b.control('width', .24, range(.12, .5), 'pulse', 'width', 'Pulse width');
  oscillator(b, 'octave', .058, 2, 'saw');
  sweep(b, ['pulse', 'octave'], 820, 5400, 1.4, .001, .14, .02);
  b.save(keys(b, 'tone', .002, .19, .09, .09), 1.18);
}

// Pads
{
  const b = sound('slow-dance', 'Slow Dance Strings', 'strings pad pwm stereo',
    'Two pulse sections an octave apart with independent bows and a generous helping of chorus. Hold the top note across chord changes. Raise Violins for the final chorus.',
    { voices: 12, chorus: .39, hall: [3.1, .2] });
  for (const [id, tuning, rates, width, amplitude] of [
    ['violas', [.997, 1.003], [.24, .33], .49, .105],
    ['violins', [2.009, 1.991], [.42, .29], .36, .051],
  ]) {
    b.add(id + '-pitch', 'multiply', { b: tuning }); b.wire('note', id + '-pitch', 'a', 'pitch');
    b.add(id + '-bow', 'lfo', { frequency: rates, offset: width, depth: .23 });
    b.add(id, 'pulse', { amplitude });
    b.wire(id + '-pitch', id, 'frequency'); b.wire(id + '-bow', id, 'width');
  }
  b.control('violins', .051, range(0, .1), 'violins', 'amplitude', 'Violins');
  filter(b, 'body', ['violas', 'violins'], 3800, .64);
  b.control('tone', 3800, hz(650, 9500), 'body', 'cutoff', 'Silk · Hz');
  b.save(keys(b, 'body', .41, 1.1, .83, 1.6), .8);
}
{
  const b = sound('vhs-sunset', 'VHS Sunset', 'pad analog tape synthwave stereo',
    'A tracking fault you can play. Three saws drift together in pitch while the lowpass slowly opens. Hold low, widely spaced chords and push Tracking until the tape starts to buckle.',
    { voices: 10, hall: [3.5, .24] });
  b.add('wow', 'random.smooth', { frequency: 1.36, offset: 1 });
  b.control('tracking', .004, range(0, .022, 'power'), 'wow', 'depth', 'Tracking');
  b.add('flutter', 'lfo', { frequency: 6.7, depth: .00085 });
  b.add('tape', 'multiply'); b.wire('note', 'tape', 'a', 'pitch');
  b.wire('wow', 'tape', 'b'); b.wire('flutter', 'tape', 'b');
  for (const [id, ratio, amplitude] of [['left', [.993, 1.004], .088], ['right', [1.007, .996], .088], ['octave', .5, .066]]) {
    gain(b, id + '-speed', 'tape', ratio);
    b.add(id, 'oscillator', { amplitude }, { wave: 'saw' }); b.wire(id + '-speed', id, 'frequency');
  }
  sweep(b, ['left', 'right', 'octave'], 475, 2900, .79, 1.95, 2.8, .26);
  b.control('rise', 1.95, seconds(5), 'contour', 'attack', 'Filter rise · seconds');
  b.save(keys(b, 'tone', .53, 1.8, .83, 2.2), 1.12);
}
{
  const b = sound('hairspray', 'Hairspray Choir', 'choir vocal formant pad stereo',
    'A choir of detuned saws sings oo into ah through three vowel bands. Hold a minor chord around C3, open the Vowel control and let the digital cathedral do the rest.',
    { chorus: .28, hall: [4.1, .32] });
  oscillator(b, 'alto', .086, [.996, 1.004]);
  oscillator(b, 'unison', .072, [1.006, .994]);
  b.add('breath', 'noise', { amplitude: .012 });
  adsr(b, 'open', 1.08, .86, .8, 1.75);
  b.control('rise', 1.08, seconds(3), 'open', 'attack', 'Vowel rise · seconds');
  gain(b, 'mouth', 'open'); b.control('vowel', .78, unit, 'mouth', 'gain', 'Vowel · oo to ah');
  const bands = [];
  for (const [id, base, span, weight] of [['chest', 345, 430, 1], ['throat', 780, 455, .69], ['head', 2460, 320, .48]]) {
    gain(b, id + '-span', 'mouth', span);
    b.add(id + '-centre', 'add', { b: base }); b.wire(id + '-span', id + '-centre', 'a');
    filter(b, id, ['alto', 'unison', 'breath'], base, 4.7, 'bandpass');
    b.wire(id + '-centre', id, 'cutoff');
    bands.push(gain(b, id + '-level', id, weight));
  }
  b.save(keys(b, bands, .29, 1.2, .88, 1.58), .88);
}

// Lead pitch is a ratio so both the scoop and the delayed vibrato follow
// the keyboard and any pitch wheel movement.
function soloPitch(b, scoop, time, vibrato, rate) {
  gain(b, 'dip', hit(b, 'scoop', time, -.39, 0), -1);
  gain(b, 'bend', 'dip'); b.control('scoop', scoop, range(0, .24), 'bend', 'gain', 'Scoop depth');
  adsr(b, 'wait', .53, .1, 1, .32);
  b.add('vibrato', 'lfo', { frequency: rate });
  b.control('vibrato', vibrato, range(0, .022), 'vibrato', 'depth', 'Vibrato depth');
  gain(b, 'shake', 'vibrato', 'wait');
  b.add('ratio', 'add', { b: 1 }); b.wire('bend', 'ratio', 'a'); b.wire('shake', 'ratio', 'a');
  b.add('pitch', 'multiply'); b.wire('note', 'pitch', 'a', 'pitch'); b.wire('ratio', 'pitch', 'b');
}
{
  const b = sound('parking-lot', 'Parking Lot Keytar', 'lead keytar rock stereo',
    'A scooped saw and a screaming pulse in fifths through overdrive and stereo echo. Play high, hold the last note for vibrato, then pull the wheel down a whole octave.',
    { voices: 2, bend: 12, echo: [[.25, .375], .31, .25], hall: [1.9, .14] });
  soloPitch(b, .083, .087, .009, 5.85);
  b.add('saw', 'oscillator', { amplitude: .215 }, { wave: 'saw' }); b.wire('pitch', 'saw', 'frequency');
  gain(b, 'harmony', 'pitch', 1.4983);
  b.add('fifth', 'pulse', { width: .32 }); b.wire('harmony', 'fifth', 'frequency');
  b.control('fifth', .077, range(0, .14), 'fifth', 'amplitude', 'Power fifth');
  b.add('amp-stack', 'saturator', { drive: 17, trim: -9 });
  b.wire('saw', 'amp-stack'); b.wire('fifth', 'amp-stack');
  filter(b, 'cabinet', 'amp-stack', 4100, .85);
  b.control('tone', 4100, hz(900, 8500), 'cabinet', 'cutoff', 'Cabinet · Hz');
  b.save(keys(b, 'cabinet', .007, .42, .78, .17), .82);
}
{
  const b = sound('midnight', 'Midnight Sax', 'lead saxophone reed stereo',
    'Unashamedly synthetic rooftop sax. A breathy reed bends into each note and grows a wide vibrato. Play single notes from G3 to D5. Lean on the high ones.',
    { voices: 2, hall: [2.75, .27] });
  soloPitch(b, .047, .11, .012, 5.25);
  b.add('reed', 'oscillator.morph', { amplitude: .18, shape: .68, width: .37 });
  b.wire('pitch', 'reed', 'frequency');
  b.add('air', 'noise'); b.control('breath', .028, range(0, .1), 'air', 'amplitude', 'Breath');
  filter(b, 'bore', ['reed', 'air'], 910, 2.25, 'bandpass');
  filter(b, 'bell', ['reed', 'air'], 2270, 1.7, 'bandpass');
  gain(b, 'edge', 'bell'); b.control('growl', .61, range(0, 1.2), 'edge', 'gain', 'Growl');
  gain(b, 'round', 'reed', .58);
  sweep(b, ['bore', 'edge', 'round', burst(b, .075, .14, .62)], 1650, 2800, .65, .05, .28, .52);
  b.save(keys(b, 'tone', .028, .33, .77, .23), 1.6);
}

// Hexagonal drum pads. Every contour latches on the trigger, even for
// sequencer ticks much shorter than the pitch sweep or the reverb gate.
{
  const b = sound('aerobics', 'Aerobics Kick', 'percussion kick one-shot',
    'A tight, pitched-down thump with a hard plastic beater. Any note fires the kick. Shorten Body for a double kick before the backbeat.',
    { voices: 2, bend: 0 });
  gain(b, 'dive', hit(b, 'drop', .048, -.79), 186);
  b.add('shell', 'oscillator', { amplitude: .42 });
  b.control('tune', 57, hz(35, 95), 'shell', 'frequency', 'Tune · Hz');
  b.wire('dive', 'shell', 'frequency');
  gain(b, 'body', 'shell', hit(b, 'thump', .38, -.55));
  b.control('body', .38, range(.13, .8), 'thump', 'decay', 'Body · seconds');
  filter(b, 'beater', burst(b, .016, .39, .87), 2800, 1.45, 'bandpass');
  b.control('click', .39, range(0, .75), 'strike', 'amplitude', 'Beater');
  b.add('punch', 'saturator', { drive: 11, trim: -8 });
  b.wire('body', 'punch'); b.wire('beater', 'punch');
  b.save('punch', 1.08);
}
{
  const b = sound('hangar', 'Hangar Snare', 'percussion snare gated reverb stereo one-shot',
    'Two skin modes and a blast of wires in a stereo aircraft hangar. The room slams shut behind each hit. Put it on two and four and push Gate right up to the next beat.',
    { voices: 2, bend: 0 });
  b.add('skin', 'oscillator', { amplitude: .28 });
  const tuning = b.control('tune', 191, hz(130, 320), 'skin', 'frequency', 'Tune · Hz');
  gain(b, 'overtone', tuning, 1.58);
  b.add('rim', 'oscillator', { amplitude: .13 }); b.wire('overtone', 'rim', 'frequency');
  gain(b, 'body', ['skin', 'rim'], hit(b, 'knock', .156));
  b.add('noise', 'noise', { amplitude: .61 });
  filter(b, 'wires', 'noise', 1950, .78, 'highpass');
  filter(b, 'air', 'wires', 11200);
  gain(b, 'crack', 'air', hit(b, 'snap', .19, -.46));
  b.control('snap', .61, range(.1, .9), 'noise', 'amplitude', 'Wires');
  b.add('dry', 'saturator', { drive: 10, trim: -9 });
  b.wire('crack', 'dry'); b.wire('body', 'dry');
  b.add('hangar', 'reverb', { decay: 3.6, damping: .24, mix: 1 }); b.wire('dry', 'hangar');
  gain(b, 'gated', 'hangar', hit(b, 'shutter', .32, .99));
  b.control('gate', .32, range(.08, .73), 'shutter', 'decay', 'Gate · seconds');
  gain(b, 'wet', 'gated'); b.control('room', 1.42, range(0, 2.2), 'wet', 'gain', 'Room level');
  b.save(['dry', 'wet'], .92);
}
{
  const b = sound('hex-appeal', 'Hex Appeal Toms', 'percussion tom electronic one-shot stereo',
    'Descending synth toms with a white noise slap. The keyboard tunes the drums. Run down C4, G3, C3 and G2 in sixteenths for the obligatory fill.',
    { voices: 3, bend: 0, hall: [1.35, .22] });
  gain(b, 'sweep', hit(b, 'dive', .21, -.66));
  b.control('sweep', 1.3, range(0, 3.5), 'sweep', 'gain', 'Pitch dive');
  b.add('ratio', 'add', { b: 1 }); b.wire('sweep', 'ratio', 'a');
  b.add('pitch', 'multiply'); b.wire('note', 'pitch', 'a', 'pitch'); b.wire('ratio', 'pitch', 'b');
  b.add('skin', 'oscillator.phase', { amplitude: .38, feedback: .045 });
  b.wire('pitch', 'skin', 'frequency');
  gain(b, 'boom', 'skin', hit(b, 'tail', .54, -.54));
  b.control('decay', .54, range(.15, 1.2), 'tail', 'decay', 'Decay · seconds');
  filter(b, 'slap', burst(b, .066, .28, .74), 3250, 1.1, 'bandpass');
  b.control('noise', .28, range(0, .6), 'strike', 'amplitude', 'Slap');
  b.save(['boom', 'slap'], .92);
}
