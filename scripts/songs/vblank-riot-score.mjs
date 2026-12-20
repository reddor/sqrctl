// VBLANK RIOT • 192 BPM • each Live row is exactly ten seconds.
import assert from 'node:assert/strict';

export const bpm = 192;
export const scenes = [
  'Boot ROM', 'First blood', 'Hoover dam', 'Acid rain', 'Flood gates', 'Raster chase',
  'Full screen', 'Afterglow', 'Half speed', 'Recompile', 'Stroboholics', 'Scan doubler',
  'Triplet fault', 'Insert disk 2', 'VBlank riot', 'High score', 'Overrun', 'Power off',
];
export const rises = [
  [5, 6.99], [14, 15.92], [20, 23.75], [30, 31.95], [36, 39.5], [46, 47.96],
  [52, 55.47], [61, 63.95], [70, 71.9], [72, 76], [76, 78.98], [86, 87.96],
  [92, 95.74], [102, 103.5], [108, 111.49], [118, 119.94], [126, 127.9], [134, 135.94], [138, 139.77],
];
// The dry radio ID crosses the first two blackouts.
export const calls = [7, 79];

// Kick fundamental, chord voicing, pitches for the tracker channel.
const voicings = {
  g: [31, [50, 55, 58, 62], [67, 70, 74, 79]],
  a: [32, [51, 56, 60, 63], [68, 72, 75, 80]],
  b: [34, [53, 58, 62, 65], [70, 74, 77, 82]],
  c: [36, [51, 55, 60, 63], [67, 72, 75, 79]],
  d: [38, [50, 54, 57, 60], [66, 69, 72, 74]],
  e: [27, [51, 55, 58, 62], [67, 70, 75, 79]],
  f: [29, [53, 57, 60, 65], [69, 72, 77, 81]],
  s: [31, [50, 55, 60, 62], [67, 72, 74, 79]],
};
const progression = [
  'ggagssdg', 'gggaggad', 'ggaagged', 'ggggaggg', 'ggaggcad', 'ggeebfad',
  'ggeebfcd', 'eeggbfcd', 'ggeebfad', 'eeccggdd', 'ggagggad', 'ggeebfcd',
  'gggaecdd', 'ggagccdd', 'ggeebfad', 'ecggbfad', 'ggagggad', 'ggadgggg',
].join('');
const chord = b => voicings[progression[b]];
const round = v => Math.round(v * 100000) / 100000;

// Grid units throughout the score are sixteenths. Fractional cells allow
// flams, nudged backbeats, triplet kicks and the 32nd-note fills.
export function score(deepKick = false) {
  assert.equal(progression.length, scenes.length * 8);
  const banks = {};
  function lane(id) {
    const slots = scenes.map(() => null), patterns = [], clips = [];
    banks[id] = { slots, patterns, clips };
    return (bar, cell, note, velocity, cells = .55) => {
      const row = Math.floor(bar / 8), beat = round(((bar % 8) * 16 + cell) / 4);
      const duration = round(Math.min(cells / 4, 32 - beat));
      assert(bar >= 0 && row < slots.length && cell >= 0 && cell < 16 && duration > 0, id + ' at bar ' + bar);
      assert(note >= 0 && note <= 127 && velocity >= 1 && velocity <= 127, id + ' velocity ' + velocity);
      if (!slots[row]) {
        const key = 'row-' + (row + 1);
        slots[row] = key;
        patterns.push({ id: key, name: scenes[row], length: 32, loop: true, notes: [] });
        clips.push({ id: key, pattern: key, offset: 0, beat: row * 32, length: 32, loop: false });
      }
      patterns.find(p => p.id === slots[row]).notes.push({ beat, duration, note, velocity: Math.round(velocity), channel: 0 });
    };
  }
  const kick = lane('kick'), back = lane('back'), snare = lane('snare'), hat = lane('hat');
  const ride = lane('ride'), tom = lane('tom'), bass = lane('bass'), acid = lane('acid');
  const stab = lane('stab'), hoover = lane('hoover'), lead = lane('lead'), reply = lane('reply');
  const chip = lane('chip'), pad = lane('pad'), bell = lane('bell'), radio = lane('radio');
  const crash = lane('crash'), sweep = lane('sweep'), boom = lane('boom');

  // Cells where the entire rhythm section leaves room for a pickup or a cut.
  const stops = new Map([[6, 12], [7, 0], [15, 14], [23, 12], [39, 8], [55, 7.5], [71, 14],
    [78, 15], [79, 0], [95, 12], [103, 8], [111, 8], [127, 14], [139, 12]]);
  const end = b => stops.get(b) ?? 16;
  const full = b => (b >= 8 && b < 56) || (b >= 80 && b < 104) || (b >= 112 && b < 140);
  const triplets = n => Array.from({ length: n * 3 }, (_, i) => i * 4 / 3);
  const rolls = {
    11: [0, 4, 8, 11, 12, 14], 15: [0, 4, 8, 10, 11, 12],
    19: [0, 4, 8, 12, 13.33333, 14.66667], 23: [0, 4, 6, 8, 9.33333, 10.66667],
    27: [0, 4, 8, 12, 14], 31: [0, 4, 8, 10, 12, 13, 14, 15],
    35: [0, 4, 8, 12, 14, 15], 39: [0, 2, 4, 5, 6, 7],
    43: [0, 4, 8, 12, 14], 47: [0, 4, 8, 10, 12, 14, 15],
    51: [0, 4, 8, 11, 14], 55: [0, 3, 6],
    81: [0, 4, 8, 10, 12, 14], 83: [0, 4, 6, 8, 12, 14, 15],
    87: [0, 4, 8, 10, ...triplets(1).map(t => t + 12)], 91: [0, 4, 8, 12, 15],
    95: [0, 4, 6, 8, 9, 10, 11], 97: [0, 4, 8, 10, 12, 14],
    99: [0, 4, 8, 9, 10, 11, 12, 14], 103: [0, 4, 5, 6, 7],
    115: [0, 4, 8, 12, 14], 119: [0, 4, 8, 10, 12, 13, 14, 15],
    123: [0, 4, 8, 12, 13.33333, 14.66667], 127: [0, 4, 6, 8, 10, 12],
    129: [0, 4, 8, 12, 14], 131: [0, 4, 8, 10, 12, 14, 15],
    133: [0, 4, 6, 8, 12, 14], 135: [0, 2, 4, 6, 8, 10, ...triplets(1).map(t => t + 12)],
    138: [0, 4, 6, 8, 10, 12, 14], 139: [0, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  };
  for (let b = 0; b < 140; b++) {
    const i = b % 8, row = Math.floor(b / 8), root = chord(b)[0];
    const half = row === 8 || (b >= 4 && b < 7) || (b >= 108 && b < 111);
    const shuffle = b >= 100 && b < 103;
    const build = b >= 72 && b < 76;
    if (!(full(b) || half || build)) continue;
    const hits = rolls[b] ?? (half ? (i % 2 ? [0, 6, 10, 13] : [0, 7, 10])
      : shuffle ? [0, 4, 4 + 8/3, 8, 12, 12 + 8/3] : [0, 4, 8, 12]);
    const pitchRun = [31, 31, 38, 31, 32, 32, 31, 29];
    for (const [j, t] of hits.entries()) {
      if (t >= end(b)) break;
      const gap = Math.min(hits[j + 1] ?? 16, end(b)) - t;
      const pitch = b === 139 ? 31 + j : (row === 16 || row === 10) && t >= 8
        ? pitchRun[(i * 2 + j) % 8] : root;
      const strength = half ? 77 : build ? 103 : t === 0 ? 127 : t % 4 === 0 ? 122 : 112;
      if (deepKick) {
        // Leave 19 ms for the release before the next transient. Only long
        // gaps use the stretched articulation, marked by a softer strike.
        const accent = half && gap < 6 ? 99 : strength;
        kick(b, t, pitch, accent, gap - .25);
      } else {
        kick(b, t, pitch, strength, Math.max(.18, Math.min(gap - .27, half ? 1.75 : 3.43)));
      }
    }
    if (b === 80 || b === 8 || b === 139) continue;
    const heavy = [2, 4, 6, 11, 14, 15, 16].includes(row);
    for (const t of half ? [8] : [4, 12]) {
      if (t + .02 < end(b) && (half || i >= 2 || row !== 10)) back(b, t + .02, 39, half ? 121 : t === 12 ? 111 : 100);
    }
    if (half || (heavy && i >= 4)) {
      for (const t of half ? (i % 2 ? [3, 11, 14, 15] : [5, 13]) : [7, 15])
        if (t < end(b) && i !== 7) snare(b, t + .03, 49, t === 14 ? 78 : 48);
    }
    const grid = shuffle ? triplets(4) : Array.from({ length: 16 }, (_, k) => k);
    for (const [k, t] of grid.entries()) {
      if (t >= end(b) || (b === 81 && t < 8)) continue;
      const off = shuffle ? k % 3 === 2 : k % 4 === 2;
      if (!off && k % 2 && !shuffle && !(heavy && i % 2 || i === 3 || half)) continue;
      if (!off && !heavy && !half && i < 4) continue;
      const v = off ? (half ? 78 : 114) : [58, 44, 66, 52][(k + b) % 4];
      hat(b, t + (k % 2 ? .052 : .012), 42, v, off && !half ? (shuffle || heavy && i % 2 ? .8 : 1.45) : .24);
    }
    if ((heavy && i >= 2) || row === 12 || row === 17)
      for (const t of [0, 4, 8, 12]) if (t < end(b)) ride(b, t, 51, t % 8 ? 71 : 90);
    if ((i === 3 || i === 7) && !shuffle) {
      for (const [j, t] of [9, 10, 12, 14, 15].entries())
        if (t < end(b)) tom(b, t, [55, 53, 50, 46, 43][j], 65 + j * 10);
    }
  }
  kick(140, 0, 31, 127, deepKick ? 7.75 : 4);
  // Buildups end before the radio, leaving real holes in the waveform.
  for (const [b, first, step, strength] of [
    [5, 8, 2, 43], [6, 0, 1, 69], [14, 8, 2, 64], [15, 0, 1, 75], [23, 4, 1, 72],
    [37, 0, 2, 45], [38, 0, 1, 61], [39, 0, .5, 85], [54, 8, 1, 76],
    [71, 8, 1, 70], [72, 0, 4, 39], [73, 0, 4, 46], [74, 0, 2, 52], [75, 0, 2, 61],
    [76, 0, 1, 59], [77, 0, 1, 68], [78, 0, .5, 83], [95, 4, 1, 78],
    [109, 0, 2, 55], [110, 0, 1, 68], [111, 0, .5, 79], [127, 6, 1, 74], [139, 0, .5, 71],
  ]) {
    for (let t = first; t < end(b); t += step) {
      const u = (t - first) / (end(b) - first);
      snare(b, t, 50 + Math.round(7 * u), strength + u * 19 + (t % 4 === 0 ? 14 : 0), step * .7);
    }
  }

  // G–D–G–Ab–G. First heard through a tiny speaker, later in five saws.
  // Each line is a bar of [onset, pitch, held length] triples.
  const hook = [
    [[0,79,2.4],[3,74,1.6],[6,79,3.8],[10,80,1.7],[12,79,3.4]],
    [[2,74,1.3],[4,77,1.6],[6,79,2.6],[9,82,4.4],[14,79,1.8]],
    [[0,75,5.4],[6,74,1.5],[8,70,2.3],[11,67,1.4],[14,70,1.6]],
    [[0,74,3.7],[4,75,1.7],[6,79,5.8],[13,77,1.4],[15,75,.9]],
    [[0,74,2.5],[3,70,1.6],[6,74,3.7],[10,77,2.6],[13,82,2.8]],
    [[0,81,5.8],[6,77,1.6],[8,72,2.6],[11,77,1.5],[14,79,1.8]],
    [[0,80,5.5],[6,79,1.7],[8,75,3.8],[12,72,1.7],[14,75,1.7]],
    [[0,74,3],[4,69,1.6],[6,72,2.8],[10,74,1.7],[12,78,3.7]],
  ];
  const answer = [
    [[0,79,4],[4,82,1.6],[6,86,4.8],[11,82,2],[14,79,1.7]],
    [[0,77,2],[3,79,2.6],[6,82,3.8],[10,80,1.5],[12,79,3.5]],
    [[0,75,3.8],[4,79,1.7],[6,82,3],[9,86,4],[14,82,1.8]],
    [[0,79,6],[6,77,1.5],[8,75,3.4],[12,74,1.8],[14,70,1.8]],
    [[0,74,2.6],[3,77,2.4],[6,82,4],[10,81,1.8],[12,77,3.6]],
    [[0,72,3.8],[4,77,1.5],[6,81,3.7],[10,84,3.6],[14,81,1.8]],
    [[0,79,4.8],[5,75,1.7],[7,72,3],[10,75,1.7],[12,79,3.6]],
    [[0,78,2.6],[3,74,1.7],[6,78,3.5],[10,81,1.6],[12,86,3.5]],
  ];
  for (let b = 0; b < 140; b++) {
    const row = Math.floor(b / 8), i = b % 8, [root, chordNotes, arpeggio] = chord(b);
    const anthem = [5, 6, 11, 14, 15].includes(row);
    const airy = row === 7 || row === 0;
    const motif = [6, 11, 15].includes(row) ? answer : hook;
    const phrase = row === 7 || row === 15 ? [2, 3, 0, 1, 4, 5, 6, 7][i] : i;
    const line = row === 0 || (row === 13 && i < 4) ? hook[[0,1,6,0,0,1,7,0][i]] : motif[phrase];
    for (const [j, [t, p, len]] of line.entries()) {
      if (t >= end(b)) break;
      const duration = Math.min(end(b) - t, len);
      const accent = j === 0 ? 124 : len > 3 ? 115 : 99;
      if (anthem || row === 8 || (row === 9 && i < 4)) {
        const lower = row === 8 || row === 9 || row === 5;
        lead(b, t, p - (lower ? 12 : 0), accent - (row === 9 ? 21 : 0), duration * .96);
        if ((row === 14 || row === 15 || (row === 6 && i >= 4)) && (len > 2 || t === 0)) {
          const harmony = [...chordNotes, ...chordNotes.map(n => n + 12)].filter(n => n <= p - 3);
          reply(b, t + .035, Math.max(...harmony), accent - 16, duration * .87);
        }
      }
      if (airy || (row === 13 && i < 4)) bell(b, t, p - 12, accent - 8, duration * .95);
      if (row === 0 && i < 4 || row === 13 && i < 4)
        chip(b, t, p, accent - 16, Math.min(.95, duration * .72));
    }

    if (airy || row === 8 || row === 9 || anthem || (row === 13 && i >= 4)) {
      if (end(b)) {
        for (const [j, n] of chordNotes.entries())
          pad(b, j * .055, n, (airy ? 98 : anthem ? 61 : 84) - j * 2, end(b) - .32);
      }
    }
    if ((row === 7 && i >= 3) || row === 8 || row === 9 || row === 15 ||
        (row === 13 && i >= 4) || (row === 0 && i >= 4) || row === 4 || row === 11) {
      const order = i % 2 ? [3,0,1,2,3,2,0,1,2,0,1,3,2,1,0,2] : [0,1,2,3,1,2,0,1,3,2,1,0,2,1,3,2];
      for (let t = 0; t < end(b); t++) {
        const rapid = row === 13 || (row === 9 && i > 3);
        if (!rapid && t % 4 === 3 && i % 2 === 0) continue;
        const v = (t % 3 === 0 ? 102 : 68) - (anthem || row === 4 ? 20 : 0);
        const p = arpeggio[order[t]] + (row === 4 ? -12 : 0);
        chip(b, t, p, v, rapid ? .39 : .7);
        if (rapid) chip(b, t + .5, arpeggio[order[(t + 3) % 16]] + (i >= 6 ? 12 : 0), v - 21, .35);
      }
    }

    if (row === 7 || row === 8 || row === 0 || row === 13 || row === 9) {
      if (!end(b)) continue;
      const eighths = row === 8 || (row === 9 && i < 4);
      const low = root > 36 ? root - 12 : root;
      bass(b, 0, low, airy ? 91 : 108, eighths ? 5.5 : end(b) - .3);
      if (eighths) {
        bass(b, 6, low + 12, 86, 1.7);
        bass(b, 8, low, 101, 4.7);
        if (end(b) > 14) bass(b, 14, low + (i % 2 ? 7 : 12), 88, 1.7);
      }
    } else if ([1, 2, 5, 10, 14, 16, 17].includes(row) && b !== 80 && b !== 139) {
      for (const t of [2, 6, 10, 14]) if (t < end(b) && (i % 4 !== 3 || t < 10))
        bass(b, t, root + 12, t === 10 ? 104 : 86, 1.45);
    }
    if ([3, 4, 12].includes(row) || (row === 16 && i >= 4)) {
      const steps = i % 2 ? [0,1,3,4,6,7,9,10,12,13,15] : [0,2,3,5,6,8,9,10,12,14,15];
      const grid = b >= 100 && b < 103 ? triplets(4) : steps;
      const intervals = i % 2 ? [12,0,19,12,0,12,13,0,7,12,0,0] : [0,12,0,0,12,0,15,12,0,19,12,0];
      for (const [j, t] of grid.entries()) {
        if (t >= end(b)) break;
        const strong = j % 3 === 1 || j === 0;
        acid(b, t, root + 12 + intervals[j], strong ? 123 : 79, Math.min(strong ? 1.71 : .68, (grid[j+1] ?? 16) - t - .08));
      }
    }

    // Stagger the chord hits against the four-on-the-floor, leaving a gap
    // for the hoover on every other bar.
    const chops = [[2, 5, 10, 14], [2, 6, 7, 11], [0, 3, 6, 10, 13], [2, 6, 9]];
    const early = [1, 2, 4, 10, 12, 16].includes(row);
    if ((early && b !== 80) || anthem || (row === 17 && b < 139) || (row === 0 && i >= 4)) {
      const cells = anthem ? [[2, 10], [6, 14], [2, 10, 14], [2, 6]][i % 4]
        : b >= 100 && b < 103 ? [8/3, 16/3, 32/3, 40/3]
        : [2, 10, 16].includes(row) && i % 2 ? [10, 14] : chops[i % 4];
      for (const [k, t] of cells.entries()) {
        if (t >= end(b)) continue;
        for (const [j, n] of chordNotes.entries()) {
          const pitch = j === 3 && !anthem ? n + 12 : n;
          stab(b, t, pitch, (anthem ? 79 : k % 2 ? 100 : 115) - j * 3, Math.min(.89, end(b) - t));
        }
      }
    }
  }
  for (const [b, t, n, length] of [
    [3, 6, 55, 9], [9, 12, 55, 3.8], [13, 11, 55, 4.7], [16, 0, 55, 6], [17, 0, 55, 9],
    [19, 0, 56, 8], [20, 6, 62, 3.4], [21, 0, 55, 9.5], [23, 0, 50, 5],
    [27, 10, 55, 5.6], [31, 0, 55, 5], [35, 0, 55, 7.7], [37, 7, 60, 6.7],
    [47, 12, 50, 3.8], [55, 0, 50, 7], [71, 8, 50, 5], [76, 0, 55, 13.5], [77, 0, 67, 11.6],
    [81, 0, 55, 9.4], [83, 0, 55, 5.2], [83, 6, 62, 3.5], [85, 0, 55, 9.4], [87, 0, 50, 9],
    [97, 0, 55, 6.5], [99, 0, 56, 5.6], [103, 0, 50, 7.5], [110, 0, 50, 12],
    [127, 6, 62, 7.4], [129, 0, 55, 9], [131, 0, 55, 6], [133, 0, 55, 9], [135, 0, 50, 6],
    [136, 0, 55, 9], [137, 0, 67, 7.5], [138, 0, 68, 6], [140, 0, 55, 10],
  ]) hoover(b, t, n, length > 7 ? 118 : 105, length);

  for (const b of calls) {
    // Consonants are noise bursts in the same group's formant processor.
    for (const [t, length, n, v] of [[1.63, 3.27, 45, 114], [5.45, 2.45, 43, 102],
      [8.52, 2.21, 46, 123], [10.78, 2.32, 43, 116]]) radio(b, t, n, v, length);
  }
  for (const [b, until] of rises) sweep(b, 0, 60, until - b > 3 ? 115 : 99, (until - b) * 16 - .1);
  for (let b = 0; b < 140; b += 4) {
    if (![4, 28, 60, 76, 80, 104].includes(b)) crash(b, 0, 49, b % 8 ? 74 : 108);
  }
  for (const b of [0, 4, 56, 64, 76, 104, 140]) boom(b, 0, chord(b)[0], b === 0 || b === 140 ? 116 : 88);
  for (const b of [81, 140]) crash(b, 0, 49, 118);
  for (const p of chord(140)[1]) stab(140, 0, p, 118, 4);
  for (const [t, p, len] of hook[0]) bell(141, t, p - 12, 95 - 3 * t, len);
  for (const [j, p] of [79, 74, 67, 62, 55, 43].entries()) chip(142, j, p, 79 - j * 7, .69);

  for (const [id, bank] of Object.entries(banks)) {
    bank.clips.sort((a, b) => a.beat - b.beat);
    for (const pattern of bank.patterns) {
      pattern.notes.sort((a, b) => a.beat - b.beat || a.note - b.note);
      const off = new Map();
      for (const { beat, duration, note } of pattern.notes) {
        assert((off.get(note) ?? 0) <= beat, 'Overlapping ' + id + ' note ' + note + ' at ' + beat + ' in ' + pattern.name);
        off.set(note, round(beat + duration));
      }
    }
  }
  return banks;
}
