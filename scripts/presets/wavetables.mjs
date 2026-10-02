import { preset, voiceOutput, range, hz, unit, seconds } from './builder.mjs';

// One shared eight-frame bank, exactly 512 coefficient bytes in the player.
const shapes = [
  h => h === 1 ? 1 : 0,
  h => [1, .5, 0, .3, 0, 0, 0, .15][h - 1] ?? 0,
  h => h % 2 ? 1 / h : 0,
  h => 1 / h,
  h => (h % 2 ? 1 : -1) / Math.sqrt(h),
  h => .15 / h + Math.exp(-1 * ((h - 5) / 1.8) ** 2) + .5 * Math.exp(-1 * ((h - 12) / 2) ** 2),
  h => .2 / h + Math.exp(-1 * ((h - 3) / 1.2) ** 2) + .6 * Math.exp(-1 * ((h - 9) / 2.5) ** 2),
  h => h === 1 ? .8 : [3, 7, 11, 17].includes(h) ? .4 : 0,
];
const frames = shapes.map(shape => {
  const values = Array.from({ length: 32 }, (_, h) => shape(h + 1));
  const scale = Math.max(...values.map(Math.abs));
  return values.map(v => Math.round(v / scale * 32767));
});
for (const [id, name, position, motion, attack, decay, sustain, release, curve] of [
  ['spectral-drift', 'Spectral drift', .42, .32, .35, .7, .8, 1.2, -.3],
  ['drawbar-glass', 'Drawbar glass', 1 / 7, .02, .005, .5, .6, .35, -.5],
  ['vowel-current', 'Vowel current', 5.5 / 7, .08, .06, .45, .7, .7, -.6],
  ['prism-pluck', 'Prism pluck', .97, .02, .002, .8, .03, .3, -.8],
]) {
  const b = preset(id, name, 'A procedural wavetable voice with eight editable harmonic frames and a curved amplitude envelope. Position scans the bank; motion adds slow stereo movement. Open the oscillator to edit harmonics. Curve: negative moves quickly at the start, positive slowly, zero is linear.', ['instrument', 'synth', 'wavetable', id === 'prism-pluck' ? 'pluck' : 'keys'], true);
  b.add('note', 'note'); b.add('tuning', 'multiply', { b: [.999, 1.001] }); b.wire('note', 'tuning', 'a', 'pitch');
  b.add('osc', 'oscillator.wavetable', { amplitude: .2 }, { frames }, 'Harmonic bank'); b.wire('tuning', 'osc', 'frequency');
  b.add('motion', 'lfo', { frequency: [.17, .23] }, { wave: 'sine' });
  b.control('position', position, unit, 'motion', 'offset', 'Frame position');
  b.control('motion', motion, range(0, .5), 'motion', 'depth', 'Frame motion');
  b.control('rate', [.17, .23], hz(.01, 4), 'motion', 'frequency', 'Motion · Hz'); b.wire('motion', 'osc', 'position');
  const settings = { attack, decay, sustain, release, attackCurve: -.35, decayCurve: curve, releaseCurve: -.6 };
  b.add('env', 'adsr.curved', settings, {}, 'Curved amplitude'); b.wire('note', 'env', 'gate', 'gate');
  for (const port of ['attack', 'decay', 'release']) b.control(port, settings[port], seconds(8), 'env');
  b.control('sustain', sustain, unit, 'env'); b.control('curve', curve, range(-1, 1), 'env', 'decayCurve', 'Decay curve');
  voiceOutput(b, 'osc', .8);
}
