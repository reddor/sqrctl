// Someone Else Is Here. Bar and beat positions in the score start at zero.
import assert from 'node:assert/strict';

export const bpm = 108, beats = 88 * 4;
const cues = [
  [0, 'Empty office'], [9, 'A second cursor'], [18, 'The call light'],
  [24, 'Downstairs'], [32, 'Counting floors'], [40, 'A face in the glass'],
  [47, 'The doors part'], [54, 'Someone else is here'], [62, 'Hold your breath'], [66, 'No exit'],
  [74, 'All the lights'], [80, 'Still logged in'],
];
export const sections = cues.map(([bar, name], i) => ({
  name, beat: bar * 4, length: (cues[i + 1]?.[0] ?? beats / 4) * 4 - bar * 4,
}));

// Bass note, five arpeggio degrees, and the divisi voicing. Nearly a minute
// passes before the bass leaves E. Upper notes change the meaning of the pedal.
const chords = {
  em:  [28, [52, 59, 64, 66, 67], [55, 59, 66, 76]],
  cE:  [28, [52, 60, 64, 67, 71], [55, 60, 67, 71]],
  fE:  [28, [52, 59, 65, 69, 72], [53, 59, 65, 69]],
  bE:  [28, [52, 59, 63, 66, 69], [54, 59, 63, 69]],
  cm7: [36, [48, 55, 59, 64, 66], [52, 59, 66, 67]],
  am:  [33, [45, 52, 60, 64, 71], [52, 59, 60, 67]],
  b7:  [35, [47, 54, 57, 63, 66], [51, 57, 63, 66]],
  bs:  [35, [47, 54, 59, 64, 66], [54, 59, 64, 69]],
  gs:  [31, [47, 55, 59, 62, 69], [50, 57, 59, 67]],
  fs:  [30, [45, 54, 60, 64, 69], [52, 57, 60, 66]],
  tr:  [28, [52, 58, 64, 67, 70], [52, 58, 64, 67]],
  end: [28, [52, 59, 64, 65, 71], [52, 59, 65, 71]],
};
const changes = [
  [0, 'em'], [4, 'cE'], [7, 'em'], [9, 'em'], [12, 'cE'], [15, 'bE'], [17, 'em'],
  [18, 'cE'], [20, 'fE'], [22, 'bE'], [24, 'em'], [28, 'cm7'], [30, 'am'],
  [32, 'em'], [34, 'gs'], [36, 'cm7'], [37, 'am'], [38, 'bs'], [39, 'b7'],
  [40, 'cm7'], [43, 'am'], [45, 'em'], [47, 'fs'], [49, 'am'], [51, 'bs'], [52, 'b7'], [53, 'bE'],
  [54, 'em'], [58, 'cm7'], [60, 'am'], [62, 'em'], [64, 'bE'], [65, 'fE'],
  [66, 'cm7'], [68, 'gs'], [70, 'am'], [72, 'bs'], [73, 'b7'],
  [74, 'em'], [75, 'cE'], [76, 'fE'], [77, 'em'], [78, 'tr'], [79, 'bE'],
  [80, 'em'], [83, 'cE'], [85, 'end'],
];
const harmony = Array.from({ length: beats / 4 }, (_, bar) => chords[changes.findLast(([start]) => bar >= start)[1]]);
const fixed = v => Math.round(v * 10000) / 10000;
const running = bar => (bar >= 24 && bar < 40) || (bar >= 54 && bar < 80);

export function score() {
  const banks = {};
  function lane(id) {
    const slots = sections.map(() => null), patterns = [], clips = [];
    banks[id] = { slots, patterns, clips };
    return (bar, beat, note, velocity, duration) => {
      const t = fixed(bar * 4 + beat);
      const index = sections.findLastIndex(section => section.beat <= t);
      const scene = sections[index], at = fixed(t - scene.beat);
      if (!slots[index]) {
        const key = 'cue-' + (index + 1);
        slots[index] = key;
        patterns.push({ id: key, name: scene.name, length: scene.length, loop: true, notes: [] });
        clips.push({ id: key, pattern: key, beat: scene.beat, length: scene.length, offset: 0, loop: false });
      }
      const pattern = patterns.find(p => p.id === slots[index]);
      const gate = fixed(Math.min(duration, scene.length - at));
      assert(gate > 0 && velocity >= 1 && velocity <= 127 && Number.isInteger(note) && note >= 0 && note <= 127, id);
      pattern.notes.push({ beat: at, note, velocity: Math.round(velocity), duration: gate, channel: 0 });
    };
  }
  const lamp = lane('lamp'), copy = lane('copy'), felt = lane('felt'), negative = lane('negative');
  const earth = lane('earth'), motor = lane('motor'), bow = lane('bow'), screen = lane('screen');
  const foot = lane('foot'), strike = lane('strike'), steam = lane('steam'), links = lane('links');
  const room = lane('room'), cable = lane('cable'), alarm = lane('alarm'), slab = lane('slab');

  // Never reset either counter on a downbeat. When the main figure doubles
  // its rate, the same pitches move to different accents against the kick.
  let phase = 0;
  for (let bar = 0; bar < 88; bar++) {
    const [root, arp] = harmony[bar];
    const fast = (bar >= 18 && bar < 40) || (bar >= 50 && bar < 80);
    const backwards = (bar >= 47 && bar < 54) || (bar >= 62 && bar < 66);
    const steps = fast ? 16 : 8;
    const strength = bar < 4 ? 72 : bar < 9 ? 78 : bar < 18 ? 89 : bar < 24 ? 97 :
      bar < 32 ? 100 : bar < 40 ? 106 : bar < 47 ? 63 : bar < 54 ? 91 : bar < 66 ? 109 : bar < 80 ? 116 : 71;
    for (let i = 0; i < steps; i++, phase++) {
      const k = phase % 7;
      const beat = 4 * i / steps;
      if ((bar < 3 && [2, 5].includes(k)) || (bar >= 40 && bar < 45) ||
          (bar >= 45 && bar < 47 && ![0, 3, 4].includes(k)) ||
          (bar === 23 && beat >= 3.25) || (bar === 39 && beat >= 2.5) ||
          (bar === 53 && beat >= 1.75) || (bar === 79 && beat >= 2.5) ||
          (bar >= 82 && [1, 2, 5].includes(k)) || bar >= 86) continue;
      if (fast && k === 5 && bar < 66 && bar % 3) continue;
      const degree = (backwards ? [4, 1, 3, 2, 4, 1, 0] : [0, 1, 2, 3, 4, 1, 3])[k];
      const up = (bar >= 66 && bar < 74 && [0, 2, 5].includes(k)) || (bar >= 74 && bar < 79 && k === 4);
      const accent = [1, .71, .54, .83, .91, .61, .68][k] * [1, .94, 1.03, .97][(i + bar) % 4];
      const drift = i ? [0, .009, .004, .011, .005, .006, .002][k] : 0;
      lamp(bar, beat + drift, arp[degree] + (up ? 12 : 0), strength * accent, (fast ? .161 : .286) + (k === 0 ? .062 : 0));
    }
    // A quieter counterfigure, initially heard only through the holes.
    if ((bar >= 9 && bar < 40) || (bar >= 47 && bar < 62) || (bar >= 64 && bar < 80)) {
      for (let i = 0; i < 16; i++) {
        const j = (bar * 16 + i) % 5;
        if ((bar < 18 && (i % 2 === 0 || ![0, 2].includes(j))) ||
            (bar >= 18 && bar < 54 && j !== 0 && j !== 3) ||
            (bar >= 54 && ![0, 2, 4].includes(j)) ||
            ([23, 39, 53, 79].includes(bar) && i >= 8) || (bar === 47 && i < 7)) continue;
        const degree = [2, 0, 4, 1, 3][j];
        const high = degree < 3 || (j === 2 && bar % 4 === 3);
        const v = (bar < 18 ? 51 : bar < 24 ? 65 : bar < 40 ? 74 : bar < 54 ? 57 : 85) * (j ? .72 : 1);
        copy(bar, i / 4 + .021, arp[degree] + (high ? 12 : 0), v, j ? .081 : .183);
      }
    }

    // The kick never skips a quarter within either run. A separate layer
    // starts as a shadow and gradually overtakes the attack of the dry drum.
    if (running(bar)) {
      const heavy = bar >= 54;
      const force = bar < 32 ? 97 + (bar - 24) * 2 : bar < 40 ? 113 : bar < 74 ? 119 : 123;
      const grit = bar < 32 ? 38 + (bar - 24) * 4 : bar < 40 ? 71 + (bar - 32) * 3 : bar < 66 ? 95 : 106;
      for (let beat = 0; beat < 4; beat++) {
        foot(bar, beat, 36, force - [0, 5, 2, 4][beat], .21);
        strike(bar, beat + .004, 39, grit + [0, 8, -5, 12][beat], .115);
        if ((heavy || bar >= 30) && !(beat === 3 && [39, 79].includes(bar))) {
          const vel = heavy ? 73 : 49;
          links(bar, beat + .504, [83, 89, 85, 91][(beat + bar) % 4], vel + [2, -10, 7, -3][beat], .084);
          if ((bar >= 66 || bar % 4 === 3) && beat % 2)
            links(bar, beat + .761, 81, vel * .49, .067);
        }
      }
      // The bass disappears for eight kicks. Let the intake of air become
      // the rhythm, then let the sub come back before the distorted layer.
      if (bar === 62 || bar === 63) continue;
      const pulse = bar < 28 ? [[0, 3.69]] : bar < 40 ? [[0, 1.83], [2, 1.8]] :
        bar < 66 ? [[0, 2.78], [3, .81]] : [[0, 1.85], [2, .8], [3, .8]];
      for (const [at, len] of pulse) earth(bar, at, root, heavy ? 112 : 99, len);
      if (bar === 64) continue;
      const rhythm = bar < 28 ? [[.42, 2.81]] : bar < 32 ? [[.43, 1.24], [2.41, 1.25]] :
        bar < 40 ? [[.37, .98], [1.52, .31], [2.38, .68], [3.41, .47]] :
        bar < 62 ? [[.29, 1.47], [2.21, 1.42]] :
        bar < 74 ? [[.29, .74], [1.37, .47], [2.26, 1.03], [3.39, .46]] :
        [[.23, .42], [.77, .31], [1.36, .51], [2.22, .47], [2.81, .31], [3.28, .52]];
      for (const [i, [at, len]] of rhythm.entries()) {
        const lift = bar >= 62 && bar % 2 && i === rhythm.length - 1;
        motor(bar, at, root + (lift ? 24 : 12), (heavy ? 114 : 95) - (i % 2 ? 11 : 0), len);
      }
    }
  }

  // No drums in the opening. The sub gradually takes over the bottom
  // of the arpeggio before the first sound of a door on another floor.
  for (const [bar, offset, n, v, len] of [
    [4, 1.47, 28, 27, 9.71], [9, 0, 28, 48, 10.83], [12, .5, 28, 43, 9.8],
    [15, .12, 28, 56, 9.74], [18, 0, 28, 68, 7.65], [20, 0, 28, 72, 7.79],
    [22, 0, 28, 85, 6.7], [43, .22, 33, 41, 6.2], [45, 0, 28, 49, 7.1],
    [47, 0, 30, 59, 7.72], [49, 0, 33, 68, 7.51], [51, 0, 35, 83, 7.5],
    [53, 0, 28, 85, 1.61], [81, .55, 28, 37, 6.25],
  ]) earth(bar, offset, n, v, len);
  for (const [bar, n, v, len] of [[18, 40, 42, 5.2], [20, 40, 57, 5.63], [22, 40, 68, 5.89],
    [47, 42, 44, 5.71], [49, 45, 60, 6.75], [51, 47, 82, 5.8], [53, 40, 86, 1.21]]) {
    motor(bar, .28, n, v, len);
  }
  for (const [bar, at, n, v] of [[18, .07, 40, 66], [23, .51, 35, 78], [32, 0, 40, 81],
    [39, 2.62, 35, 88], [52, .22, 35, 86], [54, 0, 40, 110], [66, 0, 36, 97], [74, 0, 40, 113]]) {
    slab(bar, at, n, v, .19);
  }

  // The long notes develop a four-note sigh, B–C–G–F#. The same contour
  // is passed down an octave and finally stretched across the last ascent.
  for (const [bar, offset, n, v, len] of [
    [6, 2.22, 59, 39, 5.38], [9, 1.17, 60, 44, 7.84], [12, .48, 55, 53, 8.93],
    [15, 0, 54, 60, 6.14], [17, .72, 52, 45, 2.95],
    [18, .42, 47, 66, 6.78], [20, 0, 48, 61, 5.81], [21, 2.35, 45, 59, 2.52],
    [22, 1.03, 42, 72, 5.67],
    [26, 1.2, 59, 72, 6.36], [28, 0, 60, 79, 7.39], [30, 0, 55, 74, 5.67],
    [31, 2.16, 54, 69, 1.67], [32, .03, 52, 83, 7.22], [34, 0, 50, 78, 4.52],
    [35, .76, 47, 81, 3.08], [36, .12, 48, 83, 3.36], [37, 0, 45, 79, 3.42],
    [38, 0, 40, 82, 3.73], [39, 0, 39, 91, 2.92],
    [42, 2.57, 55, 46, 4.67], [44, .15, 52, 56, 4.87], [45, 1.47, 47, 47, 6.1],
    [47, .12, 48, 67, 7.41], [49, .03, 52, 73, 7.36], [51, .01, 54, 81, 7.57],
    [53, 0, 51, 82, 1.96],
    [54, 0, 47, 102, 9.83], [56, 2.24, 52, 96, 4.77], [58, 0, 55, 99, 7.82],
    [60, .12, 52, 94, 6.62], [61, 3.12, 48, 82, .76],
    [64, .1, 51, 95, 3.66], [65, 0, 53, 97, 3.59],
    [66, .08, 71, 96, 4.36], [67, 1.01, 72, 98, 2.75], [68, 0, 67, 102, 7.36],
    [70, 0, 66, 94, 3.11], [71, .02, 64, 97, 3.73], [72, .12, 59, 95, 3.43],
    [73, .06, 63, 107, 3.62], [74, 0, 64, 110, 5.82], [75, 2.13, 67, 101, 1.56],
    [76, 0, 65, 105, 3.59], [77, 0, 64, 109, 3.77], [78, 0, 58, 94, 3.45], [79, 0, 63, 110, 2.54],
  ]) bow(bar, offset, n, v, len);

  // The hinge of the scene. The piano's gestures are deliberately a few
  // milliseconds apart, as if one hand were finding the notes in the dark.
  for (const [bar, beat, n, v, len] of [
    [2, 3.57, 47, 46, 4.05], [4, .061, 48, 49, 5.93], [6, 2.19, 43, 42, 3.71],
    [8, .03, 42, 46, 2.84], [12, 0, 36, 61, 6.04], [15, .16, 35, 59, 6.18],
    [18, 0, 40, 66, 4.47], [20, .09, 41, 58, 4.3], [22, 0, 39, 64, 5.86],
    [40, .032, 48, 77, 7.26], [40, .067, 55, 58, 6.23], [40, .108, 59, 78, 3.81],
    [41, .059, 60, 69, 2.77], [41, 3.31, 55, 58, 2.17], [42, 2.21, 54, 60, 2.68],
    [43, .037, 45, 78, 6.62], [43, .11, 52, 61, 5.9], [43, 1.71, 64, 66, 2.03],
    [44, .41, 60, 51, 1.84], [44, 2.73, 59, 64, 1.94], [45, .012, 40, 78, 5.81],
    [45, .063, 47, 58, 6.17], [45, .114, 55, 66, 3.27], [46, 1.21, 54, 61, 2.02],
    [47, .04, 42, 73, 6.44], [49, .04, 45, 75, 6.23], [51, 0, 47, 86, 5.64],
    [52, 2.53, 51, 76, 2.19], [53, .01, 40, 92, 1.69],
    [80, .003, 47, 64, 4.52], [81, 1.61, 48, 54, 4.17], [83, .11, 43, 55, 3.96],
    [84, 2.29, 42, 48, 3.17], [85, 3.51, 41, 53, 4.42], [86, .041, 59, 42, 4.84],
  ]) felt(bar, beat, n, v, len);

  for (const [i, [start, symbol]] of changes.entries()) {
    if (start < 4 || start === 17 || start === 40 || start === 62 || start >= 80) continue;
    const end = changes[i + 1][0], [, , voices] = chords[symbol];
    const weight = start < 9 ? 28 : start < 18 ? 43 : start < 24 ? 55 : start < 32 ? 48 :
      start < 40 ? 67 : start < 47 ? 36 : start < 54 ? 59 : start < 66 ? 72 : start < 74 ? 86 : 94;
    const trim = end === 40 || end === 80 ? 1.62 : end === 54 ? 2.02 : .39;
    voices.forEach((note, j) => {
      const octave = start >= 74 && j === 1 ? 12 : 0;
      screen(start, j * .041, note + octave, weight * [1, .77, .87, .66][j], (end - start) * 4 - trim);
    });
  }
  for (const [bar, a, b, v] of [[3, 59, 60, 38], [8, 54, 59, 44], [14, 54, 63, 51],
    [17, 59, 60, 59], [23, 54, 59, 69], [31, 60, 64, 61], [37, 59, 64, 66],
    [42, 59, 60, 55], [46, 54, 60, 71], [50, 54, 59, 73], [52, 59, 63, 84],
    [57, 59, 66, 77], [65, 66, 67, 88], [73, 63, 66, 93], [78, 58, 59, 97], [84, 59, 65, 41]]) {
    negative(bar, .033, a, v, 3.62);
    negative(bar, .212, b, v * .74, 3.54);
  }
  for (const [bar, offset, n, v, len] of [[15, 1.76, 35, 47, 5.69], [20, 0, 41, 66, 6.74],
    [25, 2.13, 40, 68, 6.11], [30, .11, 45, 79, 6.87], [34, 2.42, 43, 82, 5.04],
    [37, 0, 45, 91, 3.47], [38, .11, 35, 101, 6.18], [47, 2.25, 42, 58, 4.95],
    [51, 0, 47, 84, 7.23], [54, .12, 40, 113, 9.31], [58, .08, 36, 96, 6.91],
    [65, .04, 41, 96, 3.53], [66, 0, 48, 105, 6.59],
    [70, .31, 45, 98, 6.91], [72, .19, 47, 102, 6.98], [74, 0, 40, 106, 6.91],
    [76, 0, 41, 107, 3.47], [77, 0, 40, 111, 3.57], [78, 0, 46, 108, 3.84], [79, 0, 47, 119, 2.73]]) {
    alarm(bar, offset, n, v, len);
    if (bar >= 54) alarm(bar, offset + .055, n + 12, v * .58, len * .92);
  }
  for (const [bar, at, n, v, len] of [
    [4, .31, 76, 31, 12], [12, 1, 78, 42, 14], [18, 1, 71, 51, 17], [26, .07, 71, 47, 14],
    [34, 1, 76, 67, 19], [41, .05, 83, 29, 12], [47, 0, 78, 64, 17], [50, 0, 71, 70, 12],
    [55, .7, 76, 62, 18], [62, 0, 71, 69, 14], [68, .2, 74, 68, 16], [74, 0, 83, 69, 18],
    [76, 0, 76, 77, 12], [80, .11, 83, 21, 13],
  ]) cable(bar, at, n, v, len);

  const hum = new Map([[0, 70], [9, 57], [18, 59], [40, 72], [47, 56], [80, 60]]);
  for (const { beat, length } of sections) {
    const bar = beat / 4;
    if (hum.has(bar)) room(bar, 0, 40, hum.get(bar), length - 1.3);
    if (running(bar) || bar === 18 || bar === 47) {
      const v = bar === 18 ? 67 : bar === 47 ? 77 : bar < 40 ? 96 : 117;
      steam(bar, 0, 60, v, length - ([32, 47, 74].includes(bar) ? 1.89 : .38));
    }
  }

  for (const bank of Object.values(banks)) {
    bank.patterns.sort((a, b) => bank.slots.indexOf(a.id) - bank.slots.indexOf(b.id));
    bank.clips.sort((a, b) => a.beat - b.beat);
    for (const pattern of bank.patterns) {
      pattern.notes.sort((a, b) => a.beat - b.beat || a.note - b.note);
      const release = new Map();
      for (const { beat, note, duration } of pattern.notes) {
        assert((release.get(note) ?? 0) <= beat, `Overlapping note ${note} in ${pattern.name} at ${beat}`);
        release.set(note, fixed(beat + duration));
      }
    }
  }
  // These two runs must remain four to the floor even as the arps shift.
  const kicks = banks.foot.patterns.flatMap(p => p.notes.map(n => sections[banks.foot.slots.indexOf(p.id)].beat + n.beat));
  assert.deepEqual(kicks, Array.from({ length: beats }, (_, i) => i).filter(i => running(i / 4)));
  return banks;
}
