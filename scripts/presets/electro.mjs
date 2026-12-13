import { preset, voiceOutput, oscillator, range, hz, unit } from './builder.mjs';

// Two self-contained, sample-free packs. Drum tails survive short MIDI gates.
export const electroPacks = { 'miami-pressure': [], 'bboy-voltage': [] };
function start(pack, id, title, description, tags, voices = 2) {
  const b = preset(id, title, description, ['instrument', pack, 'electro', ...tags], { voices, pitchBendRange: tags.includes('percussion') ? 0 : 2 });
  b.add('note', 'note');
  return b;
}
function end(pack, b, source, level, envelope = false) {
  const p = voiceOutput(b, source, level, envelope);
  p.revision = '1'; electroPacks[pack].push(p); return p;
}
function hit(b, id, decay, curve = -.65, trigger = 'note', output = 'gate') {
  b.add(id, 'envelope.percussive', { attack: .0005, decay, decayCurve: curve }, {}, id);
  b.wire(trigger, id, 'trigger', output);
  return id;
}
function amp(b, id, source, envelope) {
  b.add(id, 'gain'); b.wire(source, id); b.wire(envelope, id, 'gain'); return id;
}
function colour(b, source, drive, trim) {
  b.add('drive', 'saturator', { trim }); b.wire(source, 'drive');
  b.control('drive', drive, range(0, 18), 'drive', 'drive', 'Drive · dB');
  b.add('dc', 'dc.block'); b.wire('drive', 'dc'); return 'dc';
}

for (const boom of [true, false]) {
  const b = start('miami-pressure', boom ? 'miami-subquake-808' : 'miami-trunk-punch', boom ? 'Miami · Subquake 808' : 'Miami · Trunk punch',
    boom ? 'Long, chest-heavy 808-style sine boom with a fast pitch dive, separate click and driven body. Any MIDI note triggers the complete tail. Tune in Hz; decay in seconds. Use sparse hits to leave room for the sub.'
      : 'Short, hard electro kick with a steeper pitch drop and sharp transient. One-shot tail ignores note-off. Tune in Hz; decay and drop in seconds. Built for busy syncopated patterns.', ['percussion', 'kick', '808']);
  hit(b, 'env', boom ? 1.65 : .36, boom ? -.35 : -.6);
  b.control('decay', boom ? 1.65 : .36, range(.12, 3, 'logarithmic'), 'env', 'decay', 'Boom · seconds');
  hit(b, 'pitch-env', boom ? .045 : .032, -.8);
  b.control('drop', boom ? .045 : .032, range(.008, .12, 'logarithmic'), 'pitch-env', 'decay', 'Pitch drop · seconds');
  b.add('sweep', 'gain'); b.wire('pitch-env', 'sweep'); b.control('sweep', boom ? 145 : 215, hz(20, 400), 'sweep', 'gain', 'Punch · Hz');
  b.add('body', 'oscillator', { amplitude: .46 }, { wave: 'sine' });
  b.control('tune', boom ? 43.65 : 52, hz(28, 85), 'body', 'frequency', 'Tune · Hz'); b.wire('sweep', 'body', 'frequency');
  amp(b, 'body-amp', 'body', 'env');
  b.add('click', 'exciter.burst', { duration: .0025, brightness: .85 }); b.wire('note', 'click', 'gate', 'gate');
  b.control('click', boom ? .055 : .12, range(0, .2), 'click', 'amplitude', 'Click');
  b.add('sum', 'add'); b.wire('body-amp', 'sum', 'a'); b.wire('click', 'sum', 'b');
  end('miami-pressure', b, colour(b, 'sum', boom ? 8 : 12, -7), .8);
}
{
  const b = start('miami-pressure', 'miami-concrete-snare', 'Miami · Concrete snare', 'Dry, hard snare: two pitched skin modes under a bright noise crack, with independent body and wire tails. Any MIDI note fires a complete hit. Tune/cutoff in Hz, snap in seconds.', ['percussion', 'snare', '808'], 2);
  hit(b, 'env', .19, -.3); hit(b, 'body-env', .095, -.4);
  b.control('snap', .19, range(.06, .55, 'logarithmic'), 'env', 'decay', 'Wire tail · seconds');
  b.add('body', 'oscillator', { amplitude: .17 }); const tune = b.control('tune', 185, hz(120, 300), 'body', 'frequency', 'Body · Hz');
  b.add('overtone-tune', 'gain', { gain: 1.51 }); b.wire(tune, 'overtone-tune');
  b.add('overtone', 'oscillator', { amplitude: .09 }); b.wire('overtone-tune', 'overtone', 'frequency');
  amp(b, 'body-amp', 'body', 'body-env'); b.wire('overtone', 'body-amp');
  b.add('noise', 'noise', { amplitude: .65 }); b.add('wires', 'filter.svf', { q: .7 }, { mode: 'highpass' }); b.wire('noise', 'wires');
  b.control('cutoff', 1650, hz(700, 6000), 'wires', 'cutoff', 'Crack · Hz');
  b.add('air', 'filter.svf', { cutoff: 11000, q: .7 }, { mode: 'lowpass' }); b.wire('wires', 'air');
  amp(b, 'wire-amp', 'air', 'env'); b.add('sum', 'add'); b.wire('wire-amp', 'sum', 'a'); b.wire('body-amp', 'sum', 'b');
  end('miami-pressure', b, colour(b, 'sum', 9, -9), 1.05);
}
{
  const b = start('miami-pressure', 'miami-block-clap', 'Miami · Block clap', 'Three tightly spaced noise cracks followed by a sandy tail. One-shot envelopes make short MIDI triggers work. Spread is seconds between claps; tail is seconds. Dry and centered for layering with Concrete snare.', ['percussion', 'clap'], 3);
  b.add('noise', 'noise', { amplitude: .65 }); b.add('band', 'filter.svf', { q: .8 }, { mode: 'bandpass' }); b.wire('noise', 'band');
  b.control('tone', 1600, hz(700, 4000), 'band', 'cutoff', 'Clap band · Hz');
  b.add('echo-one', 'delay', { feedback: 0 }); b.add('echo-two', 'delay', { feedback: 0 });
  b.wire('note', 'echo-one', 'in', 'gate'); b.wire('echo-one', 'echo-two');
  const spread = b.control('spread', .011, range(.006, .024, 'logarithmic'), 'echo-one', 'seconds', 'Flam spacing · seconds'); b.wire(spread, 'echo-two', 'seconds');
  hit(b, 'crack-a', .012, -.75); hit(b, 'crack-b', .012, -.75, 'echo-one', 'out'); hit(b, 'crack-c', .012, -.75, 'echo-two', 'out');
  hit(b, 'tail', .18, -.35, 'echo-two', 'out'); b.control('tail', .18, range(.06, .4, 'logarithmic'), 'tail', 'decay', 'Tail · seconds');
  b.add('tail-level', 'gain', { gain: .42 }); b.wire('tail', 'tail-level');
  amp(b, 'clap-amp', 'band', 'crack-a'); for (const e of ['crack-b', 'crack-c', 'tail-level']) b.wire(e, 'clap-amp', 'gain');
  end('miami-pressure', b, colour(b, 'clap-amp', 7, -7), 1.1);
}
{
  const b = start('miami-pressure', 'miami-chrome-cowbell', 'Miami · Chrome cowbell', 'Two inharmonic pulse oscillators clang through a nasal bandpass. A fast strike sits over a longer metal ring. Tune is a frequency multiplier around 540/800 Hz; ring is seconds. Any MIDI note triggers it.', ['percussion', 'cowbell', '808'], 3);
  const tune = b.control('tune', 1, range(.65, 1.6, 'logarithmic'), null, 'tune', 'Tune · ratio');
  for (const [i, frequency] of [540, 800].entries()) {
    b.add(`tune-${i}`, 'gain', { gain: frequency }); b.wire(tune, `tune-${i}`);
    b.add(`metal-${i}`, 'pulse', { amplitude: .19, width: .5 }); b.wire(`tune-${i}`, `metal-${i}`, 'frequency');
  }
  b.add('band', 'filter.svf', { q: .75 }, { mode: 'bandpass' }); b.wire('metal-0', 'band'); b.wire('metal-1', 'band');
  b.control('tone', 1050, hz(600, 2600), 'band', 'cutoff', 'Metal band · Hz');
  hit(b, 'env', .29, -.5); b.control('ring', .29, range(.06, .8, 'logarithmic'), 'env', 'decay', 'Ring · seconds');
  hit(b, 'strike', .018, -.6); b.add('ring-level', 'gain', { gain: .65 }); b.wire('env', 'ring-level');
  amp(b, 'metal-amp', 'band', 'ring-level'); b.wire('strike', 'metal-amp', 'gain');
  end('miami-pressure', b, colour(b, 'metal-amp', 6, -6), .75);
}
for (const open of [false, true]) {
  const b = start('miami-pressure', open ? 'miami-open-circuit' : 'miami-razor-hat', open ? 'Miami · Open circuit hat' : 'Miami · Razor hat',
    'Six inharmonic pulse oscillators and a little white noise make a bright metallic hat. Short MIDI notes leave the complete one-shot tail. Decay is seconds; cutoff is Hz. Open and closed presets are independent voices, without cross-preset choking.', ['percussion', 'hat', '808'], 3);
  b.add('metal-sum', 'add');
  for (const [i, frequency] of [205.3, 304.4, 369.6, 522.7, 540, 800].entries()) {
    b.add(`metal-${i}`, 'pulse', { frequency, amplitude: .085, width: .5 }); b.wire(`metal-${i}`, 'metal-sum', 'a');
  }
  b.add('air', 'noise', { amplitude: .16 }); b.wire('air', 'metal-sum', 'b');
  b.add('highpass', 'filter.svf', { q: .8 }, { mode: 'highpass' }); b.wire('metal-sum', 'highpass');
  b.control('cutoff', open ? 5900 : 6900, hz(3500, 11000), 'highpass', 'cutoff', 'Brightness · Hz');
  b.add('lowpass', 'filter.svf', { cutoff: 12500, q: .7 }, { mode: 'lowpass' }); b.wire('highpass', 'lowpass');
  hit(b, 'env', open ? .38 : .065, open ? -.5 : -.7);
  b.control('decay', open ? .38 : .065, range(.025, open ? 1 : .2, 'logarithmic'), 'env', 'decay', 'Tail · seconds');
  end('miami-pressure', b, 'lowpass', .85, true);
}

for (const fm of [false, true]) {
  const b = start('bboy-voltage', fm ? 'bboy-circuit-fm' : 'bboy-parking-lot-bass', fm ? 'B-Boy · Circuit FM bass' : 'B-Boy · Parking lot bass',
    fm ? 'Percussive phase-modulated bass with a hard, hollow attack and clean sine weight. One voice, velocity-sensitive bite and short gate release. Play MIDI 28–52 with sixteenth-note gaps; decay/release are seconds, bite is phase cycles.'
      : 'Mono saw/pulse bass with a solid sine foundation, a sharp resonant filter pluck and gritty drive. Play MIDI 28–52 with rests and octave jumps. Notes retrigger; no portamento. Cutoff/sweep in Hz, decay/release in seconds.', ['synth', 'bass', fm ? 'fm' : 'analog'], 1);
  hit(b, 'pluck', .19, -.7);
  if (fm) {
    oscillator(b, 'modulator', 1, 2, 'sine');
    b.add('index', 'gain'); b.wire('pluck', 'index'); b.control('bite', .34, range(0, .8), 'index', 'gain', 'Bite · phase cycles');
    b.add('touch', 'gain'); b.wire('index', 'touch');
    b.wire('note', 'touch', 'gain', 'velocity');
    b.add('phase', 'multiply'); b.wire('modulator', 'phase', 'a'); b.wire('touch', 'phase', 'b');
    b.add('carrier', 'oscillator.phase', { amplitude: .42, feedback: .035 }); b.wire('note', 'carrier', 'frequency', 'pitch'); b.wire('phase', 'carrier', 'phase');
  } else {
    oscillator(b, 'saw', .22); b.add('pulse', 'pulse', { amplitude: .11, width: .36 }); b.wire('note', 'pulse', 'frequency', 'pitch');
    oscillator(b, 'sub', .15, 1, 'sine'); b.add('carrier', 'add'); b.wire('saw', 'carrier', 'a'); b.wire('pulse', 'carrier', 'a'); b.wire('sub', 'carrier', 'b');
  }
  b.add('sweep', 'gain'); b.wire('pluck', 'sweep'); b.control('sweep', fm ? 1800 : 3100, hz(0, 6500), 'sweep', 'gain', 'Filter punch · Hz');
  b.add('filter-touch', 'gain'); b.wire('sweep', 'filter-touch'); b.wire('note', 'filter-touch', 'gain', 'velocity');
  b.add('filter', 'filter.svf', { q: fm ? .85 : 1.2 }, { mode: 'lowpass' }); b.wire('carrier', 'filter'); b.wire('filter-touch', 'filter', 'cutoff');
  b.control('cutoff', fm ? 700 : 230, hz(80, 4000), 'filter', 'cutoff', 'Cutoff · Hz');
  b.add('env', 'adsr.curved', { attack: .001, decay: .19, sustain: fm ? .2 : .3, release: .055, decayCurve: -.65, releaseCurve: -.7 }); b.wire('note', 'env', 'gate', 'gate');
  const decay = b.control('decay', .19, range(.05, .7, 'logarithmic'), 'env', 'decay', 'Pluck · seconds'); b.wire(decay, 'pluck', 'decay');
  b.control('release', .055, range(.015, .22, 'logarithmic'), 'env', 'release', 'Release · seconds');
  end('bboy-voltage', b, colour(b, 'filter', fm ? 7 : 10, -6), fm ? 1.1 : 1.25, true);
}
for (const choir of [false, true]) {
  const b = start('bboy-voltage', choir ? 'bboy-vowel-posse' : 'bboy-robot-command', choir ? 'B-Boy · Vowel posse' : 'B-Boy · Robot command',
    'Synthetic vocoder-like vowels from saw/pulse carriers through three moving formant bands, plus a breath transient. This is a playable formant synth, not speech analysis: no microphone, words or samples. Mouth moves ee toward ah; talk controls the vowel sweep. Try MIDI 43–67.', ['synth', 'vocal', 'formant', 'fake-vocoder'], choir ? 4 : 2);
  oscillator(b, 'saw', .42); b.add('pulse', 'pulse', { amplitude: .16, width: .28 }); b.wire('note', 'pulse', 'frequency', 'pitch');
  b.add('carrier', 'add'); b.wire('saw', 'carrier', 'a'); b.wire('pulse', 'carrier', 'b');
  hit(b, 'syllable', choir ? .32 : .16, -.45);
  b.control('speed', choir ? .32 : .16, range(.06, .6, 'logarithmic'), 'syllable', 'decay', 'Syllable · seconds');
  b.add('talk', 'gain'); b.wire('syllable', 'talk'); b.control('talk', choir ? .16 : .42, range(0, .6), 'talk', 'gain', 'Talk sweep');
  b.add('mouth', 'add'); b.wire('talk', 'mouth', 'a'); b.control('mouth', choir ? .6 : .25, unit, 'mouth', 'b', 'Mouth · ee to ah');
  b.add('formants', 'add');
  for (const [i, base, span, weight] of [[1, 300, 550, 1], [2, 2250, -1150, .85], [3, 2850, 450, .5]]) {
    b.add(`move-${i}`, 'gain', { gain: span }); b.wire('mouth', `move-${i}`);
    b.add(`freq-${i}`, 'add', { b: base }); b.wire(`move-${i}`, `freq-${i}`, 'a');
    b.add(`formant-${i}`, 'filter.svf', { q: choir ? 5 : 7 }, { mode: 'bandpass' }); b.wire('carrier', `formant-${i}`); b.wire(`freq-${i}`, `formant-${i}`, 'cutoff');
    b.add(`band-${i}`, 'gain', { gain: weight }); b.wire(`formant-${i}`, `band-${i}`); b.wire(`band-${i}`, 'formants', 'a');
  }
  b.add('breath', 'exciter.burst', { duration: .025, brightness: .9 }); b.wire('note', 'breath', 'gate', 'gate'); b.control('breath', .035, range(0, .12), 'breath', 'amplitude', 'Consonant air'); b.wire('breath', 'formants', 'b');
  b.add('env', 'adsr.curved', { attack: .003, decay: .24, sustain: choir ? .65 : .35, release: .06, decayCurve: -.5, releaseCurve: -.6 }); b.wire('note', 'env', 'gate', 'gate');
  b.control('release', .06, range(.02, .4, 'logarithmic'), 'env', 'release', 'Release · seconds');
  end('bboy-voltage', b, colour(b, 'formants', 8, -10), choir ? .6 : .85, true);
}
{
  const b = start('bboy-voltage', 'bboy-ion-zap', 'B-Boy · Ion zap', 'Descending electro laser with a sine/phase-feedback edge and a short noise spark. Any MIDI note triggers a complete hit. Floor/sweep in Hz, drop/tail in seconds. Use sparingly as a fill or answer to the robot voice.', ['percussion', 'fx', 'laser'], 2);
  hit(b, 'pitch-env', .15, -.6); hit(b, 'env', .23, -.6);
  b.control('drop', .15, range(.025, .45, 'logarithmic'), 'pitch-env', 'decay', 'Pitch dive · seconds');
  b.control('tail', .23, range(.05, .7, 'logarithmic'), 'env', 'decay', 'Tail · seconds');
  b.add('sweep', 'gain'); b.wire('pitch-env', 'sweep'); b.control('sweep', 1600, hz(200, 4500), 'sweep', 'gain', 'Sweep · Hz');
  b.add('zap', 'oscillator.phase', { amplitude: .35 }); b.wire('sweep', 'zap', 'frequency'); b.control('floor', 95, hz(45, 500), 'zap', 'frequency', 'Floor · Hz');
  b.control('edge', .13, range(0, .35), 'zap', 'feedback', 'Metal edge');
  b.add('spark', 'exciter.burst', { duration: .002, brightness: .9, amplitude: .025 }); b.wire('note', 'spark', 'gate', 'gate');
  b.add('sum', 'add'); b.wire('zap', 'sum', 'a'); b.wire('spark', 'sum', 'b');
  end('bboy-voltage', b, 'sum', .8, true);
}
