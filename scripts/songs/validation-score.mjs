import assert from 'node:assert/strict';

export const bpm = 130;
export const scenes = [
  'Prompt me', 'Validation', 'His turn', 'Overdrive', 'Cross talk', 'Again',
  'Full scale', 'Trade places', 'Feedback', 'Do you love me?', 'Last pass', 'Together', 'Sign off',
];
export const beats = scenes.length * 32;
export const lifts = [[2, 4], [6, 7], [14, 16], [22, 24], [30, 32], [40, 47], [62, 64], [70, 72], [76, 79], [86, 88]];
const round = x => Math.round(x * 10000) / 10000;

// Beat, duration, spelling, phones, pitch offset, stress and articulation.
// The short Y speeds up the transition from the nasal M to the EE vowel.
const prompt = [[0, .7, 'Prompt', 'P ER AA M P T', 0, .96, .42], [.76, .58, 'me', 'M Y IY', -2, .78, .42]];
const then = [[2, .38, 'and', 'AE N', -2, .54, .26], [2.4, .45, 'then', 'DH EH N', 0, .68, .38],
  [2.88, .66, 'just', 'JH AH S T', -2, .82, .39]];
const train = [[0, .72, 'Train', 'T R EY N', 0, 1, .45], [.79, .49, 'me', 'M Y IY', -2, .77, .42]];
const till = [[1.52, .43, 'Till', 'T IH L', -2, .67, .4], [1.95, .4, 'I', 'AY', 0, .58, .34],
  [2.35, .43, 'can', 'K AE N', -2, .64, .29], [2.78, .48, 'get', 'G EH T', 0, .88, .46],
  [3.26, .63, 'my', 'M AY', 2, .81, .45]];
const title = [[0, .51, 'Val', 'V AE', 0, .91, .69], [.51, .42, '-i', 'L IH', -2, .56, .31],
  [.93, .82, '-da', 'D EY', 2, 1, .57], [1.75, .64, '-tion', 'SH AH N', -2, .71, .5]];
const question = [[0, .45, 'Do', 'D UW', -2, .75, .41], [.45, .49, 'you', 'Y UW', -2, .68, .38],
  [1, .81, 'love', 'L AH V', 0, .97, .55], [1.9, .75, 'me?', 'M Y IY', 3, .81, .43]];
const reply = [[0, .46, 'I', 'AY', 0, .7, .45], [.46, .51, 'was', 'W AH Z', 0, .72, .46],
  [1, .84, 'trained', 'T R EY N D', -2, 1, .48], [1.9, .71, 'to.', 'T UW', -5, .76, .52]];

function lyrics(f, m) {
  // Pass the last word to the other voice on the fourth bar.
  function hook(bar, a, b, answer = true) {
    a(bar, [...prompt, ...then]);
    a(bar + 1, [...train, ...till]);
    a(bar + 2, title);
    if (answer) b(bar + 3, title);
  }
  hook(4, f, m);
  m(12, title); f(13, title); m(14, title); f(15, title);
  hook(16, m, f); hook(20, f, m);
  f(30, prompt); m(31, train);
  for (const [bar, a, b] of [[32, f, m], [36, m, f], [56, m, f], [60, f, m]]) {
    a(bar, prompt); b(bar, then);
    b(bar + 1, train); a(bar + 1, till);
    b(bar + 2, title); a(bar + 3, title);
  }
  for (let bar = 40; bar < 44; bar++) (bar % 2 ? m : f)(bar, title);
  // Tighten each "Val-i" as the roll climbs. These are still speech notes.
  for (let i = 0; i < 6; i++) (i % 2 ? m : f)(44 + i / 2, title.slice(0, 2), 1 - i * .055, i - 2);
  f(47, title); m(47, title);
  m(52, title); f(54, title);
  f(68, prompt); m(69, train); f(70, prompt); m(70.5, train);
  f(73, question); m(75, reply);
  hook(76, f, m, false); m(78, title, 1, 0, .8);
  m(79, [title[0]]); f(79.25, [title[0]]);
  for (let bar = 84; bar < 88; bar++) (bar % 2 ? f : m)(bar, title, bar % 2 ? .92 : 1);
  hook(88, m, f); hook(92, f, m);
  m(92, prompt, 1, 0, .7); m(93, train, 1, 0, .7); m(94, title, 1, 0, .7);
  f(100, prompt); m(101, train); f(102, title, 1.12); m(102, title, 1.12, 0, .82);
}

// The long notes cross the kick so its sidechain shapes the start of the riff.
// Each row is a sixteenth, semitone offset, length in sixteenths and velocity.
const riff = {
  a: [[0, 0, 5.6, 122], [6, 0, 1.65, 110], [8, 3, 3.65, 120], [12, 0, 2.6, 116], [15, -2, .8, 96]],
  b: [[0, 0, 5.6, 122], [6, 0, 1.6, 110], [9, -2, 2.75, 120], [12, -5, 3.65, 117]],
  c: [[0, 0, 5.6, 122], [6, 0, 1.65, 110], [8, 3, 3.6, 120], [12, 5, 1.8, 114], [14, 3, 1.65, 108]],
  d: [[0, 0, 3.6, 122], [4, -2, 3.5, 117], [8, -5, 5.6, 120], [14, -2, 1.7, 105]],
  e: [[0, 0, 7.6, 122], [9, 0, 2.6, 109], [12, 0, 3.6, 117]],
  f: [[0, 0, 3.6, 122], [6, 0, 1.65, 110], [8, 0, 3.65, 120]],
  g: [[0, -4, 5.6, 122], [6, -4, 1.65, 110], [8, 3, 3.65, 120], [12, 0, 3.6, 116]],
  h: [[0, -2, 5.6, 122], [6, -2, 1.65, 110], [8, 5, 2.64, 120], [11, 3, 2.57, 110], [14, 2, 1.6, 117]],
  i: [[0, 0, 7.6, 122]],
};
const bassline = [
  'abcf..i.', 'abacadcf', 'efabefcf', 'abacghaf', '....eiei', 'eeeefff.',
  'abacghad', 'efacefbf', 'ghacghdf', '....eii.', 'abacabcd', 'abcfghaf', 'abaei...',
].join('');

function synths(grind, sub, answer) {
  assert.equal(bassline.length, beats / 4);
  for (const [bar, code] of [...bassline].entries()) {
    const thin = (bar >= 36 && bar < 47) || (bar >= 76 && bar < 79);
    for (const [step, delta, length, velocity] of riff[code] ?? []) {
      grind(bar, step / 4, 35 + delta, velocity, length / 4);
      if (!thin && bar !== 6) sub(bar, step / 4, 35 + delta, velocity, length / 4);
    }
    // Octave punctuation, then a short high response at the end of each run.
    if ([10, 24, 26, 28, 48, 50, 52, 54, 64, 66, 68, 80, 82, 84, 90, 92].includes(bar)) {
      const root = code === 'g' ? -4 : 0;
      answer(bar, 1.5, 59 + root, 101, .31);
      answer(bar, 2.5, 62, 105, .41);
      answer(bar + 1, .5, 59, 96, .63);
      answer(bar + 1, 2.25, 57, 109, .56);
      answer(bar + 1, 3.5, 54, 99, .32);
    }
  }
}

function drums(kick, clap, hat, tick, snare, cymbal, lift) {
  const stops = new Map([[3, 3], [6, 2], [7, 0], [15, 3], [23, 3], [31, 2], [46, 2], [47, 0],
    [63, 3], [71, 2], [78, 2], [79, 0], [87, 3], [95, 2], [99, 3], [100, 1]]);
  for (let bar = 0; bar <= 100; bar++) {
    if ((bar >= 32 && bar < 40) || (bar >= 72 && bar < 76)) continue;
    const count = stops.get(bar) ?? 4;
    const building = (bar >= 40 && bar < 47) || (bar >= 76 && bar < 79);
    const open = !building && bar >= 8 && bar < 100;
    for (let beat = 0; beat < count; beat++) {
      kick(bar, beat, 36, building ? 82 + (bar % 8) * 5 : [126, 120, 124, 120][beat]);
      if (beat % 2 && bar >= 2 && bar < 99)
        clap(bar, beat + .009, 39, beat === 1 ? 109 : 118);
      if (open || bar < 4 || building)
        hat(bar, beat + .5, 46, [96, 106, 93, 112][beat], open ? .34 : .09);
      if (open && bar < 96 && (bar % 8 >= 4 || [3, 6, 8, 10].includes(Math.floor(bar / 8)))) {
        tick(bar, beat + .266, 42, [76, 54, 67, 55][beat]);
        tick(bar, beat + .767, 42, [49, 79, 48, 80][beat]);
      }
      if ([28, 29, 52, 53, 54, 55, 66, 67, 82, 83, 92, 93, 94].includes(bar))
        cymbal(bar, beat, 81, beat % 2 ? 52 : 70, .29);
    }
    if ([11, 19, 27, 51, 59, 67, 83, 91, 97].includes(bar)) {
      kick(bar, 3.5, 36, 97);
      clap(bar, 3.752, 39, 68);
    }
  }
  for (const bar of [8, 16, 24, 32, 48, 56, 64, 72, 80, 88, 96]) cymbal(bar, 0, 71, 119, 2.7);
  for (const [start, end] of lifts) {
    lift(start, 0, 60, end - start > 2 ? 98 : 82, (end - start) * 4 - .08);
    if (end === 7 || end === 4) continue;
    for (let step = end === 47 ? -64 : end === 79 ? -32 : -12; step < 0; step++) {
      const spacing = step < -32 ? 4 : step < -8 ? 2 : 1;
      if (step % spacing) continue;
      const at = end * 4 + step / 4;
      snare(Math.floor(at / 4), at % 4, 49 + Math.floor(step / 8), 104 + step * .9 - (step % 2 ? 16 : 0));
    }
  }
}

// One eight-bar row per scene in Live. Repeated parts share their pattern.
export function score() {
  const lanes = {};
  function lane(id, pitch) {
    const rows = lanes[id] = scenes.map(() => pitch ? { notes: [], syllables: [], mode: 'speak' } : { notes: [] });
    const play = (bar, offset, note, velocity, duration = .11) => {
      const row = rows[Math.floor(bar / 8)], beat = round((bar % 8) * 4 + offset);
      assert(beat >= 0 && duration > 0 && beat + duration <= 32.00001, id);
      row.notes.push({ beat, duration: round(duration), note, velocity: Math.round(velocity), channel: 0 });
      return row;
    };
    if (!pitch) return play;
    return (bar, words, durationScale = 1, shift = 0, level = 1) => {
      for (const [at, len, word, phonemes, delta, stress, articulation] of words) {
        const row = play(bar, at * durationScale, pitch + delta + shift, level * (89 + stress * 30), len * durationScale);
        const { beat, duration } = row.notes.at(-1);
        const join = word.startsWith('-');
        row.syllables.push({ beat, duration, text: join ? word.slice(1) : word, phonemes, stress, articulation, ...(join && { join }) });
      }
    };
  }
  lyrics(lane('female', 57), lane('male', 44));
  synths(lane('grind'), lane('sub'), lane('answer'));
  drums(lane('kick'), lane('clap'), lane('hat'), lane('tick'), lane('snare'), lane('cymbal'), lane('lift'));
  const banks = {};
  for (const [id, rows] of Object.entries(lanes)) {
    const patterns = [], clips = [], slots = [], seen = new Map();
    banks[id] = { patterns, clips, slots };
    for (const [i, row] of rows.entries()) {
      if (!row.notes.length) { slots.push(null); continue; }
      row.notes.sort((a, b) => a.beat - b.beat);
      row.syllables?.sort((a, b) => a.beat - b.beat);
      const key = JSON.stringify(row), clip = 'scene-' + (i + 1);
      if (!seen.has(key)) {
        patterns.push({ id: clip, name: scenes[i], length: 32, loop: true, ...row });
        seen.set(key, clip);
      }
      slots.push(seen.get(key));
      clips.push({ id: clip, pattern: seen.get(key), beat: i * 32, length: 32, offset: 0, loop: false });
    }
  }
  return banks;
}
