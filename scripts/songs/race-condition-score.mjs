// Race Condition · 120 BPM. Each eight-bar scene occupies the same Live row
// across all twenty banks. Arrangement cuts are written into the note lengths.
import assert from 'node:assert/strict';

export const bpm = 120;
export const scenes = [
  'Cold boot', 'Two clocks', 'Trace', 'Countermove', 'Closing doors', 'Through the glass',
  'Second key', 'No time left', 'Race condition', 'Override', 'Deadlock', 'One reply',
];
// Start bar, end bar and velocity. Each sweep follows its note up to the cut.
export const rises = [
  [6, 8, 64], [14, 16, 82], [21, 24, 94], [30, 32, 76], [36, 39.62, 107],
  [46, 48, 54], [52, 56, 81], [56, 63.45, 114], [70, 72, 85], [78, 80, 102], [84, 87.52, 119],
];

// Bass register, sustained voicing, and four pitches for the moving parts.
// The opening Eb/D and the A7(b9) use the same Bb as a pivot.
const chords = {
  x: [26, [50, 57, 62, 69], [50, 57, 62, 69]],
  d: [26, [50, 57, 62, 65], [50, 57, 62, 65]],
  s: [26, [50, 58, 63, 67], [50, 58, 63, 67]],
  e: [27, [51, 58, 62, 67], [51, 58, 62, 67]],
  b: [34, [46, 53, 57, 62], [46, 53, 62, 69]],
  g: [31, [50, 55, 58, 65], [43, 50, 58, 65]],
  c: [36, [48, 55, 62, 64], [48, 55, 62, 64]],
  f: [33, [48, 53, 57, 67], [45, 53, 60, 67]],
  u: [33, [52, 57, 62, 67], [45, 52, 62, 67]],
  a: [33, [49, 55, 58, 64], [45, 52, 61, 64]],
};
const harmony = [
  'xxssxxua', 'ddssbbua', 'dddebbga', 'ddbbeeua', 'ddggbcea', 'bbffggua',
  'ddccbbga', 'ggbbssua', 'ddbbeeua', 'ggddbcea', 'ddesbgaa', 'xxssddxx',
].join('');
const chord = bar => chords[harmony[bar]];
const bass = bar => chord(bar)[0];
const bars = scenes.length * 8;
const round = value => Math.round(value * 10000) / 10000;

export function score() {
  assert.equal(harmony.length, bars);
  const banks = {};
  // Musical positions are zero-based bars + beats. Gate times are in beats.
  function lane(id) {
    const slots = Array(scenes.length).fill(null), notes = scenes.map(() => []);
    banks[id] = { slots, patterns: [], clips: [] };
    return (bar, beat, pitch, velocity, duration = .12) => {
      const index = Math.floor(bar / 8), at = round((bar % 8) * 4 + beat);
      const pattern = 'scene-' + (index + 1);
      if (!slots[index]) {
        slots[index] = pattern;
        banks[id].patterns.push({ id: pattern, name: scenes[index], length: 32, loop: true, notes: notes[index] });
        banks[id].clips.push({ id: pattern, pattern, beat: index * 32, length: 32, offset: 0, loop: false });
      }
      const gate = round(Math.min(duration, 32 - at));
      assert(at >= 0 && at < 32 && gate > 0 && pitch >= 0 && pitch <= 127 && velocity > 0 && velocity < 128, id);
      notes[index].push({ beat: at, duration: gate, note: pitch, velocity: Math.round(velocity), channel: 0 });
    };
  }
  const kick = lane('kick'), snare = lane('snare'), hat = lane('pins'), tom = lane('toms');
  const relay = lane('relay'), bits = lane('bits'), thread = lane('thread'), mirror = lane('mirror');
  const sub = lane('sub'), motor = lane('motor'), horn = lane('horn'), fault = lane('fault');
  const glass = lane('glass'), lead = lane('cipher'), bows = lane('bows'), pad = lane('vault');
  const fan = lane('fan'), wire = lane('wire'), rise = lane('rise'), vent = lane('vent');

  // A five-note call, then a different ending each time it trades registers.
  // Phrases use [beat, MIDI note, length, velocity] relative to the first bar.
  function phrase(play, bar, notes, shift = 0, scale = 1) {
    for (const [at, pitch, length, velocity] of notes)
      play(bar + Math.floor(at / 4), at % 4, pitch + shift, velocity * scale, length);
  }
  const key = [[0, 74, 1.16, 97], [1.5, 75, .48, 68], [2.25, 69, 1.32, 83], [4.75, 73, .42, 64], [5.5, 74, 1.8, 86]];
  const question = [[.25, 74, .94, 88], [1.75, 75, .35, 62], [2.5, 69, .93, 79],
    [4.75, 70, .37, 61], [5.5, 67, 1.65, 77]];
  phrase(glass, 0, key);
  phrase(glass, 4, question, 0, .89);
  phrase(glass, 6, [[.5, 64, 1.12, 72], [3.51, 70, .47, 53], [5, 69, .8, 66], [6.25, 61, .46, 86]]);
  phrase(glass, 10, [[.75, 79, .58, 65], [1.5, 75, .38, 72], [3, 74, 1.07, 89], [6, 70, .55, 62]]);
  phrase(glass, 12, key, -12, .91);
  phrase(glass, 16, key, 0, .9);
  phrase(glass, 19, [[0, 82, .44, 75], [1.25, 79, .35, 65], [2.75, 75, .59, 85]]);
  phrase(glass, 20, question, 0, .92);
  phrase(glass, 23, [[0, 76, .64, 76], [.75, 73, .5, 70], [2, 70, .32, 80]]);
  phrase(glass, 30, [[1.5, 81, .38, 78], [3.25, 79, .32, 69], [4, 76, .8, 83], [5.5, 73, .5, 62]]);
  phrase(glass, 38, [[0, 82, .32, 84], [.75, 79, .28, 62], [1.5, 75, .72, 81], [3, 74, .47, 70], [4, 73, .75, 93]]);

  // The machine pauses. Slower, hand-spaced left-hand dyads answer the call.
  for (const [bar, low, high] of [[40, 46, 53], [42, 45, 53], [44, 43, 50], [46, 45, 52], [47, 49, 55]]) {
    glass(bar, .016, low, 73, 3.48);
    glass(bar, .064, high, 54, 2.92);
  }
  phrase(glass, 40, [[.123, 62, 1.4, 83], [1.59, 63, .51, 61], [2.37, 57, 1.18, 75],
    [4.76, 61, .47, 58], [5.48, 62, 1.23, 75], [7.28, 65, .56, 61],
    [8.14, 67, 1.82, 84], [10.47, 65, .57, 70], [11.26, 60, .46, 60],
    [12.51, 57, .81, 74], [14.03, 60, .6, 59], [15.52, 65, .33, 72]]);
  phrase(glass, 44, [[.12, 70, 1.27, 85], [1.64, 69, .44, 60], [2.45, 65, 1.36, 74],
    [4.07, 62, .68, 72], [5.3, 65, .5, 61], [6.53, 67, 1.1, 84],
    [8.14, 69, 2.17, 82], [11.24, 67, .46, 63], [12.12, 64, 1.34, 79], [13.71, 61, .76, 65], [15.49, 57, .35, 58]]);
  phrase(glass, 52, question, 0, .74);
  phrase(glass, 56, [[0, 70, 1.2, 91], [1.5, 69, .48, 65], [2.25, 62, 1.21, 79], [4.75, 65, .46, 65], [5.5, 67, 1.67, 87]]);
  phrase(glass, 60, question);
  phrase(glass, 64, key, -12, .89);
  phrase(glass, 76, [[0, 81, .73, 85], [1.5, 77, .31, 69], [2.25, 74, .9, 75], [4.75, 76, .32, 63], [5.5, 79, 1.6, 86]]);
  phrase(glass, 84, key, 0, 1.04);
  phrase(glass, 90, [[.25, 74, 1.34, 75], [1.75, 75, .41, 58], [2.5, 69, 1.32, 72], [5.25, 73, .62, 62]]);
  phrase(glass, 92, [[.035, 50, 4.1, 65], [.089, 57, 3.44, 55], [.14, 65, 2.77, 54], [.22, 74, 3.28, 86]]);
  glass(94, 2, 86, 43, 1.37);

  const call = [[0, 62, 1.35, 113], [1.5, 63, .57, 90], [2.25, 57, 1.89, 107],
    [4.75, 61, .57, 91], [5.5, 62, 2.1, 115]];
  const answer = [[0, 65, 2.21, 109], [2.5, 64, .62, 87], [3.25, 62, .54, 96],
    [4, 57, 1.31, 102], [5.5, 58, .54, 91], [6.25, 62, 1.61, 111]];
  phrase(lead, 24, call, 0, .91);
  phrase(lead, 26, answer, 0, .86);
  phrase(lead, 28, [[0, 63, 2.51, 104], [3, 62, .62, 90], [4, 58, 1.25, 97], [5.5, 55, 1.71, 83]]);
  phrase(lead, 31, [[0, 61, 2.22, 94], [3, 57, .51, 80]]);
  phrase(lead, 32, [[0, 62, 1.68, 104], [2.25, 69, 1.48, 95], [4.75, 65, 1.37, 83],
    [6.25, 64, .51, 86], [7, 62, .7, 95], [8, 58, 2.21, 103], [10.5, 62, 1.17, 91],
    [12, 67, 1.4, 105], [13.5, 65, .55, 94], [14.25, 62, 1.45, 88]]);
  phrase(lead, 36, [[0, 65, 1.26, 103], [1.5, 69, 1.92, 96], [4, 67, 1.12, 104], [5.5, 64, 1.8, 95],
    [8, 63, 2.16, 111], [10.5, 62, .79, 95], [12, 61, 1.82, 112]]);
  phrase(lead, 48, [[0, 57, 3.1, 77], [3.5, 62, 2.84, 84], [6.75, 65, .99, 73],
    [8, 64, 2.38, 88], [11, 62, .61, 72], [12, 55, 2.81, 81], [15, 60, .69, 73]]);
  phrase(lead, 52, [[0, 58, 2.05, 83], [2.5, 57, .71, 71], [3.5, 53, 2.35, 81],
    [6.5, 57, .95, 74], [8, 55, 1.33, 89], [9.5, 58, .56, 80], [10.25, 62, 1.47, 93], [12, 61, 2.54, 95]]);
  // The octave jump is reserved for the last act.
  phrase(lead, 64, call, 12);
  phrase(lead, 66, answer, 12);
  phrase(lead, 68, [[0, 75, 2.21, 113], [2.5, 74, .55, 91], [3.25, 70, .47, 84],
    [4, 67, 1.35, 98], [5.5, 70, .5, 90], [6.25, 74, 1.48, 104],
    [8, 76, 1.87, 107], [10, 74, 1.13, 93], [11.5, 69, .37, 82],
    [12, 73, 1.41, 114], [13.5, 70, .38, 93], [14.25, 69, 1.32, 105]]);
  phrase(lead, 72, [[0, 67, .94, 103], [1.5, 70, .6, 91], [2.25, 74, 1.36, 110],
    [4, 77, 2.32, 113], [6.5, 79, 1.17, 101], [8, 81, 2.69, 117],
    [11, 77, .57, 94], [12, 76, 1.21, 104], [13.5, 74, 1.84, 100]]);
  phrase(lead, 76, [[0, 70, 1.28, 103], [1.5, 74, 1.83, 109], [4, 72, 1.44, 98], [5.5, 67, 1.57, 94],
    [8, 63, 1.37, 107], [9.5, 67, .42, 92], [10.25, 70, 1.4, 102], [12, 73, 2.15, 115], [14.5, 69, .77, 86]]);
  phrase(lead, 80, call, 12, 1.04);
  phrase(lead, 82, [[0, 75, 1.24, 118], [1.5, 74, .52, 97], [2.25, 70, 1.62, 106],
    [4, 67, .93, 107], [5.5, 70, .51, 96], [6.25, 75, 1.6, 115]]);
  phrase(lead, 84, [[0, 77, 1.31, 112], [1.5, 74, .58, 94], [2.25, 69, 1.31, 104],
    [4, 70, 1.34, 110], [5.5, 67, .49, 89], [6.25, 62, 1.49, 103],
    [8, 64, 1.24, 99], [9.5, 67, .58, 90], [10.25, 70, 1.58, 105], [12, 73, 1.89, 121]]);
  lead(88, 0, 62, 114, 3.21);

  // Rhythms use a sixteenth-note grid with fractional pickups and hand-placed
  // late offbeats. The half-time snare gives way to a double-time backbeat.
  const kicks = {
    half: [[0, 6, 11], [0, 3, 10, 14], [0, 6, 10], [0, 7, 11, 14]],
    break: [[0, 3, 6, 11, 14], [0, 6, 9, 14], [0, 3, 7, 10, 14], [0, 6, 10, 13]],
    drive: [[0, 3, 6, 10, 14], [0, 6, 8, 11, 14], [0, 3, 6, 9, 11], [0, 6, 10, 14]],
    end: [[0, 4, 8, 11, 14], [0, 3, 6, 8, 12, 14], [0, 4, 8, 12], [0, 3, 6, 10, 12, 14]],
  };
  const fills = new Set([15, 23, 31, 35, 39, 55, 59, 63, 67, 71, 75, 79, 83, 87]);
  const stop = bar => ({ 15: 14, 23: 14, 31: 15, 39: 9, 55: 15, 63: 7, 71: 14, 79: 14, 87: 8 })[bar] ?? 16;
  const groove = bar => {
    if (bar >= 80 && bar < 88) return 'end';
    if (bar >= 64 && bar < 80) return 'drive';
    if (bar >= 32 && bar < 40) return 'break';
    if ((bar >= 16 && bar < 32) || (bar >= 52 && bar < 60)) return 'half';
    return null;
  };
  const inTime = (step, bar) => step / 4 + (step % 2 ? .014 : 0) + (step ? [.002, .005, 0, .003][(step + bar) % 4] : 0);
  for (const [bar, steps] of [[4, [0, 3]], [6, [0]], [8, [0]], [10, [0, 3]], [12, [0, 6]], [13, [0]],
    [14, [0, 3, 10]], [15, [0]], [48, [0, 3]], [50, [0, 3]], [51, [8]], [60, [0, 4, 8, 12]],
    [61, [0, 4, 8, 12]], [62, [0, 4, 8, 10, 12, 14]], [63, [0]], [88, [0]], [89, [0, 3]]]) {
    for (const s of steps) kick(bar, s / 4, 36, bar === 88 ? 123 : (bar < 12 || bar === 89 ? 78 : 104) - (s === 3 ? 31 : 0));
  }
  for (let bar = 8; bar < 88; bar++) {
    const mode = groove(bar), last = stop(bar);
    if (mode) {
      const sparse = bar < 20 || (bar >= 52 && bar < 56);
      for (const s of kicks[mode][bar % 4]) {
        if (s >= last || (fills.has(bar) && s > 10) || (sparse && s === 3)) continue;
        kick(bar, s / 4, 36, (s === 0 ? 123 : s % 2 ? 99 : 114) - (sparse ? 14 : 0));
      }
      const backbeat = mode === 'half' ? [8] : [4, 12];
      for (const s of backbeat) {
        if (s >= last || (fills.has(bar) && s >= 12)) continue;
        snare(bar, s / 4 + (mode === 'half' ? .016 : .008), 38, sparse ? 85 : (s === 4 ? 109 : 118));
      }
      if (!sparse && bar % 2 && !fills.has(bar)) {
        snare(bar, .762, 38, 29);
        snare(bar, 3.772, 38, mode === 'half' ? 43 : 32);
      }
      if (mode === 'break' || mode === 'drive') snare(bar, 2.26, 38, 32);
    }
    const eighths = (bar >= 12 && bar < 40) || (bar >= 50 && bar < 63) || bar >= 64;
    if (!eighths) continue;
    const fast = (bar >= 24 && bar < 40) || bar >= 58;
    for (let s = 0; s < last; s++) {
      if (s % 2 && (!fast || (bar < 72 && (s + bar) % 3))) continue;
      if ((s === 0 && bar % 2 === 0) || (fills.has(bar) && s >= 10)) continue;
      const open = s === 14 || (s === 6 && bar % 2 === 0);
      const accent = [59, 31, 89, 47, 53, 35, 76, 43][s % 8] + [4, -2, 0, -6][bar % 4];
      hat(bar, inTime(s, bar), open ? 46 : 42, accent * (fast ? 1 : .79), open ? .38 : s % 2 ? .037 : .084);
    }
    if ([27, 33, 65, 73, 81, 85].includes(bar))
      for (const s of [13.5, 14.5, 15.5]) hat(bar, s / 4, 42, 44 + (s - 13.5) * 9, .034);
  }
  for (const bar of fills) {
    const last = stop(bar), end = last < 10, first = end ? 0 : 8;
    if ([59, 63].includes(bar)) continue;
    const pattern = end ? [0, 1.5, 3, 4, 6, 7] : [0, 2, 3.5, 4, 5, 6, 7];
    for (const [i, offset] of pattern.entries()) {
      if (first + offset >= last) continue;
      const beat = (first + offset) / 4;
      if (i === 2 || i === 4) snare(bar, beat + .009, 38, i === 2 ? 54 : 86);
      else tom(bar, beat, [50, 45, 50, 41, 45, 38, 33][i], [106, 79, 93, 110, 67, 103, 90][i]);
    }
  }
  // Rolls change subdivision instead of changing transport tempo.
  for (const [bar, count, start, end] of [[14, 6, 2, 4], [22, 8, 2, 4], [56, 4, 0, 4],
    [57, 6, 0, 4], [58, 8, 0, 4], [59, 12, 0, 4], [60, 16, 0, 4], [61, 16, 0, 4],
    [62, 24, 0, 4], [63, 12, 0, 1.5], [86, 12, 2, 4]]) {
    for (let i = 0; i < count; i++) {
      const beat = start + i / count * (end - start);
      if ((beat === 2 && groove(bar) === 'half') || (bar === 86 && beat === 3)) continue;
      const v = bar < 56 ? 27 : 26 + Math.min(7, bar - 56) * 6;
      snare(bar, beat, 38, v + (i % 4 === 0 ? 16 : -9) + 18 * i / count, .055);
    }
  }
  for (const bar of [7, 11, 18, 21, 25, 28, 30, 34, 37, 47, 49, 53, 57, 60, 64, 69, 72, 76, 78, 82, 85]) {
    const strong = bar >= 24 && (bar < 40 || bar >= 56);
    for (const [s, n, v] of [[0, 38, 100], [3, 45, 72], [6, 41, 88], [11, 38, 100], [14, 33, 83]]) {
      if (s < 6 && !strong) continue;
      tom(bar, s / 4 + .006, n, strong ? v : v * .73);
    }
  }

  // The left clock speaks in groups of three. Its high answer uses four.
  // Leave the keys and the quieter exposition unaccompanied in places.
  for (let bar = 0; bar < bars; bar++) {
    const [root, , arp] = chord(bar), last = stop(bar);
    const mode = groove(bar);
    const chase = (bar >= 8 && bar < 40) || (bar >= 48 && bar < 88);
    if (bar < 4 || (bar >= 40 && bar < 46) || bar >= 90) {
      if (bar < 4 || bar === 90 || bar === 91) relay(bar, 1, 84, 55);
      continue;
    }
    if (bar < 16 || bar % 4 === 3 || (bar >= 46 && bar < 64) || bar >= 80) {
      for (const s of [0, 3, 6, 8, 11, 14]) {
        if (s >= last || (s >= 8 && bar < 8 && bar % 2 === 0)) continue;
        relay(bar, inTime(s, bar), s % 8 ? 81 : 86, (s % 8 ? 48 : 79) + (bar % 3) * 4);
      }
    }
    if (!chase) continue;
    const full = mode === 'drive' || mode === 'end' || mode === 'break';
    const build = bar >= 56 && bar < 64;
    const thin = bar < 12 || (bar >= 48 && bar < 52);
    const pattern = thin ? [0, 3, 6, 11, 14] : [0, 3, 6, 8, 11, 14];
    for (const [i, s] of pattern.entries()) {
      if (s >= last || (fills.has(bar) && s >= 11)) continue;
      const degree = (bar % 2 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 1, 3])[i];
      const v = [109, 72, 89, 100, 79, 94][i] - (thin ? 27 : 0);
      thread(bar, inTime(s, bar), arp[degree], v, full ? .18 : .28);
    }
    if (bar < 10 || bar === 48 || bar === 49 || bar === 87) continue;
    const offbeats = full || build ? [1, 2, 4, 5, 7, 9, 10, 12, 13, 15] : [2, 5, 9, 12];
    for (const [i, s] of offbeats.entries()) {
      if (s >= last || (fills.has(bar) && s >= 10) || (!full && bar % 2 === 0 && s === 5)) continue;
      const degrees = bar % 4 < 2 ? [2, 1, 3, 1, 2, 1, 0, 2, 1, 3] : [1, 2, 0, 3, 1, 0, 2, 3, 2, 1];
      const v = (s % 4 === 0 ? 90 : s % 2 === 0 ? 73 : 49) + (bar % 3) * 3;
      mirror(bar, inTime(s, bar), arp[degrees[i]] + 12, v, s % 2 ? .087 : .164);
    }

    // Sub holds underneath the rests in the midrange machine rhythm.
    if (bar < 12 || (bar >= 48 && bar < 52)) continue;
    const bassHits = full ? [[0, 1.28], [1.5, .64], [2.25, .92], [3.5, .36]]
      : mode ? [[0, 1.21], [1.5, 1.13], [2.75, .86]] : [[0, 2.7], [3, .7]];
    for (const [i, [at, len]] of bassHits.entries()) {
      if (at + .15 >= last / 4 || (fills.has(bar) && at >= 2.5)) continue;
      sub(bar, at, root, (i ? 96 : 111) - (!mode ? 17 : 0), Math.min(len, last / 4 - at));
    }
    if (!mode && !build) continue;
    const riff = full ? [0, 2, 3, 6, 7, 9, 10, 11, 14] : [0, 3, 6, 10, 11, 14];
    for (const s of riff) {
      if (s >= last || (fills.has(bar) && s >= 9) || (bar % 2 === 0 && s === 10)) continue;
      const pickup = s === 14 && bar % 2;
      const pitch = pickup ? bass(bar + 1) + 11 : root + (s === 7 || s === 11 ? 24 : 12);
      const v = [117, 61, 74, 102, 117, 67, 109, 69][s % 8];
      motor(bar, s / 4, pitch, v - (mode ? 0 : 17), s === 0 ? .42 : s === 3 || s === 14 ? .316 : .163);
    }
  }
  for (const [bar, v, gate] of [[0, 61, 6.7], [4, 67, 6.8], [6, 56, 4.7], [8, 72, 5.5], [10, 62, 4.1],
    [40, 54, 4.3], [44, 58, 6.1], [46, 60, 5.7], [48, 71, 6.9], [50, 67, 5.3], [88, 106, 6.8], [92, 48, 4.5]]) {
    sub(bar, 0, bass(bar), v, gate);
  }

  const blasts = new Map([
    [2, [0, 4.8, 63]], [7, [0, 1.51, 72]], [12, [0, 2.64, 78]], [16, [0, 2.35, 91]],
    [19, [0, 1.66, 94]], [22, [0, 1.32, 90]], [24, [0, 2.83, 106]], [26, [2.25, 1.45, 98]],
    [28, [0, 2.52, 107]], [31, [0, 1.19, 87]], [32, [0, 2.34, 113]], [34, [0, 1.21, 107]],
    [36, [0, 1.48, 96]], [37, [0, 1.23, 97]], [38, [0, 1.62, 111]], [39, [0, 1.26, 107]],
    [46, [0, 3.46, 61]], [50, [0, 3.62, 72]], [56, [0, 2.54, 95]], [58, [0, 2.1, 102]],
    [60, [0, 1.32, 96]], [61, [0, 1.23, 98]], [62, [0, 2.86, 109]],
    [64, [0, 3.28, 121]], [66, [0, 1.41, 101]], [68, [0, 2.9, 116]], [70, [0, 1.43, 97]],
    [72, [0, 2.35, 110]], [74, [0, 2.1, 113]], [76, [0, 1.46, 107]], [77, [0, 1.41, 101]],
    [78, [0, 1.63, 117]], [79, [0, 1.26, 111]], [80, [0, 3.27, 122]],
    [82, [0, 1.43, 109]], [83, [0, 1.44, 113]], [84, [0, 1.48, 112]], [85, [0, 1.42, 114]],
    [86, [0, 1.1, 116]], [87, [0, 1.72, 121]], [88, [0, 4.75, 120]],
  ]);

  // Hand-voiced swells, repeated string attacks and brass answers.
  for (let bar = 0; bar < bars; bar++) {
    const [root, chordNotes, arp] = chord(bar);
    if (bar % 8 === 0 || harmony[bar] !== harmony[bar - 1]) {
      const both = bar % 8 !== 7 && harmony[bar] === harmony[bar + 1];
      const length = (both ? 4 : 0) + stop(both ? bar + 1 : bar) / 4;
      const weight = [60, 53, 49, 56, 61, 70, 68, 61, 65, 72, 76, 51][Math.floor(bar / 8)];
      chordNotes.forEach((note, i) => {
        if (bar < 94) pad(bar, .022 * i, note, weight + [3, -7, 0, -6][i], length - (bar === 86 ? 1.65 : .41));
      });
    }
    const chase = (bar >= 24 && bar < 40) || (bar >= 52 && bar < 88);
    if (chase && bar !== 63) {
      const dense = bar >= 72 || (bar >= 32 && bar < 40) || bar >= 60 && bar < 64;
      const rhythm = dense ? [0, 2, 4, 6, 8, 10, 12, 14] : [0, 3, 6, 10, 14];
      for (const [i, s] of rhythm.entries()) {
        if (s >= stop(bar) || (bar < 28 && bar % 2 === 0) || (fills.has(bar) && s >= 10)) continue;
        const degree = (bar % 2 ? [2, 1, 2, 3, 2, 1, 3, 1] : [1, 2, 1, 3, 1, 2, 1, 0])[i];
        const high = (s % 4 === 0 && bar >= 72) || bar >= 60 && bar <= 62;
        const velocity = (i % 3 ? 73 : 105) - (bar < 60 && bar >= 52 ? 15 : 0);
        bows(bar, inTime(s, bar), arp[degree] + (high ? 12 : 0), velocity, i % 3 === 0 ? .345 : .216);
        if (dense && s % 8 === 0 && arp[degree] + (high ? 12 : 0) !== arp[0] + 12) bows(bar, s / 4 + .011, arp[0] + 12, 66, .34);
      }
    }
    if (blasts.has(bar)) {
      const [beat, len, v] = blasts.get(bar);
      horn(bar, beat, root + 12, v, len);
      horn(bar, beat + .024, arp[1], v * .75, len * .91);
    }
    if ([25, 29, 33, 35, 57, 59, 65, 67, 69, 73, 75, 81, 84, 85, 86].includes(bar)) {
      horn(bar, 1.5, root + 12, 98, .51);
      horn(bar, 2.25, root + 12, 105, .93);
    }
  }

  // Scattered data bursts; the burst before the showdown spells RUN in Morse.
  for (const [bar, beat, pitches] of [
    [1, 3, [86, 93, 87]], [3, 2.75, [82, 79, 87, 94]], [7, 2, [81, 88, 85, 81, 76, 73]],
    [9, 2.5, [74, 81, 86]], [11, .75, [87, 82, 75, 82]], [15, 2.25, [76, 73, 70, 64, 61]],
    [17, 3.25, [93, 86, 81]], [21, 2.5, [89, 81, 74, 77]], [23, 1, [81, 85, 88, 85]],
    [27, 2.5, [86, 81, 77]], [31, 1.5, [85, 79, 76, 73, 67]], [37, 2.5, [79, 84, 86, 91]],
    [39, .5, [85, 82, 79, 76, 73, 70]], [45, 3, [86, 81, 79]], [49, 2.5, [93, 86, 89]],
    [53, 3, [86, 82, 77]], [55, 1.5, [81, 85, 88]], [59, 2.5, [77, 81, 86, 89]],
    [61, 2.5, [94, 91, 87, 82, 79]], [62, 2, [93, 88, 86, 81, 76, 74]],
    [67, 1.25, [74, 81, 86]], [71, .5, [88, 85, 82, 76]], [73, 3.25, [86, 82, 79]],
    [79, 1.5, [76, 73, 70, 64]], [83, 2, [91, 87, 82, 79]], [86, .5, [81, 85, 88, 93, 97]],
    [89, 2, [86, 81, 75, 74]], [93, 2.5, [74, 81, 86]],
  ]) {
    pitches.forEach((p, i) => bits(bar, beat + [0, .125, .375, .5, .625, .875][i], p, [68, 41, 57, 49, 62, 33][i], .064));
  }
  let cursor = 2.47;
  for (const letter of ['.-.', '..-', '-.']) {
    for (const mark of letter) {
      const duration = mark === '.' ? .045 : .135;
      bits(63, cursor, 86, 96, duration);
      cursor += duration + .045;
    }
    cursor += .09;
  }
  for (const [bar, velocity] of [[0, 70], [8, 63], [16, 51], [32, 56], [40, 82], [48, 75], [56, 66], [88, 81]]) {
    fan(bar, 0, 38, velocity, bar === 88 ? 24 : 30);
  }
  for (const [bar, pitch, velocity, duration] of [[0, 81, 57, 8], [2, 82, 61, 6], [5, 86, 54, 7],
    [10, 87, 62, 4], [14, 81, 69, 6], [18, 77, 61, 5], [22, 79, 66, 5], [28, 82, 69, 7],
    [36, 81, 56, 5], [38, 82, 71, 4], [40, 81, 68, 9], [44, 79, 54, 8], [46, 76, 61, 6],
    [50, 79, 64, 7], [54, 82, 59, 5], [56, 86, 71, 9], [60, 87, 84, 8], [68, 82, 70, 6],
    [74, 81, 65, 6], [78, 82, 73, 4], [84, 86, 75, 8], [88, 81, 72, 7], [90, 82, 55, 4]]) {
    wire(bar, 0, pitch, velocity, duration);
  }
  for (const [bar, end, v] of rises) {
    rise(bar, 0, 60, v, (end - bar) * 4 - .15);
  }
  for (const [bar, v] of [[0, 79], [8, 74], [16, 102], [24, 115], [32, 114], [40, 56], [48, 78],
    [56, 107], [64, 123], [72, 108], [80, 118], [88, 127]]) fault(bar, 0, bass(bar), v);
  for (const bar of [8, 16, 20, 24, 28, 32, 36, 48, 56, 60, 64, 68, 72, 76, 80, 84, 88])
    vent(bar, 0, 49, bar % 8 ? 61 : bar === 8 || bar === 48 ? 68 : 103);

  for (const bank of Object.values(banks)) {
    bank.clips.sort((a, b) => a.beat - b.beat);
    bank.patterns.sort((a, b) => bank.slots.indexOf(a.id) - bank.slots.indexOf(b.id));
    for (const pattern of bank.patterns) {
      pattern.notes.sort((a, b) => a.beat - b.beat || a.note - b.note);
      const off = new Map();
      for (const { beat, duration, note } of pattern.notes) {
        assert((off.get(note) ?? 0) <= beat, `Overlapping key ${note} in ${pattern.name}`);
        off.set(note, round(beat + duration));
      }
    }
  }
  return banks;
}
