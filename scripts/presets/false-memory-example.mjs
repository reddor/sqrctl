import assert from 'node:assert/strict';
import { falseMemory } from './false-memory.mjs';
import { packExample } from './pack-example.mjs';

const slug = 'false-memory';
const sections = ['Login', 'Food court', 'Night bus', 'Skyline', 'Sign out']
  .map((name, i) => ({ name, beat: i * 16, length: i === 4 ? 8 : 16 }));

function score() {
  const parts = new Map();
  function part(id, gain, pan = 0, source) {
    const notes = [];
    parts.set(id, { notes, gain, pan, source });
    return (beat, pitches, duration, velocity) => {
      for (const note of [pitches].flat()) notes.push({ beat, note, duration, velocity, channel: 0 });
    };
  }
  const glass = part('liquid-crystal', .94, -.05), tape = part('rental-car', .92, .09);
  const keys = part('read-receipt', .74, .11), organ = part('infinite-lobby', .76, -.17);
  const bell = part('ghost-login', .61, .12), tiles = part('pool-tiles', 1.03, .15);
  const wire = part('fiber-optic', .53, -.16), harp = part('origami', .84, -.14);
  const slap = part('carbon', .84), sub = part('tunnel', .78);
  const whistle = part('fire-escape', .78, .06), brass = part('chrome', .86, -.08);
  const rain = part('pastel-rain', .49, .15), choir = part('scanlines', .58, -.1);
  const pump = part('sunset', .69), train = part('last-train', .46);
  assert.equal(parts.size, falseMemory.length);
  // The rhythm section uses existing drum presets. All melodic parts come
  // from the new bank, including the two basses and the beat-synced pad.
  const kick = part('kick', 1.23, 0, 'prom-aerobics'), snare = part('snare', .77, 0, 'prom-hangar');
  const hats = part('hats', .54, .12, 'miami-razor-hat'), snap = part('snap', .57, -.08, 'night-ferry-snap');
  const line = (play, start, notes) => {
    for (const [beat, note, length, velocity] of notes) play(start + beat, note, length, velocity);
  };
  // Root, close upper voices. The opening major ninth returns with a
  // different bass note when the half-time groove switches to four kicks.
  const c = [36, [55, 59, 62, 64]], d = [38, [54, 57, 59, 64]], em = [40, [55, 59, 62, 66]];
  const bm = [35, [54, 57, 59, 62]], am = [33, [55, 59, 60, 64]], g = [31, [55, 59, 62, 69]];
  const changes = [c, d, em, bm, am, bm, c, d, em, g, c, bm, c, d, em, g, c, em];
  for (const [i, [root, chord]] of changes.entries()) {
    const t = i * 4, cut = i % 4 === 3;
    if (i < 4 || i >= 16) {
      const play = i < 4 ? glass : tape;
      [root + 12, ...chord].forEach((n, k) => play(t + k * .036, n, 3.32 - k * .036, [93, 77, 89, 84, 111][k]));
      if (i < 2) train(t, [root + 24, chord[1]], 3.5, 85);
      if (i === 2 || i === 3) rain(t + .5, chord.slice(0, 3), 2.98, 79);
      if (i === 17) glass(t + .5, [71, 78], 2.65, 77);
      continue;
    }
    const half = i < 8;
    for (const offset of half ? [0, 1.75, 2.75, 3.5] : [0, 1, 2, 3]) {
      if (!cut || offset < 3) kick(t + offset, 36, .05, offset % 1 ? 93 : 119);
    }
    for (const offset of half ? [2] : [1, 3]) {
      snare(t + offset + .018, 38, .05, half ? 116 : 98);
      if (i >= 8) snap(t + offset, 39, .17, 91);
    }
    for (let h = 0; h < (cut ? 6 : 8); h++) {
      hats(t + h * .5 + (h % 2 ? .014 : 0), 42, .04, h % 2 ? 99 : 59);
      if (h === 3 || (h === 6 && half)) hats(t + h * .5 + .27, 42, .03, 52);
    }
    if (half) {
      for (const [beat, interval, length, velocity] of [[0, 0, .68, 109], [.79, 12, .14, 70],
        [1.5, 7, .17, 81], [1.75, 0, .49, 112], [2.77, 12, .27, 119], [3.5, 7, .21, 86]]) {
        if (!cut || beat < 3) slap(t + beat, root + interval, length, velocity);
      }
      organ(t + .51, chord.slice(0, 3), .29, 103); organ(t + 2.25, chord.slice(1), .42, 87);
      keys(t, chord, cut ? 1.9 : 2.85, 82);
    } else {
      sub(t + .22, root, 1.46, 100); sub(t + 1.75, root, cut ? 1.1 : 1.96, 95);
      pump(t, chord.slice(0, 3), cut ? 2.77 : 3.62, 94);
      if (i < 12) {
        const order = [0, 2, 1, 3, 2, 1, 0, 3];
        order.forEach((v, k) => {
          if (!cut || k < 5) wire(t + k * .5 + .25, chord[v] + 12, .17, k % 3 ? 77 : 103);
        });
      } else {
        brass(t + .48, chord.slice(0, 3), .38, 101);
        brass(t + 1.48, chord.slice(1), .29, 95);
        choir(t, chord.slice(0, 3), 3.14, 79);
      }
    }
  }
  const chime = [[.81, 76, .28, 73], [1.51, 83, .67, 93], [2.73, 78, .39, 82]];
  line(bell, 0, chime); line(bell, 64, chime);
  line(harp, 8, [[.25, 71, .72, 98], [.75, 74, .55, 82], [1.25, 78, .81, 94],
    [2.75, 79, .37, 87], [3.5, 78, .33, 99], [4, 74, 1.32, 113], [6.5, 69, .34, 86], [7, 71, .61, 110]]);
  line(tiles, 16, [[.75, 72, .29, 108], [1.25, 76, .43, 91], [2.5, 71, .29, 104], [3.5, 67, .18, 83],
    [4.25, 66, .32, 115], [5, 71, .54, 102], [6.5, 74, .21, 94], [7, 69, .31, 83],
    [9, 67, .18, 86], [9.5, 72, .34, 111], [11.25, 76, .18, 97], [12, 78, .41, 101], [13.5, 76, .25, 80]]);
  line(brass, 32, [[0, [59, 67], .68, 113], [1.75, [66, 71], .51, 97], [4, [62, 71], 1.06, 110],
    [6.75, 69, .37, 91], [8, [64, 67], .98, 109], [10.5, [59, 64], .33, 101], [12, [59, 66], 1.6, 116]]);
  line(whistle, 47, [[.25, 69, .42, 87], [.75, 71, .24, 97], [1, 71, .83, 112], [2, 76, .57, 101], [3, 79, 1.21, 108],
    [4.75, 78, 1.62, 116], [6.75, 76, .33, 99], [7.25, 74, .47, 88], [8.25, 71, .38, 91],
    [9, 79, .92, 113], [10.25, 83, .68, 118], [11.5, 78, .61, 105], [12.5, 76, .34, 89], [13, 74, 1.73, 110]]);
  return parts;
}

export function falseMemoryExample(write) {
  for (const preset of falseMemory) write(`examples/preset-packs/${slug}/${preset.id.slice(7)}.preset.json`, preset);
  write(`examples/${slug}.json`, packExample({
    title: 'False Memory · Wish You Were Here in 2086',
    description: 'A slow-motion shopping mall turns into a night drive. Sixteen six-operator FM voices and four drum tracks. Solo the first sixteen strips to audition the new presets.',
    bpm: 100, sections, tail: 6, parts: score(), prefix: 'memory-', makeup: 6,
  }));
}
