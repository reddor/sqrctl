// December Calling. Bar numbers start at zero. Each row is an eight-bar Live scene.
import assert from 'node:assert/strict';

export const bpm = 108;
const chart = [
  ['First ring',     'Ddbbeesa'],
  ['December',       'Ddbbeesa'],
  ['Two voices',     'Ddbbegsa'],
  ['One a.m.',       'Ddbbeesa'],
  ['The message',    'DfbBegsa'],
  ['December II',    'Ddbbeesa'],
  ['On the line',    'Ddbbegsa'],
  ['Empty platform', 'Ddbbeesa'],
  ['Last train',     'DfbBegsa'],
  ['December III',   'Ddbbeesa'],
  ['Choir',          'DfbBegsa'],
  ['Call back',      'Ddbbeesa'],
  ['Goodnight',      'DdbbeaDx'],
];
export const sections = chart.map(([name], row) => ({ name, beat: row * 32, length: 32 }));
export const beats = 32 * sections.length;
const breaks = new Set([23, 39, 55, 71, 87, 101]);
export const fills = [...sections.slice(0, -1).map(s => s.beat / 4 + 7), 101]
  .map(bar => [bar, breaks.has(bar) ? 1.75 : 2.75]);

// Bass note, fifth or alternate bass, inverted keyboard triad, string voicing.
// The top string steps from F# to E and comes home through D and C#.
const chords = {
  D: [38, 33, [57, 62, 66], [50, 57, 62, 66]], // D
  d: [38, 33, [57, 61, 66], [50, 57, 61, 66]], // Dmaj7
  f: [42, 33, [57, 62, 66], [50, 57, 62, 69]], // D/F#
  b: [35, 42, [59, 62, 66], [47, 54, 62, 69]], // Bm7
  B: [33, 42, [59, 62, 66], [54, 59, 62, 69]], // Bm/A
  e: [40, 35, [55, 59, 64], [52, 59, 62, 67]], // Em7
  g: [43, 38, [55, 59, 64], [55, 59, 62, 64]], // G6
  s: [33, 40, [57, 62, 64], [52, 57, 62, 67]], // A7sus4
  a: [33, 40, [57, 61, 64], [52, 57, 61, 67]], // A7
  x: [38, 33, [57, 62, 66], [50, 59, 64, 66]], // D6/9
};
const changes = chart.map(([, line]) => line).join('');
const round = v => Math.round(v * 10000) / 10000;

// Each line is two bars. Tuples are onset and length in beats, MIDI key and touch.
// A descending bell figure answers the upward leap of the sung part.
const chimes = [
  [[0,.67,76,101], [.75,.4,69,76], [1.5,.36,66,79], [2,1.28,74,107],
   [3.5,.33,69,68], [4,.7,73,87], [5,.36,71,84], [5.5,1.34,69,95], [7,.4,64,69], [7.5,.36,66,81]],
  [[0,.64,74,103], [.75,.42,69,73], [1.5,.35,66,74], [2,1.29,71,97],
   [3.5,.4,66,77], [4,.49,69,90], [4.75,.48,66,74], [5.5,1.56,62,94]],
  [[0,.68,78,94], [.75,.4,71,75], [1.5,.35,67,81], [2,1.25,76,104],
   [3.5,.41,71,72], [4,.75,74,96], [5,.37,71,81], [5.5,1.17,67,94], [7,.37,66,80], [7.5,.38,67,68]],
  [[0,.71,69,95], [1,.41,74,86], [1.5,.41,76,92], [2,1.25,79,98],
   [3.5,.33,76,85], [4,1.38,73,94], [5.5,.45,71,83], [6,1.03,69,98]],
];
const chorus = [
  [[0,.62,66,100], [.75,.65,69,92], [1.5,1.31,74,111], [3,.39,71,84], [3.5,1.17,69,98],
   [5,.38,66,86], [5.5,.38,64,75], [6,1.36,66,97]],
  [[0,.64,66,95], [.75,.61,69,91], [1.5,1.26,74,106], [3,.38,71,87], [3.5,.81,73,96],
   [4.5,.39,74,89], [5,.4,76,93], [5.5,1.21,78,109], [7,.37,76,87], [7.5,.37,74,83]],
  [[0,1.21,71,107], [1.5,.37,67,87], [2,.68,69,92], [2.75,.57,71,95], [3.5,1.26,76,105],
   [5,.37,74,93], [5.5,.39,71,81], [6,1.18,67,94]],
  [[0,.59,64,94], [.75,.58,69,96], [1.5,1.15,71,101], [3,.36,69,84], [3.5,.83,74,102],
   [4.5,.74,73,96], [5.5,.41,71,87], [6,1.42,69,105]],
];
const highEnding = [
  [[0,.89,71,103], [1,.39,74,88], [1.5,.35,76,86], [2,1.26,79,108], [3.5,1.38,76,99],
   [5,.38,74,92], [5.5,.37,71,88], [6,.91,69,91], [7,.44,67,82]],
  [[0,.7,69,101], [.75,.58,71,95], [1.5,1.24,74,109], [3,.36,71,86], [3.5,1.03,76,107],
   [4.75,.58,73,93], [5.5,1.32,69,99]],
];
const verse = [
  [[.5,.43,57,79], [1,.38,62,93], [1.5,.63,64,81], [2.25,.4,66,88], [3,.82,64,92],
   [4,.44,62,82], [4.5,1.03,61,97], [6,.71,57,86]],
  [[.25,.36,59,86], [.75,.42,62,81], [1.5,.67,66,102], [2.25,.42,66,78], [3,.96,69,96],
   [4.5,.35,66,88], [5,.36,64,75], [5.5,1.32,62,97], [7.5,.34,59,69]],
  [[0,.72,64,92], [1,.4,64,78], [1.5,.72,67,100], [2.5,.35,66,88], [3,.73,64,92],
   [4.25,.38,62,71], [4.75,.43,64,90], [5.5,.91,59,87], [6.5,.62,55,80]],
  [[.5,.37,57,85], [1,.39,59,91], [1.5,.79,62,101], [2.5,.37,64,84], [3,1.11,67,96],
   [4.5,.4,66,77], [5,1.38,64,96], [7,.36,61,79]],
];
const lift = [
  [[0,.58,62,97], [.75,.45,66,89], [1.5,.65,69,97], [2.5,.36,66,83], [3,.51,64,76],
   [4,.41,62,93], [4.5,.37,64,85], [5,.71,66,92], [5.75,1,69,96]],
  [[.5,.39,62,80], [1,.39,66,92], [1.5,.72,71,99], [2.5,.41,71,81], [3,1.24,69,96],
   [4.5,.41,66,89], [5,.38,62,78], [5.5,1.23,64,99], [7,.42,66,89]],
  [[0,.86,67,97], [1,.39,71,89], [1.5,.85,74,103], [2.5,.38,71,81], [3,.56,69,89],
   [4,.94,67,94], [5,.41,66,86], [5.5,.39,67,89], [6,1.36,71,101]],
  [[0,.67,69,101], [1,.36,67,77], [1.5,.83,64,97], [2.5,.37,67,85], [3,.81,69,97],
   [4,.39,71,85], [4.5,.46,73,94], [5,1.57,76,108]],
];

export function score() {
  const banks = {};
  function lane(id) {
    const bank = banks[id] = { slots: sections.map(() => null), patterns: [], clips: [] };
    return (bar, offset, note, velocity, duration = .12) => {
      const row = Math.floor(bar / 8), scene = sections[row], beat = round(bar % 8 * 4 + offset);
      assert(scene && beat >= 0 && beat < 32 && note >= 0 && note <= 127 && Number.isInteger(note), id);
      assert(velocity >= 1 && velocity <= 127 && duration > 0, id);
      if (!bank.slots[row]) {
        const key = bank.slots[row] = 'row-' + (row + 1);
        bank.patterns.push({ id: key, name: scene.name, length: 32, loop: true, notes: [] });
        bank.clips.push({ id: key, pattern: key, beat: scene.beat, length: 32, loop: false });
      }
      const pattern = bank.patterns.find(p => p.id === bank.slots[row]);
      pattern.notes.push({ beat, note, velocity: Math.round(velocity), duration: round(Math.min(duration, 32 - beat)), channel: 0 });
    };
  }
  const kick = lane('kick'), snare = lane('snare'), clap = lane('clap'), hat = lane('hat');
  const sleigh = lane('sleigh'), tom = lane('tom'), crash = lane('crash'), bass = lane('bass');
  const pad = lane('pad'), chops = lane('chops'), keys = lane('keys'), strings = lane('strings');
  const bell = lane('bell'), lead = lane('lead'), choir = lane('choir'), flute = lane('flute');
  const phrase = (play, bar, notes, scale = 1, transpose = 0, lag = 0) => {
    for (const [at, length, note, v] of notes) play(bar, at + lag, note + transpose, scale * v, length);
  };

  for (let bar = 0; bar < changes.length; bar++) {
    const row = Math.floor(bar / 8), i = bar % 8;
    const refrain = [1, 2, 5, 9, 10].includes(row);
    const interlude = [0, 6, 11, 12].includes(row);
    const sparse = row === 7 && i < 4, coda = bar >= 102;
    const fill = i === 7 && !coda;
    const stop = breaks.has(bar);
    const until = stop ? 2.96 : fill ? 3.5 : 4;
    const light = row === 3 || row === 7 || bar >= 100;
    const [root, fifth, triad, bed] = chords[changes[bar]];
    const [next] = chords[changes[bar + 1] ?? 'D'];
    const energy = sparse ? .56 : light ? .86 : refrain ? 1 : .94;

    // Machine pulse, with the backbeat a few milliseconds behind the kick.
    if (!coda) {
      if (!sparse) {
        const feet = light ? [0, 2, 2.5] : i % 4 === 3 ? [0, 1, 1.5, 2, 3] : [0, 1, 2, 2.5, 3];
        for (const t of feet) {
          if (t >= until || (t === 2.5 && (fill || i % 2))) continue;
          kick(bar, t, 36, energy * (t % 1 ? 76 : [121, 93, 113, 95][t]));
        }
        if (i === 5 && !light) kick(bar, 3.75, 36, 68);
        for (const t of [1, 3]) {
          if (t >= until || (fill && t === 3 && !light)) continue;
          snare(bar, t + .012, 55, (t === 1 ? 113 : 107) * energy);
          if (!light || i % 2) {
            clap(bar, t - .012, 39, 57 * energy, .019);
            clap(bar, t + .022, 40, (refrain ? 102 : 86) * energy);
          }
        }
        if ([3, 6].includes(i)) snare(bar, 2.76, 54, 38 * energy);
        if (fill || stop) {
          const notes = stop ? [[1.75, 52], [2.25, 47], [2.5, 42]] : [[2.75, 50], [3, 47], [3.5, 42]];
          if (bar === 71 || bar === 87) notes.unshift([1.51, 54]);
          if (bar === 79) notes.push([3.75, 40]);
          notes.forEach(([at, n], j) => tom(bar, at, n, (114 - 13 * (notes.length - 1 - j)) * energy));
          if (stop) snare(bar, 2.01, 55, 86);
        }
      }
      for (let t = 0; t < until; t += .5) {
        const up = t % 1 !== 0;
        if (!sparse) {
          const open = up && (t === 3.5 || (t === 1.5 && i % 2 === 1));
          hat(bar, t + .004, open ? 46 : 42, [79, 91, 51, 84, 72, 90, 53, 105][t * 2] * energy, open ? .34 : .076);
        }
        if ((row !== 3 || i >= 4) && (!sparse || up)) {
          const accent = [98, 71, 112, 78, 93, 73, 118, 83][t * 2];
          const shell = [62, 63, 61, 64, 62, 61, 63, 60][(t * 2 + i * 3) % 8];
          sleigh(bar, t + (up ? .022 : .008), shell, accent * energy * (sparse ? .74 : 1));
        }
      }
      if (!light && !fill && i % 4 === 1) hat(bar, 3.257, 42, 49, .063);
      if (i === 0 && !light && bar !== 0) crash(bar, .006, 49, refrain ? 98 : 74);

      // The short octave pickup belongs to the current chord. On the way
      // into a new bass note the last eighth walks to it instead.
      if (sparse) {
        bass(bar, 0, root, 83, 3.19);
      } else {
        const walk = { 33: 35, 35: 37, 38: 37, 40: 38, 42: 40, 43: 42 }[next];
        const line = i % 2
          ? [[0,root,.87,116], [1,root,.33,87], [1.5,fifth,.41,91], [2,root,.92,109],
             [3,root+12,.31,82], [3.5,walk,.4,96]]
          : [[0,root,1.21,118], [1.5,root,.35,91], [2,root,.44,107], [2.5,root+12,.33,81],
             [3,fifth,.38,96], [3.5,next === root ? root : walk,.32,87]];
        // Descending D–C#–B and rising B–C#–D–E pickups on the returns.
        if ([17, 41, 73, 89].includes(bar)) line.splice(4, 2, [3,38,.36,99], [3.5,37,.4,93]);
        if ([19, 43, 75, 91].includes(bar)) line.splice(3, 3, [2,35,.83,107], [3,37,.42,94], [3.5,38,.39,99]);
        if (bar === 77 || bar === 85) line.splice(4, 2, [3,43,.4,96], [3.5,40,.35,92]);
        for (const [at, note, length, v] of line) {
          if (at >= until || (light && at === 2.5) || (fill && at >= 2.5)) continue;
          bass(bar, at + .006, note, v * (light ? .9 : 1), Math.min(length, until - at));
        }
      }
    }

    // Sustain common tones across the bar line. Only the changing voices
    // move under the syncopated, faster keyboard part.
    for (const [j, note] of bed.entries()) {
      if (i % 2 && chords[changes[bar - 1]][3].includes(note)) continue;
      const hold = !(i % 2) && chords[changes[bar + 1]][3].includes(note);
      const length = hold ? 7.83 : 3.86;
      pad(bar, .008 * j, note, [79, 89, 84, 81][j] * (sparse ? .73 : 1), length - j * .01);
    }
    if (coda) continue;
    if (!sparse && bar < 101) {
      const rhythm = light ? [[1.5, 72], [3, 66]] : i % 2
        ? [[.5, 81], [1.5, 77], [2.75, 61]] : [[.5, 89], [1.5, 77], [3, 82]];
      for (const [at, v] of rhythm) {
        if (at >= until - .12) continue;
        triad.forEach((n, j) => chops(bar, at + j * .007, n, v - j * 4, at === 3 ? .49 : .32));
      }
    }
    if (!interlude || row === 6 || i % 2 === 0) {
      const piano = [root >= 42 ? root : root + 12, ...triad];
      if (sparse) piano.push(bed[3] + 12);
      piano.forEach((n, j) => keys(bar, j * (sparse ? .055 : .017), n, (sparse ? 102 : light ? 85 : 71) - j * 4,
        (sparse ? 3.57 : 1.49) - j * .046));
      if ((light || row === 4 || row === 8) && !fill) {
        keys(bar, 2.51, triad[1] + 12, 65, .42);
        keys(bar, 3.04, triad[0] + 12, 63, .73);
      }
    }
  }

  // The keyboard hook is doubled one octave below, with the softer
  // whistle arriving after the hammer and staying up through the gaps.
  for (const bar of [0, 48, 88, 96]) {
    const count = bar === 96 ? 2 : 4;
    for (let j = 0; j < count; j++) {
      const line = chimes[j];
      phrase(bell, bar + 2 * j, line, bar === 96 ? .89 : 1);
      phrase(flute, bar + 2 * j, line, .95, -12, .027);
    }
  }
  for (const bar of [8, 16, 40, 72, 80]) {
    for (let j = 0; j < 4; j++) {
      const line = j >= 2 && [16, 80].includes(bar) ? highEnding[j - 2] : chorus[j];
      phrase(lead, bar + j * 2, line, bar === 8 ? .96 : 1, 0, .016);
      if ([16, 40, 80].includes(bar)) phrase(flute, bar + j * 2, line, .62, -12, .034);
    }
    // Leave room between the lines for little answering peals.
    phrase(bell, bar + 1, [[2.5,.42,81,73], [3,.29,78,69], [3.5,.35,76,75]]);
    phrase(bell, bar + 3, [[1.5,.71,78,76], [2.5,.68,81,65]]);
    phrase(bell, bar + 5, [[2.5,.4,74,74], [3,.41,71,70], [3.5,.42,67,62]]);
    phrase(bell, bar + 7, [[2,.65,76,88], [2.75,.43,73,77], [3.5,.35,69,82]]);
  }
  for (const bar of [24, 56]) {
    for (let j = 0; j < 4; j++) {
      const line = verse[j];
      phrase(lead, bar + j * 2, bar === 56 && j < 2 ? line.slice(1) : line, .98, 0, .034);
      phrase(lead, bar + 8 + j * 2, lift[j], 1, 0, .018);
      if (bar === 56 && j >= 2) phrase(flute, bar + 8 + j * 2, lift[j], .59, 0, .043);
    }
    for (const j of [1, 5, 9, 13]) {
      phrase(bell, bar + j, j % 8 === 1 ? [[2.75,.4,69,64], [3.5,.39,73,70]] :
        [[2.75,.35,71,68], [3.25,.48,74,61]]);
    }
    phrase(bell, bar + 15, [[1,.37,76,86], [1.5,.37,79,80], [2,.78,81,89]]);
  }

  // The high strings take the other side of the melody. The last two
  // refrains exchange a sustained descant for shorter three-part answers.
  for (const bar of [4, 12, 20, 36, 44, 52, 68, 76, 84, 92]) {
    phrase(strings, bar, [[0,3.45,71,86], [3.5,1.35,74,82], [5,2.77,76,91],
      [8,2.89,79,86], [11,1.42,76,84], [12.5,3.16,73,90]]);
  }
  for (const bar of [16, 40, 48, 72, 80, 88]) {
    phrase(strings, bar, [[0,3.44,69,85], [3.5,2.38,73,73], [6,1.69,76,82],
      [8,4.93,74,89], [13,1.35,73,82], [14.5,1.25,69,76]]);
  }
  for (const bar of [16, 40, 72, 80, 88]) {
    const parts = [[0,1.5,[62,66,69]], [3.5,2.18,[61,66]], [8,1.48,[59,62]],
      [9.5,1.28,[62,66]], [13.5,1.79,[69,74]], [16,1.28,[62,67]], [19.5,1.25,[67,71]],
      [22,1.39,[59,64]], [24,2.61,[62,67]], [27.5,1,[64,69]], [28.5,2.9,[61,64]]];
    for (const [at, length, chord] of parts) {
      if ((bar === 40 || bar === 72) && at < 13) continue;
      chord.forEach((n, j) => choir(bar, at + .046 + j * .017, n, (bar === 80 ? 88 : 73) - 5 * j, length - .08));
    }
  }
  for (const bar of [49, 53, 89, 93]) {
    phrase(lead, bar, bar % 8 === 1 ? [[.5,.83,66,85], [1.5,.69,69,87], [2.5,1.1,74,92]] :
      [[.5,.71,67,84], [1.5,.62,71,88], [2.5,1.1,76,89]]);
  }
  phrase(bell, 100, [[0,.65,78,89], [.75,.43,71,72], [1.5,.38,67,77], [2,1.3,76,99],
    [4,.76,73,89], [5,.42,71,77], [5.5,.69,69,83], [7,.46,64,71], [7.5,.36,66,80]]);
  phrase(lead, 100, [[0,.65,67,93], [.75,.51,71,90], [1.5,1.32,76,99], [3,.39,74,81],
    [3.5,1.14,69,92], [5,.38,67,77], [5.5,1.19,64,84]]);
  bass(102, 0, 38, 102, 5.48);
  for (const [j, n] of [38, 50, 57, 62, 66, 69].entries()) keys(102, .077 * j, n, 91 - j * 6, 5.1 - j * .1);
  phrase(bell, 102, [[0,1.31,74,97], [1.5,.58,69,71], [2,.62,76,63], [3,2.44,78,71]]);
  phrase(flute, 102, [[0,4.25,62,92]]);
  sleigh(102, 0, 62, 81);

  for (const [id, bank] of Object.entries(banks)) {
    bank.patterns.sort((a, b) => bank.slots.indexOf(a.id) - bank.slots.indexOf(b.id));
    bank.clips.sort((a, b) => a.beat - b.beat);
    assert(bank.patterns.flatMap(p => p.notes).length <= 1024, id);
    for (const p of bank.patterns) {
      p.notes.sort((a, b) => a.beat - b.beat || a.note - b.note);
      const release = new Map();
      for (const { note, beat, duration } of p.notes) {
        assert((release.get(note) ?? 0) <= beat, `${id} / ${p.name} overlaps ${note} at ${beat}`);
        release.set(note, round(beat + duration));
      }
    }
  }
  return banks;
}
