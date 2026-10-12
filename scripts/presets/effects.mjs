import { preset, range, hz, seconds, unit, level } from './builder.mjs';

{
  const b = preset('level', 'Level control', 'Basic signal gain: 0 is silence, 1 is unity, 2 doubles amplitude. The power slider gives finer control near silence. Mono or multichannel.', ['effect', 'utility', 'basic']);
  b.add('gain', 'gain'); b.wire(b.input(), 'gain'); b.control('level', 1, level, 'gain', 'gain'); b.finish('gain');
}
{
  const b = preset('basic-lowpass', 'Resonant lowpass', 'A basic resonant lowpass with logarithmic cutoff in Hz, Q and dry/wet. Open the group to switch the filter mode to highpass, bandpass or notch.', ['effect', 'filter', 'basic']);
  b.input(); b.add('filter', 'filter.svf', {}, { mode: 'lowpass' }); b.wire('input-in', 'filter');
  b.control('cutoff', 2400, hz(), 'filter'); b.control('q', .707, range(.5, 4, 'logarithmic'), 'filter');
  b.add('mix', 'crossfade'); b.wire('input-in', 'mix', 'a'); b.wire('filter', 'mix', 'b'); b.control('mix', 1, unit, 'mix'); b.finish('mix');
}
for (const [id, title, time, feedback, mix, rate, depth] of [
  ['rubber-echo', 'Rubber echo', .35, .42, .3, 0, 0],
  ['stereo-echo', 'Stereo echo', [.28, .42], .4, .3, 0, 0],
  ['ensemble', 'Stereo ensemble', [.014, .019], .08, .45, [.61, .79], .003],
  ['flanger', 'Rubber flanger', .004, .55, .5, .2, .002],
]) {
  const modulated = !!rate;
  const b = preset(id, title, modulated ? 'Moving-head delay modulation with dry/wet blend. Time and depth are seconds; rate is Hz. The time range keeps the read head positive at maximum depth. Stereo ensemble uses independent left/right rates.' : 'Fractional delay with a 50 ms moving-head response: changing time bends pitch. Time is seconds, feedback controls repeats, and mix blends dry/wet. Stereo times can be edited independently.', ['effect', 'delay', ...(modulated ? ['modulation'] : [])]);
  b.add('delay', 'delay'); b.wire(b.input(), 'delay');
  b.control('time', time, modulated ? range(id === 'ensemble' ? .008 : .003, id === 'ensemble' ? .04 : .015, 'logarithmic') : range(.001, 2, 'logarithmic'), 'delay', 'seconds');
  b.control('feedback', feedback, range(modulated ? -.8 : -.9, modulated ? .8 : .9), 'delay');
  if (modulated) { b.add('lfo', 'lfo'); b.control('rate', rate, hz(.03, 5), 'lfo', 'frequency'); b.control('depth', depth, range(0, id === 'ensemble' ? .006 : .0025, 'power'), 'lfo', 'depth'); b.wire('lfo', 'delay', 'seconds'); }
  b.add('mix', 'crossfade'); b.wire('input-in', 'mix', 'a'); b.wire('delay', 'mix', 'b'); b.control('mix', mix, unit, 'mix'); b.finish('mix');
}
{
  const b = preset('tremolo', 'Soft tremolo', 'Basic amplitude modulation with a unipolar sine LFO. Depth 0 leaves the dry signal, depth 1 pulses between silence and unity. Rate is Hz.', ['effect', 'modulation', 'basic']);
  b.input(); b.add('lfo', 'lfo', { depth: .5, offset: .5 }); b.control('rate', 4, hz(.05, 15), 'lfo', 'frequency');
  b.add('amp', 'gain'); b.wire('input-in', 'amp'); b.wire('lfo', 'amp', 'gain'); b.add('mix', 'crossfade'); b.wire('input-in', 'mix', 'a'); b.wire('amp', 'mix', 'b'); b.control('depth', .6, unit, 'mix', 'mix'); b.finish('mix');
}
{
  const b = preset('silk-phaser', 'Silk phaser', 'Four allpass stages swept in octaves around a logarithmic center frequency, blended with dry audio. Rate is Hz and depth is octaves. Smooth phasing without a feedback loop.', ['effect', 'modulation', 'phaser']);
  b.input(); b.add('lfo', 'lfo'); b.control('rate', .18, hz(.02, 4), 'lfo', 'frequency');
  // 6.0206 dB per octave converts bipolar LFO motion to a positive frequency ratio.
  b.add('octaves', 'gain', { gain: 6.020599913 }); b.wire('lfo', 'octaves'); b.control('depth', 1.4, range(0, 2), 'lfo', 'depth');
  b.add('ratio', 'db.toAmplitude'); b.wire('octaves', 'ratio'); b.add('center', 'multiply'); b.wire('ratio', 'center', 'a'); b.control('center', 650, hz(150, 2500), 'center', 'b');
  let previous = 'input-in';
  for (let i = 0; i < 4; i++) { b.add(`stage-${i}`, 'filter.allpass'); b.wire(previous, `stage-${i}`); b.wire('center', `stage-${i}`, 'frequency'); previous = `stage-${i}`; }
  b.add('mix', 'crossfade'); b.wire('input-in', 'mix', 'a'); b.wire(previous, 'mix', 'b'); b.control('mix', .5, unit, 'mix'); b.finish('mix');
}
{
  const b = preset('touch-wah', 'Touch wah', 'Envelope-driven resonant lowpass. The input level opens the filter; sensitivity scales the sweep in Hz per unit amplitude. Attack/release shape its response. Best on plucks, bass or drums.', ['effect', 'modulation', 'filter']);
  b.input(); b.add('follower', 'envelope.follow', {}, { mode: 'peak' }); b.wire('input-in', 'follower'); b.control('attack', .005, seconds(.1), 'follower'); b.control('release', .16, seconds(1), 'follower');
  b.add('sweep', 'gain'); b.wire('follower', 'sweep'); b.control('sensitivity', 6500, hz(100, 20000), 'sweep', 'gain');
  b.add('filter', 'filter.svf', {}, { mode: 'lowpass' }); b.wire('input-in', 'filter'); b.control('cutoff', 300, hz(80, 4000), 'filter'); b.wire('sweep', 'filter', 'cutoff'); b.control('q', 2, range(.5, 4, 'logarithmic'), 'filter'); b.finish('filter');
}
for (const [id, title, decay, damping, mix] of [['small-room', 'Small room', .7, .65, .22], ['soft-hall', 'Soft hall', 3.8, .5, .28]]) {
  const b = preset(id, title, 'Stereo four-line feedback-delay-network reverb. Decay is nominal RT60 in seconds; damping shortens the high-frequency tail. Place after an instrument to share one reverb across all voices.', ['effect', 'reverb', 'stereo']);
  b.add('reverb', 'reverb'); b.wire(b.input(), 'reverb'); b.control('decay', decay, range(.1, 15, 'logarithmic'), 'reverb'); b.control('damping', damping, range(0, .98), 'reverb'); b.control('mix', mix, unit, 'reverb'); b.finish('reverb');
}
for (const [id, title, type, drive] of [['warm-drive', 'Warm drive', 'saturator', 9], ['sine-fold', 'Sine fold', 'wavefolder', 15]]) {
  const b = preset(id, title, 'Antiderivative-antialiased waveshaping with DC removal. Drive and trim are dB; bias changes symmetry. Dry/wet is aligned inside the shaper. Use trim to match the bypass level.', ['effect', 'distortion']);
  b.add('shape', type); b.wire(b.input(), 'shape'); b.control('drive', drive, range(0, 30, 'linear', .1), 'shape'); b.control('bias', 0, range(-1, 1), 'shape'); b.control('trim', -6, range(-24, 6, 'linear', .1), 'shape'); b.control('mix', 1, unit, 'shape'); b.add('dc', 'dc.block'); b.wire('shape', 'dc'); b.finish('dc');
}
{
  const b = preset('bus-compressor', 'Bus compressor', 'Stereo-linked peak compressor. Threshold, knee and makeup are dB; attack/release are seconds. The gain output includes makeup. For external ducking, open the group and connect a sidechain directly to the compressor.', ['effect', 'dynamics', 'mastering']);
  b.add('compressor', 'compressor'); b.wire(b.input(), 'compressor');
  for (const [port, value, bounds] of [['threshold', -18, range(-60, 0, 'linear', .1)], ['ratio', 2, range(1, 20, 'logarithmic')], ['knee', 6, range(0, 18)], ['attack', .02, seconds(.2)], ['release', .2, range(.01, 2, 'logarithmic')], ['makeup', 0, range(-12, 18, 'linear', .1)]]) b.control(port, value, bounds, 'compressor');
  b.output('compressor', 'gain', 'signal', 'gain'); b.finish('compressor');
}
{
  const b = preset('output-limiter', 'Output limiter', 'Stereo-linked sample-peak limiter with 5 ms lookahead. Ceiling is dBFS, release is seconds. Place last in the output chain; this is not a true-peak limiter.', ['effect', 'dynamics', 'mastering']);
  b.add('limiter', 'limiter', {}, { lookaheadMs: 5 }); b.wire(b.input(), 'limiter'); b.control('ceiling', -1, range(-24, 0, 'linear', .1), 'limiter'); b.control('release', .1, range(.005, 1, 'logarithmic'), 'limiter'); b.finish('limiter');
}
{
  const b = preset('gentle-master', 'Gentle master', 'Input trim, DC removal, gentle linked compression, subtle saturation and a -1 dBFS sample-peak ceiling. Input gain, threshold and ceiling are dB. Includes 5 ms lookahead; no loudness normalization.', ['effect', 'mastering', 'dynamics']);
  b.input(); b.add('pre', 'db.toAmplitude'); b.control('inputGain', 0, range(-24, 24, 'linear', .1), 'pre', 'in'); b.add('gain', 'gain'); b.wire('input-in', 'gain'); b.wire('pre', 'gain', 'gain');
  b.add('dc', 'dc.block', { cutoff: 20 }); b.wire('gain', 'dc'); b.add('comp', 'compressor', { ratio: 1.6, attack: .025, release: .2, knee: 9 }); b.wire('dc', 'comp'); b.control('threshold', -15, range(-36, 0, 'linear', .1), 'comp');
  b.add('sat', 'saturator', { drive: 1, trim: -1, mix: .1 }); b.wire('comp', 'sat'); b.add('limit', 'limiter', {}, { lookaheadMs: 5 }); b.wire('sat', 'limit'); b.control('ceiling', -1, range(-12, 0, 'linear', .1), 'limit'); b.finish('limit');
}
