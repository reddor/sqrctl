// Night Ferry • Positions are zero-based. Each Live row is eight bars.
import assert from 'node:assert/strict';

export const bpm = 120;
const chart = [
  ['Quayside',      'ffddffde'],
  ['Push off',      'ffdbfmde'],
  ['Channel',       'ffdbfmde'],
  ['Beacon',        'ffddaabx'],
  ['Night ferry',   'ffddaabx'],
  ['Return light',  'ffddagee'],
  ['Open water',    'ffdbfmde'],
  ['Suspended',     'ddbbffma'],
  ['Coming round',  'ddbbffux'],
  ['In the wake',   'ffdbfmde'],
  ['Night ferry II', 'ffddaabx'],
  ['Daybreak',      'ddabeefm'],
  ['Coast road',    'ffdbfmde'],
  ['Landfall',      'ffdeffff'],
];
export const sections = chart.map(([name], i) => ({ name, beat: i * 32, length: 32 }));
export const beats = 32 * sections.length;
export const rises = [[5, 7.84, 55], [14, 16, 52], [21, 24, 43], [27, 31.52, 86], [38, 40, 53],
  [45, 48, 62], [52, 55.47, 66], [61, 64, 42], [64.5, 71.4, 102], [77, 79.79, 74],
  [85, 88, 52], [93, 95.48, 72], [101, 104, 49], [106, 107.75, 43]];

// Bass, moving bass interval, short chord, string voicing, picking order.
// The descending F#–E–D line holds A and C# in the upper voices.
const chords = {
  f: [30, 7, [57, 61, 64, 68], [54, 61, 69, 76], [54, 61, 68, 69, 76]], // F#m9
  m: [28, 9, [57, 61, 64, 66], [52, 61, 66, 73], [52, 61, 66, 69, 73]], // F#m7/E
  d: [26, 7, [54, 57, 61, 64], [50, 57, 66, 73], [50, 61, 64, 69, 78]], // Dmaj9
  b: [35, 7, [54, 57, 61, 62], [54, 59, 69, 74], [54, 59, 62, 69, 73]], // Bm9
  a: [33, 7, [56, 59, 61, 64], [52, 59, 68, 73], [52, 61, 68, 71, 76]], // Amaj9
  g: [32, 8, [56, 59, 64, 66], [52, 59, 66, 76], [52, 59, 66, 68, 76]], // E/G#
  e: [28, 7, [56, 59, 61, 66], [52, 59, 68, 73], [52, 59, 66, 68, 73]], // E6/9
  u: [37, 7, [56, 59, 61, 66], [49, 56, 66, 71], [49, 59, 66, 68, 73]], // C#7sus4
  x: [37, 7, [53, 56, 59, 62], [49, 56, 65, 71], [53, 59, 62, 68, 73]], // C#7b9
};
const harmony = chart.map(([, sequence]) => sequence).join('');
const fixed = x => Math.round(x * 10000) / 10000;
const stop = new Map([[7, 3.52], [15, 3.75], [23, 3.5], [31, 2.98], [39, 3.75], [47, 3.5],
  [55, 2.5], [71, 2.65], [79, 3.46], [87, 3.75], [95, 2.86], [103, 3.75], [107, 3]]);
const end = bar => stop.get(bar) ?? 4;
const runs = bar => (bar >= 4 && bar < 56) || (bar >= 68 && bar < 108);
const chorus = bar => (bar >= 32 && bar < 48) || (bar >= 80 && bar < 96);
const swing = step => step / 4 + (step % 2 ? .032 : 0);

export function score() {
  const banks = {};
  function lane(id) {
    const bank = banks[id] = { slots: sections.map(() => null), patterns: [], clips: [] };
    return (bar, offset, note, velocity, duration = .095) => {
      const row = Math.floor(bar / 8), scene = sections[row], beat = fixed(4 * (bar % 8) + offset);
      assert(beat >= 0 && beat < 32 && Number.isInteger(note) && note >= 0 && note <= 127, id);
      assert(velocity >= 1 && velocity <= 127 && duration > 0, id);
      if (!bank.slots[row]) {
        const key = bank.slots[row] = 'row-' + (row + 1);
        bank.patterns.push({ id: key, name: scene.name, length: 32, loop: true, notes: [] });
        bank.clips.push({ id: key, pattern: key, beat: scene.beat, length: 32, loop: false });
      }
      const pattern = bank.patterns.find(p => p.id === bank.slots[row]);
      pattern.notes.push({ beat, note, velocity: Math.round(velocity), duration: fixed(Math.min(duration, 32 - beat)), channel: 0 });
    };
  }
  const kick = lane('kick'), snap = lane('snap'), clap = lane('clap'), open = lane('open');
  const tick = lane('tick'), sand = lane('sand'), wood = lane('wood'), tom = lane('tom');
  const bass = lane('bass'), stab = lane('stab'), pad = lane('pad'), arp = lane('arp');
  const keys = lane('keys'), lead = lane('lead'), vox = lane('vox'), horn = lane('horn');
  const wash = lane('wash'), wind = lane('wind');

  for (let bar = 0; bar < 108; bar++) {
    const i = bar % 8, peak = chorus(bar), limit = end(bar);
    const running = runs(bar), full = running && bar >= 8 && (bar < 68 || bar >= 72) && bar < 104;
    const busy = full && bar >= 16 && (bar < 48 || bar >= 72);
    const strength = bar < 8 ? .78 : bar < 16 ? .91 : bar >= 104 ? .85 : 1;
    // Kick stays locked. Hands are behind the beat and the first palm
    // transient straddles the grid. The last kick before a cut often drops out.
    for (let beat = 0; beat < limit; beat++) {
      if (running && !(beat === 3 && limit <= 3.52) && !(bar === 71 && beat === 2)) {
        kick(bar, beat, 30, strength * [122, 118, 120, 118][beat]);
      }
      if (beat % 2 && bar >= 6 && running && beat + .1 < limit) {
        const accent = (beat === 1 ? 1 : .947) * strength;
        snap(bar, beat + .009, 54, accent * (peak ? 111 : busy ? 98 : full ? 81 : 52));
        if (full || bar >= 69) {
          clap(bar, beat - .019, 38, accent * 53, .016);
          clap(bar, beat + .004, 39, accent * 68, .017);
          clap(bar, beat + .033, 40, accent * (peak ? 99 : 89));
        }
      }
      if (beat + .5 < limit && ((running && bar >= 6 && bar !== 68) || (bar >= 2 && bar < 4))) {
        const v = (bar < 8 ? .5 : full ? 1 : .65) * [97, 108, 93, 103][beat];
        open(bar, beat + .505, [68, 69, 68, 70][beat], v + (i % 3) * 2, busy ? [.29, .41, .255, .36][beat] : .166);
      }
    }
    if (full || (bar >= 4 && bar < 8) || (bar >= 64 && bar < 71) || bar >= 104) {
      for (const step of (busy ? [0, 3, 5, 7, 8, 11, 13, 15] : [0, 3, 7, 8, 11, 15])) {
        if (swing(step) >= limit || (i % 2 && step === 3) || (!busy && i % 2 && step === 11)) continue;
        const v = [73, 0, 0, 58, 0, 47, 0, 87, 64, 0, 0, 54, 0, 51, 0, 76][step];
        tick(bar, swing(step) + (step % 2 ? .008 : .002), 42, v * (full ? 1 : .66) + i % 4);
      }
    }
    if (busy || (bar >= 12 && bar < 16) || (bar >= 52 && bar < 56) || (bar >= 64 && bar < 71)) {
      for (let step = 0; step < 16; step++) {
        if (swing(step) >= limit || step % 4 === 2 || (step % 4 === 0 && !peak)) continue;
        const v = [35, 76, 0, 48, 39, 92, 0, 56, 31, 72, 0, 58, 42, 94, 0, 51][step];
        sand(bar, swing(step) + .002, 44, (v + (step + i * 3) % 9) * (busy ? 1 : .64), step % 4 === 1 ? .148 : .095);
      }
    }
    if ((full || bar < 8 || (bar >= 60 && bar <= 67)) && ![3, 7].includes(i)) {
      const pattern = [[3, 11], [7, 13], [3, 6, 15], [], [5, 11], [7, 9, 14], [3, 13], []][i];
      for (const step of pattern) wood(bar, swing(step) + .012, step % 3 ? 73 : 78, (full ? 73 : 51) - step % 5 * 5);
    }
    if (full && !peak && i % 2 === 1 && limit === 4) {
      tom(bar, .789, 52, 56);
      tom(bar, 2.537, 47, i === 1 ? 83 : 64);
      if (i === 5) tom(bar, 2.806, 54, 57);
    }
    if (running && i % 4 === 3) {
      const fill = i === 7 ? [[6, 57, 63], [9, 54, 85], [11, 49, 96], [14, 42, 112]] : [[11, 54, 60], [14, 49, 84], [15, 47, 67]];
      for (const [step, pitch, v] of fill) if (swing(step) < limit) tom(bar, swing(step) + .007, pitch, v);
    }
    if (busy && [2, 5].includes(i)) snap(bar, i === 2 ? 3.782 : 1.777, 54, 39);
  }
  // A soft snare roll accelerates through the last two bars of the bridge.
  for (const [bar, steps] of [[30, 4], [31, 8], [54, 4], [69, 4], [70, 8], [71, 16], [78, 4], [79, 8], [95, 8]]) {
    for (let j = 0; j < steps; j++) {
      const at = (j + (steps === 4 ? .5 : 0)) * 4 / steps;
      if (at >= end(bar) || Math.abs(at - 1) < .12 || Math.abs(at - 3) < .12) continue;
      snap(bar, at, 55 + Math.floor(4 * j / steps), 32 + j * (bar === 71 ? 85 : 51) / steps, .056);
    }
  }

  // Bass tuples are sixteenth, semitone offset (p = chord tone) and gate in
  // sixteenths. The holes on 2 and 4 leave the backbeat and sub separate.
  const riffs = [
    [[0, 0, 2.95], [3, 12, .68], [6, 0, 1.77], [9, 0, 1.43], [11, 'p', .68], [14, 0, 1.56]],
    [[0, 0, 1.34], [2, 0, 1.58], [6, 0, 2.29], [10, 12, .84], [11, 'p', .73], [14, 0, 1.64]],
    [[0, 0, 2.67], [5, 'p', .73], [6, 0, 1.78], [9, 0, 1.64], [12, 12, 1.43], [14, 'p', 1.36]],
    [[0, 0, 2.64], [3, 12, .65], [6, 0, 1.67], [10, 'p', 1.68], [13, 0, 1.36], [15, 'n', .63]],
    [[0, 0, 3.46], [6, 0, 1.67], [9, 0, 2.26], [14, 0, 1.69]],
    [[0, 0, 1.56], [2, 0, 1.58], [5, 'p', .62], [6, 12, 1.21], [9, 0, 1.32], [11, 12, .71], [14, 0, 1.65]],
  ];
  const chops = [
    [[2, .43, 95], [7, .23, 68], [11, .26, 88]],
    [[3, .19, 84], [6, .54, 103], [14, .26, 73]],
    [[2, .27, 102], [5, .15, 64], [10, .45, 91], [15, .12, 52]],
    [[3, .19, 79], [6, .34, 96], [11, .26, 92]],
  ];
  for (const [bar, symbol] of [...harmony].entries()) {
    const [root, fifth, chord, strings, pick] = chords[symbol];
    const i = bar % 8, peak = chorus(bar), limit = end(bar);
    const next = chords[harmony[bar + 1] ?? 'f'][0];
    if (runs(bar) && bar >= 8) {
      const sparse = bar < 12 || bar >= 104 || (bar >= 68 && bar < 72);
      const variant = sparse ? 4 : [0, 1, 0, 3, 0, 2, 1, 3][i];
      const riff = bar >= 72 && bar < 104 && [0, 4].includes(i) ? riffs[5] : riffs[variant];
      for (const [step, semis, length] of riff) {
        const at = swing(step);
        if (at + .095 > limit) continue;
        const note = semis === 'n' ? next - 1 : root + (semis === 'p' ? fifth : semis);
        const vel = semis === 0 ? (step ? 114 : 121) : semis === 'p' ? 87 : 91;
        bass(bar, at, note, vel * (sparse ? .87 : 1) - step % 4, Math.min(length / 4, limit - at - .027));
      }
    } else if (bar >= 56 && bar < 68 && bar % 2 === 0) {
      bass(bar, .06, root, bar < 64 ? 57 : 73, 6.35);
    }
    if ((runs(bar) && bar < 106) || (bar >= 65 && bar < 68)) {
      const light = bar < 12 || bar >= 104 || (bar >= 64 && bar < 72);
      const phrase = light ? [[2, .67, 63], [11, .28, 54]] : peak ? [[2, .35, 83], [i % 2 ? 14 : 11, .241, 72]] : chops[i % 4];
      for (const [step, len, v] of phrase) {
        const at = swing(step) + .012;
        if (at + .09 > limit) continue;
        const voicing = i % 4 === 1 && step >= 10 ? [...chord.slice(1), chord[0] + 12] : chord;
        voicing.forEach((note, j) => stab(bar, at + .005 * j, note, v * [.94, .79, .84, 1][j], Math.min(len, limit - at - .03)));
      }
    }
    const padRest = (bar >= 12 && bar < 20) || (bar >= 48 && bar < 52) || (bar >= 72 && bar < 76) || (bar >= 100 && bar < 104);
    if (!padRest && (i % 2 === 0 || harmony[bar - 1] !== symbol)) {
      const tie = i % 2 === 0 && harmony[bar + 1] === symbol;
      const strength = peak ? 87 : bar < 8 || (bar >= 56 && bar < 72) || bar >= 108 ? 80 : 56;
      const length = (tie ? 4 + end(bar + 1) : limit) - (bar === 110 ? 1.25 : .38);
      strings.forEach((n, j) => pad(bar, .02 * j, n, strength * [.89, .78, 1, .62][j], length));
    }
    if ((bar >= 2 && bar < 8) || (bar >= 24 && bar < 56) || (bar >= 63 && bar < 72) || (bar >= 76 && bar < 106)) {
      const fast = (bar >= 28 && bar < 32) || (bar >= 48 && bar < 56) || (bar >= 68 && bar < 72) || (bar >= 88 && bar < 104);
      const pattern = i % 2 ? [0, 1, 2, 4, 1, 2, 3, 2, 0, 1, 3, 4, 1, 3, 2, 1] : [0, 1, 2, 3, 1, 2, 4, 1, 0, 2, 3, 1, 4, 2, 1, 2];
      for (let step = 0; step < 16; step++) {
        const at = step / 4 + (step % 2 ? .018 : 0);
        if (at >= limit || (!fast && ![0, 3, 6, 8, 11, 14].includes(step))) continue;
        const strong = [0, 3, 6, 8, 11, 14].includes(step);
        const v = (strong ? 98 : 65) * (bar < 8 ? .59 : peak ? .74 : 1);
        arp(bar, at, pick[pattern[step]], v - step % 3 * 5, strong ? .183 : .127);
      }
    }
  }

  // The head is a falling E–C#–B that springs back onto C# on beat three.
  // Each phrase leaves a hole for the short vowel replies.
  function phrase(play, bar, notes, scale = 1, transpose = 0) {
    for (const [step, pitch, length, velocity] of notes) {
      play(bar, swing(step) + .008, pitch + transpose, scale * velocity, length);
    }
  }
  const head = [[2, 76, .52, 113], [5, 73, .33, 99], [7, 71, .17, 83], [8, 73, 1.36, 111]];
  const lift = [[1, 76, .31, 92], [3, 78, 1.02, 115], [8, 76, .37, 89], [10, 73, .78, 101]];
  const answer = [[2, 69, .39, 101], [5, 68, .18, 83], [6, 66, 1.03, 107], [12, 69, .3, 83], [14, 71, .36, 91]];
  const tail = [[0, 73, 1.32, 113], [7, 71, .35, 96], [10, 68, .63, 91]];
  // Introduce the tune on tines an octave down. Roll the low chords by hand.
  for (const [bar, notes, scale] of [[0, head, .93], [2, lift, .88], [5, answer, .74], [7, tail, .79],
    [16, head, .83], [20, head, .81], [22, answer, .82], [56, head, 1], [58, lift, .95],
    [60, head, .97], [62, answer, .9], [96, head, .85], [100, lift, .81], [108, head, .88]]) {
    phrase(keys, bar, notes, scale, -12);
  }
  for (const [bar, at, pitches, v, length] of [
    [0, .003, [42, 49, 57], 71, 3.63], [1, 2.26, [52, 57, 61], 62, 1.44],
    [2, .024, [38, 45, 54], 74, 4.51], [3, 1.79, [57, 64, 69], 61, 1.78],
    [8, .03, [54, 57, 64], 63, 1.34], [10, 2.03, [54, 61, 64], 59, 1.13],
    [12, .02, [54, 57, 64], 68, 1.55], [14, 1.54, [57, 61, 64], 64, 1.63],
    [56, .001, [38, 45, 54, 57], 81, 5.57], [57, 2.42, [57, 64, 69], 65, 1.42],
    [58, .007, [35, 42, 50, 57], 77, 5.39], [59, 1.81, [54, 61, 69], 71, 1.92],
    [60, .017, [42, 49, 57], 82, 6.72], [62, .006, [40, 49, 52], 72, 3.07],
    [63, .026, [45, 52, 59, 61], 78, 3.4], [64, .008, [50, 57, 61, 66], 68, 5.41],
    [66, .007, [47, 54, 61, 69], 68, 4.28], [70, .03, [49, 59, 66], 68, 3.6],
    [71, .03, [49, 59, 65], 76, 1.83], [104, .02, [54, 57, 64], 66, 3.13],
    [106, .02, [50, 54, 61, 64], 63, 2.73], [107, .17, [52, 59, 66], 59, 2.07],
    [108, .002, [42, 49, 57], 74, 5.21], [110, .017, [42, 52, 57, 61, 68], 59, 5.7],
  ]) pitches.forEach((note, j) => keys(bar, at + j * .035, note, v - j * 3, length - j * .043));
  for (const [bar, melody] of [
    [9, [[7, 69, .36, 71], [10, 68, .64, 78], [14, 64, .35, 73]]],
    [11, [[2, 66, .46, 83], [5, 61, .61, 71]]],
    [13, [[3, 64, .47, 78], [6, 61, .83, 91], [11, 59, .27, 69]]],
    [15, [[1, 61, .69, 81], [6, 59, .39, 71], [9, 56, .65, 75]]],
    [18, [[2, 69, .62, 79], [7, 73, .41, 83], [10, 76, .54, 76]]],
    [49, [[7, 73, .29, 68], [10, 71, .49, 73]]], [53, [[7, 69, .29, 76], [10, 66, .63, 74]]],
    [57, [[4, 76, .43, 76], [7, 73, .66, 81]]], [61, [[5, 71, .38, 74], [7, 73, .67, 83]]],
    [65, [[1, 73, .72, 79], [6, 69, .76, 84], [11, 66, .61, 74]]],
    [67, [[3, 73, .44, 71], [6, 74, .8, 81], [11, 73, .74, 78]]],
    [102, [[2, 69, .74, 81], [7, 66, .29, 77], [10, 64, .6, 80]]],
    [109, [[3, 59, .51, 65], [6, 57, .81, 73], [11, 54, .52, 69]]],
    [110, [[6, 73, 3.4, 59]]],
  ]) phrase(keys, bar, melody);

  for (const bar of [24, 28, 64, 68]) phrase(lead, bar, head.slice(0, bar === 68 ? 4 : 2), .73);
  for (const bar of [32, 40, 80]) {
    phrase(lead, bar, head);
    phrase(lead, bar + 1, [[7, 69, .34, 86], [10, 68, .63, 93], [14, 66, .35, 82]]);
    phrase(lead, bar + 2, lift);
    phrase(lead, bar + 3, bar === 40 ? [[3, 69, .7, 104], [8, 73, .25, 82], [10, 76, 1.04, 100]] :
      [[3, 71, .36, 92], [6, 69, 1.28, 101]]);
    phrase(lead, bar + 4, bar === 80 ? [[2, 81, .58, 106], [5, 80, .35, 94], [7, 76, .18, 85], [8, 73, 1.37, 108]] : head);
    phrase(lead, bar + 5, [[5, 71, .31, 83], [7, 73, .56, 95], [11, 76, .8, 105]]);
    if (bar === 40) {
      phrase(lead, 46, [[1, 78, .77, 108], [6, 76, .88, 96], [11, 71, .56, 93]]);
      phrase(lead, 47, [[0, 68, .8, 98], [5, 71, .45, 101], [8, 76, .42, 94]]);
    } else {
      phrase(lead, bar + 6, answer);
      phrase(lead, bar + 7, [[0, 73, .94, 108], [5, 71, .36, 97], [8, 68, .64, 93], [12, 65, .49, 91]]);
    }
  }
  // Reharmonize the last eight, reaching A5 over D and resolving down to F#.
  for (const [bar, melody] of [
    [70, [[0, 71, .85, 89], [6, 73, .79, 94]]], [71, [[0, 68, .81, 92], [5, 65, .73, 96]]],
    [77, [[7, 69, .37, 75], [10, 73, .63, 93]]], [79, [[2, 71, .67, 88], [7, 73, .81, 97]]],
    [88, lift], [89, [[1, 81, 1.61, 111], [9, 78, .49, 94], [12, 76, .63, 96]]],
    [90, head], [91, [[1, 74, .69, 106], [6, 73, .58, 98], [10, 71, .91, 94]]],
    [92, [[2, 68, .52, 98], [5, 71, .37, 89], [7, 73, .18, 82], [8, 76, 1.49, 109]]],
    [93, [[5, 73, .39, 93], [7, 71, .36, 83], [10, 68, .78, 91]]],
    [94, [[0, 69, .78, 103], [5, 68, .39, 92], [8, 66, 2.98, 109]]],
    [95, [[7, 61, .59, 77]]],
  ]) phrase(lead, bar, melody);

  const cut = [[3, 61, .24, 96], [6, 64, .43, 112], [10, 61, .17, 81], [11, 59, .33, 89]];
  const reply = [[2, 57, .58, 112], [7, 59, .21, 86], [10, 61, .47, 98]];
  for (const bar of [17, 21, 25, 29, 48, 52, 72, 73, 76, 97, 101]) phrase(vox, bar, cut, bar >= 72 && bar < 76 ? 1 : .86);
  for (const bar of [19, 27, 50, 54, 74, 78, 99]) phrase(vox, bar, reply);
  for (const bar of [33, 37, 41, 45, 81, 85, 93]) phrase(vox, bar, [[1, 61, .31, 88], [3, 64, .34, 72]]);
  for (const bar of [11, 23, 35, 43, 59, 67, 75, 83, 91]) phrase(vox, bar, [[12, 54, .39, 91], [14, 57, .23, 78]], .84);
  for (const [bar, n, v, length] of [[0, 42, 69, 6.7], [2, 50, 49, 4.8], [6, 45, 56, 4.73],
    [24, 42, 73, 6.3], [26, 50, 64, 4.9], [30, 47, 74, 3], [31, 49, 75, 1.54], [40, 54, 62, 5.7],
    [52, 42, 62, 3.4], [54, 50, 68, 3.6], [56, 50, 69, 6.6], [58, 47, 58, 5.9], [60, 42, 63, 6.31],
    [64, 50, 79, 6.72], [66, 47, 86, 5.65], [68, 54, 83, 6.53], [70, 49, 89, 4.45],
    [80, 42, 66, 6.24], [88, 50, 75, 5.68], [92, 52, 74, 6.21], [94, 54, 79, 4.61],
    [104, 42, 58, 5.77], [108, 42, 68, 6.3], [110, 49, 47, 4.6]]) {
    horn(bar, .093, n, v, length);
    if ([0, 24, 56, 64, 80, 88, 108].includes(bar)) horn(bar, .28, n + 7, v * .55, length - .41);
  }
  for (const [a, b, v] of rises) wind(Math.floor(a), (a % 1) * 4, 62, v, (b - a) * 4);
  for (const [bar, v] of [[0, 33], [4, 38], [8, 66], [16, 84], [24, 61], [32, 102], [40, 74], [48, 63],
    [56, 87], [64, 49], [68, 51], [72, 101], [80, 97], [88, 84], [96, 78], [104, 55], [108, 46]]) wash(bar, 0, 49, v);

  for (const [id, bank] of Object.entries(banks)) {
    bank.patterns.sort((a, b) => bank.slots.indexOf(a.id) - bank.slots.indexOf(b.id));
    bank.clips.sort((a, b) => a.beat - b.beat);
    assert(bank.patterns.flatMap(p => p.notes).length <= 1024, id);
    for (const p of bank.patterns) {
      p.notes.sort((a, b) => a.beat - b.beat || a.note - b.note);
      const release = new Map();
      for (const { note, beat, duration } of p.notes) {
        assert((release.get(note) ?? 0) <= beat, `${id} / ${p.name} overlaps ${note} at ${beat}`);
        release.set(note, fixed(beat + duration));
      }
    }
  }
  return banks;
}
