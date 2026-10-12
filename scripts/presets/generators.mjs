import { preset, envelope, voiceOutput, range, hz, unit } from './builder.mjs';

{
  const b = preset('phase-metal', 'Phase metal', 'Two sine operators with phase modulation and local feedback. Index and feedback are cycles; velocity brightens the attack. Lower the index for rounded keys, increase feedback for metallic bass. Strong modulation can alias in the high register.', ['instrument', 'synth', 'pm', 'keys'], true);
  b.add('note', 'note');
  b.add('ratio', 'multiply'); b.wire('note', 'ratio', 'a', 'pitch'); b.control('ratio', 2, range(.25, 6), 'ratio', 'b', 'Modulator ratio');
  b.add('modulator', 'oscillator.phase'); b.wire('ratio', 'modulator', 'frequency');
  b.control('feedback', .08, range(-.3, .3), 'modulator', 'feedback', 'Feedback · cycles');
  b.add('index-env', 'adsr', { attack: .001, decay: .65, sustain: .08, release: .3 }); b.wire('note', 'index-env', 'gate', 'gate');
  b.add('index', 'gain'); b.wire('index-env', 'index'); b.control('index', .3, range(0, 1, 'power'), 'index', 'gain', 'Phase index · cycles');
  b.add('touch', 'gain'); b.wire('index', 'touch'); b.wire('note', 'touch', 'gain', 'velocity'); b.wire('touch', 'modulator', 'amplitude');
  b.add('carrier', 'oscillator.phase', { amplitude: .15 }); b.wire('note', 'carrier', 'frequency', 'pitch'); b.wire('modulator', 'carrier', 'phase');
  envelope(b, { attack: .003, decay: 1.1, sustain: .15, release: .6 }); voiceOutput(b, 'carrier', .7);
}
{
  const b = preset('morph-reed', 'Morph reed', 'A stereo triangle–saw–pulse voice with slow shape motion and a resonant lowpass. Shape: 0 triangle, 0.5 saw, 1 pulse. Width changes the pulse endpoint. Motion is Hz; cutoff is Hz.', ['instrument', 'synth', 'morph', 'pad'], true);
  b.add('note', 'note'); b.add('tuning', 'multiply', { b: [.998, 1.002] }); b.wire('note', 'tuning', 'a', 'pitch');
  b.add('osc', 'oscillator.morph', { amplitude: .12 }); b.wire('tuning', 'osc', 'frequency');
  b.add('motion', 'lfo', { depth: .12 }, { wave: 'sine' }); b.control('motion', [.21, .27], hz(.01, 4), 'motion', 'frequency');
  b.control('shape', .32, unit, 'motion', 'offset', 'Triangle → saw → pulse'); b.wire('motion', 'osc', 'shape');
  b.control('width', .38, range(.05, .95), 'osc');
  b.add('filter', 'filter.svf', { q: .8 }); b.wire('osc', 'filter'); b.control('cutoff', 3300, hz(), 'filter');
  envelope(b, { attack: .15, decay: .5, sustain: .7, release: .8 }); voiceOutput(b, 'filter', .8);
}
for (const metal of [false, true]) {
  const b = preset(metal ? 'struck-alloy' : 'wooden-modes', metal ? 'Struck alloy' : 'Wooden modes',
    'A short filtered noise burst excites eight damped modes. Structure stretches harmonic partials toward metallic ratios; damping shortens upper-mode decay. Decay is nominal RT60 in seconds and strike is burst duration in seconds. Short notes leave the resonator ringing.',
    ['instrument', 'physical', 'modal', metal ? 'metal' : 'mallet'], true);
  b.add('note', 'note'); b.add('burst', 'exciter.burst', { amplitude: .8 }); b.wire('note', 'burst', 'gate', 'gate');
  b.control('strike', metal ? .003 : .008, range(.00002, .025, 'logarithmic'), 'burst', 'duration', 'Strike · seconds');
  b.control('hardness', metal ? .8 : .4, unit, 'burst', 'brightness');
  b.add('modal', 'resonator.modal', {}, { modes: 8 }); b.wire('burst', 'modal', 'excitation'); b.wire('note', 'modal', 'frequency', 'pitch');
  b.control('structure', metal ? .55 : .08, unit, 'modal');
  b.control('decay', metal ? 3.5 : .8, range(.05, 12, 'logarithmic'), 'modal');
  b.control('brightness', metal ? .8 : .6, unit, 'modal'); b.control('damping', metal ? .12 : .65, unit, 'modal');
  b.add('dc', 'dc.block'); b.wire('modal', 'dc'); voiceOutput(b, 'dc', .22, false);
}
