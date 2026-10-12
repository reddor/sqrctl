import { preset, envelope, voiceOutput, oscillator, range, hz, unit } from './builder.mjs';

{
  const b = preset('starter-synth', 'Starter synth', 'Start here: an eight-voice sine synth with velocity, pitch bend and an exposed ADSR. Connect MIDI to midi and audio to a mixer channel. Times are seconds; level is linear amplitude.', ['instrument', 'synth', 'basic'], true);
  b.add('note', 'note'); oscillator(b, 'osc', .16, 1, 'sine');
  envelope(b, { attack: .008, decay: .18, sustain: .7, release: .25 }); voiceOutput(b, 'osc');
}
for (const kind of ['bass', 'pad', 'lead', 'pwm']) {
  const info = {
    bass: ['round-bass', 'Round bass', 'Saw and sine sub bass with a velocity-sensitive filter pluck and soft saturation. Cutoff and sweep are Hz; Q controls resonance.'],
    pad: ['wide-pad', 'Wide pad', 'Two stereo-detuned saw layers with a slow filter swell. Long attack/release suit chords; add Soft hall after the instrument for a shared reverb tail.'],
    lead: ['bright-lead', 'Bright lead', 'Two detuned saws with a snappy filter envelope, resonant tone and soft drive. Eight voices support chords; pitch bend spans two semitones.'],
    pwm: ['pwm-strings', 'PWM strings', 'Stereo pulse-width strings with independent left/right modulation rates, gentle detuning and a slow envelope. Motion is Hz; width stays between 0.23 and 0.77.'],
  }[kind];
  const b = preset(...info, ['instrument', 'synth', kind], true);
  b.add('note', 'note');
  if (kind === 'pwm') {
    b.add('tuning', 'multiply', { b: [.998, 1.002] }); b.wire('note', 'tuning', 'a', 'pitch');
    b.add('osc', 'pulse', { amplitude: .12 }); b.wire('tuning', 'osc', 'frequency');
    b.add('pwm', 'lfo', { depth: .27, offset: .5 }, { wave: 'sine' }); b.control('motion', [.17, .23], hz(.03, 3), 'pwm', 'frequency'); b.wire('pwm', 'osc', 'width');
  } else {
    oscillator(b, 'osc', kind === 'pad' ? .065 : .12, kind === 'pad' ? [.997, 1.003] : 1);
    oscillator(b, 'layer', kind === 'bass' ? .10 : .055, kind === 'bass' ? .5 : kind === 'pad' ? [1.006, .994] : 1.005, kind === 'bass' ? 'sine' : 'saw');
    b.add('sum', 'add'); b.wire('osc', 'sum', 'a'); b.wire('layer', 'sum', 'b');
  }
  const slow = kind === 'pad' || kind === 'pwm';
  envelope(b, { attack: slow ? .65 : .004, decay: slow ? 1.2 : .24, sustain: slow ? .8 : .6, release: slow ? 1.8 : .2 });
  b.add('filter-env', 'adsr', { attack: slow ? 1.1 : .003, decay: slow ? 2 : .3, sustain: slow ? .3 : 0, release: slow ? 1.5 : .15 }, {}, 'Tone envelope'); b.wire('note', 'filter-env', 'gate', 'gate');
  b.add('sweep', 'gain'); b.wire('filter-env', 'sweep'); b.control('sweep', slow ? 2200 : kind === 'bass' ? 2600 : 5000, hz(0, 10000), 'sweep', 'gain');
  b.add('touch', 'gain'); b.wire('sweep', 'touch'); b.wire('note', 'touch', 'gain', 'velocity');
  b.add('filter', 'filter.svf', {}, { mode: 'lowpass' }); b.wire(kind === 'pwm' ? 'osc' : 'sum', 'filter');
  b.control('cutoff', kind === 'bass' ? 240 : slow ? 1600 : 1700, hz(), 'filter'); b.wire('touch', 'filter', 'cutoff');
  b.control('q', kind === 'bass' ? 1.1 : .75, range(.5, 3, 'logarithmic'), 'filter');
  let source = 'filter';
  if (!slow) { b.add('drive', 'saturator', { drive: 3, trim: -3 }); b.wire(source, 'drive'); source = 'drive'; }
  voiceOutput(b, source, kind === 'bass' ? .75 : kind === 'lead' ? .7 : kind === 'pwm' ? .8 : 1);
}
for (const bell of [true, false]) {
  const b = preset(bell ? 'glass-bell' : 'velvet-keys', bell ? 'Glass bell' : 'Velvet keys',
    bell ? 'Inharmonic FM bell: a 2.01 ratio modulator fades faster than the carrier. Index tracks played pitch, and velocity brightens the strike. Decay/release control the ring.' : 'Mellow electric keys using a decaying 2:1 FM overtone and velocity-dependent brightness. Index adds bite; a lowpass softens the upper register. Try Stereo ensemble and Small room afterwards.',
    ['instrument', 'synth', 'fm', bell ? 'bell' : 'keys'], true);
  b.add('note', 'note'); oscillator(b, 'osc', .17, 1, 'sine'); oscillator(b, 'modulator', 1, bell ? 2.01 : 2, 'sine');
  b.add('index', 'multiply'); b.wire('note', 'index', 'a', 'pitch'); b.control('index', bell ? 2.2 : .9, range(0, 6, 'power'), 'index', 'b');
  b.add('fm-env', 'adsr', { attack: .001, decay: bell ? .7 : .35, sustain: 0, release: .3 }); b.wire('note', 'fm-env', 'gate', 'gate');
  b.add('fm-depth', 'multiply'); b.wire('index', 'fm-depth', 'a'); b.wire('fm-env', 'fm-depth', 'b');
  b.add('touch', 'gain'); b.wire('fm-depth', 'touch'); b.wire('note', 'touch', 'gain', 'velocity'); b.wire('touch', 'modulator', 'amplitude'); b.wire('modulator', 'osc', 'frequency');
  envelope(b, { attack: .002, decay: bell ? 2.6 : 1.4, sustain: bell ? 0 : .12, release: bell ? 1.6 : .45 }, !bell);
  b.add('filter', 'filter.svf', {}, { mode: 'lowpass' }); b.wire('osc', 'filter'); b.control('cutoff', bell ? 10000 : 4200, hz(), 'filter'); voiceOutput(b, 'filter', .75);
}
{
  const b = preset('plucked-string', 'Plucked string', 'Velocity-sensitive physical string with a tuned noise excitation and DC removal. Decay is seconds and brightness controls loop damping. Short MIDI gates still leave a natural ringing tail.', ['instrument', 'synth', 'physical', 'pluck'], true);
  b.add('note', 'note'); b.add('string', 'resonator.string', { pluck: .35 }); b.wire('note', 'string', 'frequency', 'pitch'); b.wire('note', 'string', 'gate', 'gate');
  b.control('decay', 3, range(.05, 12, 'logarithmic'), 'string'); b.control('brightness', .65, unit, 'string'); b.add('dc', 'dc.block'); b.wire('string', 'dc'); voiceOutput(b, 'dc', .7, false);
}
for (const kind of ['kick', 'snare', 'hat']) {
  const info = {
    kick: ['deep-kick', 'Deep kick', 'Sine kick with a fast pitch drop, shaped amplitude and soft saturation. Tune is the final body pitch in Hz. Hold a note through the decay for the full hit; short gates choke it.'],
    snare: ['noise-snare', 'Noise snare', 'Two tuned body partials and a separately filtered noise snap. Tune is Hz; cutoff shapes the wires. Hold a note through the decay, or use a short gate to choke the hit.'],
    hat: ['crisp-hat', 'Crisp hi-hat', 'Highpass noise with a short squared envelope for a crisp closed hat. Increase decay/release for open hats. Velocity controls accent level; short note gates choke the tail.'],
  }[kind];
  const b = preset(...info, ['instrument', 'percussion', kind], { voices: kind === 'kick' ? 2 : 4, pitchBendRange: 0 }); b.add('note', 'note');
  envelope(b, { attack: .001, decay: kind === 'kick' ? .4 : kind === 'snare' ? .22 : .075, sustain: 0, release: kind === 'kick' ? .18 : .07 }, false);
  let source;
  if (kind === 'kick') {
    b.add('pitch-env', 'adsr', { attack: 0, decay: .045, sustain: 0, release: .025 }); b.wire('note', 'pitch-env', 'gate', 'gate');
    b.add('sweep', 'gain'); b.wire('pitch-env', 'sweep'); b.control('sweep', 115, hz(0, 300), 'sweep', 'gain');
    b.add('osc', 'oscillator', { amplitude: .45 }, { wave: 'sine' }); b.control('tune', 48, hz(25, 100), 'osc', 'frequency'); b.wire('sweep', 'osc', 'frequency'); source = 'osc';
  } else {
    b.add('noise', 'noise', { amplitude: kind === 'snare' ? .25 : .3 }); b.add('filter', 'filter.svf', {}, { mode: 'highpass' }); b.wire('noise', 'filter');
    b.control('cutoff', kind === 'hat' ? 6500 : 1800, hz(200, 16000), 'filter'); source = 'filter';
    if (kind === 'snare') {
      b.add('body', 'oscillator', { amplitude: .18 }); const tune = b.control('tune', 180, hz(80, 350), 'body', 'frequency');
      b.add('overtone-tuning', 'gain', { gain: 1.48 }); b.wire(tune, 'overtone-tuning'); b.add('overtone', 'oscillator', { amplitude: .08 }); b.wire('overtone-tuning', 'overtone', 'frequency');
      b.add('body-env', 'adsr', { attack: .001, decay: .09, sustain: 0, release: .04 }); b.wire('note', 'body-env', 'gate', 'gate');
      b.add('body-level', 'gain'); b.wire('body', 'body-level'); b.wire('overtone', 'body-level'); b.wire('body-env', 'body-level', 'gain');
      b.add('sum', 'add'); b.wire('filter', 'sum', 'a'); b.wire('body-level', 'sum', 'b'); source = 'sum';
    }
  }
  b.add('shaped-env', 'multiply'); b.wire('env', 'shaped-env', 'a'); b.wire('env', 'shaped-env', 'b'); b.add('hit', 'gain'); b.wire(source, 'hit'); b.wire('shaped-env', 'hit', 'gain'); source = 'hit';
  if (kind === 'kick') { b.add('drive', 'saturator', { drive: 4, trim: -4 }); b.wire(source, 'drive'); source = 'drive'; }
  voiceOutput(b, source, kind === 'snare' ? .6 : kind === 'hat' ? .7 : 1, false);
}
