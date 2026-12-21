import fs from 'node:fs';
import { preset, level, hz, unit, range } from './builder.mjs';
import { patch, snapshot } from './examples.mjs';

// Let the pitch settle from slightly below and gradually soften the
// upper harmonics. Independent, slow drift keeps a sustained note moving.
function singingSource({ add, wire, control }) {
  add('onset', 'envelope.percussive', { attack: .001, decay: .18, decayCurve: -.27 }, {}, 'Pitch approach');
  wire('key', 'onset', 'trigger', 'gate');
  add('scoop', 'gain', {}, {}, 'Pitch scoop');
  wire('onset', 'scoop');
  control('scoop', -.027, range(-.06, 0), 'scoop', 'gain', 'Pitch scoop · ratio');
  add('drift', 'random.smooth', { frequency: 4.3, depth: .003 }, {}, 'Pitch drift');
  for (const id of ['bend', 'scoop', 'drift']) wire(id, 'pitch', 'b');

  const frames = [1.32, .94].map(tilt =>
    Array.from({ length: 32 }, (_, i) => Math.round(32767 / (i + 1) ** tilt)));
  add('folds', 'oscillator.wavetable', { amplitude: .79 }, { frames }, 'Vocal folds');
  wire('pitch', 'folds', 'frequency');
  add('tone', 'adsr.curved', { attack: .04, decay: .78, sustain: .25, decayCurve: -.28, release: .05 }, {}, 'Vowel colour');
  wire('key', 'tone', 'gate', 'gate');
  wire('tone', 'folds', 'position');
  // Air through the same tract as the pitched source, only while voiced.
  add('leak', 'gain', {}, {}, 'Breathy tone');
  wire('air', 'leak');
  control('air', .085, range(0, .35), 'leak', 'gain', 'Air');
  wire('leak', 'voiced');
}

// Both instruments can sing a vowel from an ordinary MIDI keyboard.
// A speech sequencer drives all five articulation inputs together.
function voice(b, warm = false) {
  const { add, wire, control } = b;
  add('key', 'note', {}, {}, 'Pitch and dynamics');
  add('bend', 'crossfade', { a: .968, b: 1.108 }, {}, 'Accent bend');
  add('pitch', 'multiply', {}, {}, 'Inflection');
  control('accent', .032 / .14, unit, 'bend', 'mix', 'Inflection / vibrato');
  wire('key', 'pitch', 'a', 'pitch');
  if (warm) singingSource(b);
  else {
    wire('bend', 'pitch', 'b');
    add('saw', 'oscillator', { amplitude: .65 }, { wave: 'saw' }, 'Glottal source');
    wire('pitch', 'saw', 'frequency');
  }
  add('voiced', 'gain', {}, {}, 'Vowel');
  wire(warm ? 'folds' : 'saw', 'voiced');
  control('voicing', 1, unit, 'voiced', 'gain', 'Voicing');
  add('air', 'noise', { amplitude: warm ? .88 : 1.05 }, {}, 'Air');
  add('aspirate', 'gain', {}, {}, 'Aspiration');
  wire('air', 'aspirate');
  control('breath', 0, unit, 'aspirate', 'gain', 'Breath');
  add('edge', 'dc.block', { cutoff: warm ? 380 : 540 }, {}, 'Glottal tilt');
  wire('voiced', 'edge'); wire('aspirate', 'edge');
  // Three parallel resonators via cyclic channel expansion.
  add('tract', 'filter.svf', { q: warm ? [4, 7, 9] : [4.6, 8, 10] }, { mode: 'bandpass' }, 'Vocal tract');
  wire('edge', 'tract');
  if (warm) {
    // Keep small, correlated changes in vowel shape independent of pitch.
    add('movement', 'random.smooth', { frequency: 2.8, depth: .018, offset: 1 }, {}, 'Vowel movement');
    add('shape', 'multiply', {}, {}, 'Moving formants');
    wire('movement', 'shape', 'b');
    wire('shape', 'tract', 'cutoff');
  }
  control('formants', [520, 910, 2440], hz(), warm ? 'shape' : 'tract', warm ? 'a' : 'cutoff', 'F1 · F2 · F3');
  add('weight', 'gain', { gain: warm ? [1, .86, .54] : [1, .7, .36] }, {}, 'Formant weights');
  wire('tract', 'weight');
  add('sum', 'channel.sum', {}, {}, 'Combine bands');
  wire('weight', 'sum');
  // Keep the melody audible even when the first formant sits between harmonics.
  add('fundamental', 'oscillator', { amplitude: warm ? .145 : .13 }, { wave: 'sine' }, 'Fundamental');
  wire('pitch', 'fundamental', 'frequency');
  add('body', 'gain', {}, {}, 'Voiced fundamental');
  wire('fundamental', 'body'); wire('control-voicing', 'body', 'gain');
  add('teeth', 'filter.svf', { cutoff: warm ? 5450 : 6270, q: 1.53 }, { mode: 'bandpass' }, 'Sibilants');
  wire('air', 'teeth');
  add('sibilance', 'gain', {}, {}, 'Fricatives');
  wire('teeth', 'sibilance');
  control('hiss', 0, unit, 'sibilance', 'gain', 'Hiss');
  add('radio', 'saturator', { drive: 3, trim: -3 }, {}, 'Soft saturation');
  wire('sum', 'radio'); wire('body', 'radio'); wire('sibilance', 'radio');
  if (warm) {
    add('env', 'adsr.curved', { attack: .009, attackCurve: -.45, decay: .68, decayCurve: -.2, sustain: .81, release: .03 }, {}, 'Breath pressure');
  } else add('env', 'adsr', { attack: .002, decay: .02, sustain: 1, release: .004 }, {}, 'De-click');
  wire('key', 'env', 'gate', 'gate');
  add('amp', 'gain', {}, {}, 'Vocal envelope');
  wire('radio', 'amp'); wire('env', 'amp', 'gain');
  add('touch', 'gain', {}, {}, 'Dynamics');
  wire('amp', 'touch'); wire('key', 'touch', 'gain', 'velocity');
  add('trim', 'gain', {}, {}, 'Output trim');
  // Leave headroom for eight simultaneous full-velocity keyboard notes.
  wire('touch', 'trim'); control('level', .17, level, 'trim', 'gain', 'Level');
  return b.finish('trim');
}

export const formantVoice = voice(preset('formant-voice', 'Formant voice',
  'Wire the six matching outputs of a speech sequencer here. Formants are F1, F2 and F3 in Hz. MIDI alone plays a sustained vowel.',
  ['instrument', 'voice', 'formant', 'speech', 'singing'], { voices: 8 }));
export const warmSinger = voice(preset('warm-singer', 'Warm singer',
  'Wire the six matching outputs of a speech sequencer here. The singer eases into pitch and softens over long vowels. Adjust Air for breathiness or bring Pitch scoop up to zero for a straight attack.',
  ['instrument', 'voice', 'formant', 'speech', 'singing'], { voices: 8 }), true);

export function daisyPattern() {
  return JSON.parse(fs.readFileSync(new URL('../../web/src/presets/daisy-bell.json', import.meta.url)));
}

function vocalPatch(song, patterns, clips) {
  const id = song.add('words', 'sequencer.speech', {
    patterns, slots: patterns.map(p => p.id), clips,
  }, {}, 'Speech', [40, 100]);
  const voice = song.insert('formant-voice', 'voice', [520, 100]);
  for (const port of ['midi', 'formants', 'voicing', 'breath', 'hiss', 'accent'])
    song.wire(id, voice, port, port);
  // Match Add speech. Keep solo words up front and limit the sum of chords.
  song.set(voice, 'level', .72);
  const limit = song.add('limit', 'limiter', {}, {}, 'Vocal limiter', [1000, 100]);
  song.wire(voice, limit, 'in', 'audio');
  song.output(limit, 'out', [1450, 100]);
  return snapshot(song.operations);
}

export function daisyExample() {
  const song = patch('Daisy Bell · A Bicycle Built for Two',
    'Harry Dacre, 1892. The chorus in 3/4. Open Speech to edit the shared words and the piano roll. Harmony joins in the last eight bars.', 120);
  const pattern = daisyPattern();
  return vocalPatch(song, [pattern], [{ id: 'chorus', pattern: pattern.id, beat: 0, length: pattern.length, loop: false }]);
}

export function speechExample() {
  const song = patch('Stroboholics · Speech', 'Edit the words in the speech sequencer. Try both phrases in Live.', 192);
  const name = JSON.parse(fs.readFileSync(new URL('../../web/src/presets/speech-pattern.json', import.meta.url)));
  const reply = { id: 'reply', name: 'Go live', length: 4, loop: true, syllables: [
    { text: 'Go', beat: 0, duration: .85, stress: 1 },
    { text: 'go', beat: 1, duration: .85, stress: .6 },
    { text: 'live', phonemes: 'L AY V', beat: 2, duration: 1.8, stress: .85 },
  ], notes: [
    { beat: 0, duration: .85, note: 50, velocity: 106 },
    { beat: 1, duration: .85, note: 48, velocity: 106 },
    { beat: 2, duration: 1.8, note: 45, velocity: 106 },
  ] };
  return vocalPatch(song, [name, reply], ['name', 'reply', 'name', 'reply'].map((pattern, i) =>
    ({ id: 'line-' + i, pattern, beat: 4 * i, length: 4, loop: false, transpose: i === 2 ? 3 : 0 })));
}
