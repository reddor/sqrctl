import { preset, voiceOutput, range, hz, unit } from './builder.mjs';

function hit(b, decay, attack = .001, id = 'env') {
  b.add(id, 'envelope.percussive', { attack, decay, decayCurve: -.65 }, {}, 'One-shot hit');
  b.wire('note', id, 'trigger', 'gate');
  if (id === 'env') {
    b.control('decay', decay, range(.01, 3, 'logarithmic'), id);
    b.control('curve', -.65, range(-1, 1), id, 'decayCurve', 'Decay curve');
  }
}
{
  const b = preset('punch-kick', 'Punch kick', 'A complete one-shot kick even from a short MIDI note. Independent curved pitch and amplitude envelopes give a fast drop and rounded body. Tune and sweep are Hz; decay is seconds.', ['instrument', 'percussion', 'kick'], { voices: 2, pitchBendRange: 0 });
  b.add('note', 'note'); hit(b, .45); hit(b, .035, 0, 'pitch-env');
  b.add('sweep', 'gain'); b.wire('pitch-env', 'sweep'); b.control('sweep', 150, hz(0, 400), 'sweep', 'gain');
  b.add('body', 'oscillator', { amplitude: .24 }); b.control('tune', 48, hz(25, 100), 'body', 'frequency'); b.wire('sweep', 'body', 'frequency');
  b.add('click', 'exciter.burst', { duration: .002, amplitude: .04, brightness: .9 }); b.wire('note', 'click', 'gate', 'gate');
  b.add('sum', 'add'); b.wire('body', 'sum', 'a'); b.wire('click', 'sum', 'b'); voiceOutput(b, 'sum', .8);
}
{
  const b = preset('brush-snare', 'Brush snare', 'Pink noise brushes over a tuned two-mode body. One-shot envelopes retain the tail after short notes. Cutoff is Hz; body controls the resonant layer.', ['instrument', 'percussion', 'snare', 'noise'], { voices: 4, pitchBendRange: 0 });
  b.add('note', 'note'); hit(b, .24, .002);
  b.add('noise', 'noise.color', { amplitude: .4 }, { color: 'pink' }); b.add('wires', 'filter.svf', {}, { mode: 'highpass' }); b.wire('noise', 'wires'); b.control('cutoff', 1600, hz(200, 12000), 'wires');
  b.add('burst', 'exciter.burst', { duration: .003, amplitude: .08 }); b.wire('note', 'burst', 'gate', 'gate');
  b.add('body', 'resonator.modal', { frequency: 180, decay: .15, structure: .15 }, { modes: 2 }); b.wire('burst', 'body', 'excitation');
  b.add('body-level', 'gain'); b.wire('body', 'body-level'); b.control('body', .4, unit, 'body-level', 'gain');
  b.add('sum', 'add'); b.wire('wires', 'sum', 'a'); b.wire('body-level', 'sum', 'b'); voiceOutput(b, 'sum', .65);
}
{
  const b = preset('dust-shaker', 'Dust shaker', 'Random bipolar impulses ring a short resonator for a granular shaker/rattle. Density is the average impulses per second; tune is Hz. The envelope completes after a short trigger.', ['instrument', 'percussion', 'noise', 'shaker'], { voices: 4, pitchBendRange: 0 });
  b.add('note', 'note'); hit(b, .18, .008);
  b.add('dust', 'noise.dust', { amplitude: .22 }); b.control('density', 2400, hz(20, 10000), 'dust');
  b.add('ring', 'resonator.modal', { decay: .008, structure: .7, damping: .8, brightness: .7 }, { modes: 4 }); b.wire('dust', 'ring', 'excitation'); b.control('tune', 2800, hz(800, 7000), 'ring', 'frequency');
  voiceOutput(b, 'ring', .45);
}
for (const kind of ['wire', 'course', 'rosin']) {
  const [id, title, description] = {
    wire: ['dispersive-wire', 'Dispersive wire', 'A plucked stiff string with stretched upper partials and movable pickup. Stiffness controls dispersion; pickup moves from bridge to center. Decay is nominal loop RT60 in seconds.'],
    course: ['double-course', 'Double course', 'Two slightly detuned stereo string courses with different pickups and stiffness. Low stiffness gives a warm pluck; higher settings add a metallic edge. Short notes leave natural tails.'],
    rosin: ['rosin-wash', 'Rosin wash', 'A sustained string texture excited by soft brown noise and shaped by a curved envelope. This is a friction-like texture, not a physical bow model. Pickup and stiffness shape the ringing partials.'],
  }[kind];
  const b = preset(id, title, description, ['instrument', 'physical', 'string', kind], true);
  b.add('note', 'note');
  b.add('tuning', 'multiply', { b: kind === 'course' ? [.998, 1.002] : 1 }); b.wire('note', 'tuning', 'a', 'pitch');
  b.add('string', 'resonator.string.stiff', { pluck: kind === 'rosin' ? 0 : .3 }); b.wire('tuning', 'string', 'frequency'); b.wire('note', 'string', 'gate', 'gate');
  b.control('decay', kind === 'rosin' ? 1 : 3.5, range(.05, 12, 'logarithmic'), 'string');
  b.control('brightness', .7, unit, 'string'); b.control('stiffness', kind === 'course' ? [.15, .3] : .6, unit, 'string');
  b.control('pickup', kind === 'course' ? [.18, .27] : .22, range(.02, .5), 'string');
  if (kind === 'rosin') {
    b.add('env', 'adsr.curved', { attack: .3, decay: .4, sustain: .8, release: .6, attackCurve: -.4, releaseCurve: -.5 }); b.wire('note', 'env', 'gate', 'gate');
    b.control('attack', .3, range(.01, 2, 'logarithmic'), 'env');
    b.add('friction', 'noise.color', {}, { color: 'brown' }); b.control('pressure', .045, range(0, .12), 'friction', 'amplitude');
    b.add('excite', 'gain'); b.wire('friction', 'excite'); b.wire('env', 'excite', 'gain'); b.wire('excite', 'string', 'excitation');
  }
  b.add('dc', 'dc.block'); b.wire('string', 'dc'); voiceOutput(b, 'dc', kind === 'rosin' ? .7 : .65, kind === 'rosin');
}
