import assert from 'node:assert/strict';
import { packExample } from './pack-example.mjs';
import { promNight } from './prom-night.mjs';

const slug = 'prom-night-86', bpm = 120;
const sections = ['Slow dance', 'Chase scene', 'Sax break', 'Keytar solo', 'Mandatory key change', 'Freeze frame']
  .map((name, i) => ({ name, beat: i * 16, length: i === 5 ? 4 : 16 }));

// Each section is also a Live row. Empty slots let another instrument take over.
function score() {
  const parts = new Map();
  function part(id, gain, pan = 0) {
    const notes = [];
    parts.set(id, { gain, pan, notes });
    return (beat, pitches, duration, velocity) => {
      for (const note of [pitches].flat()) notes.push({ beat, note, duration, velocity, channel: 0 });
    };
  }
  const kick = part('aerobics', 1.18), snare = part('hangar', .85), tom = part('hex-appeal', .72, .07);
  const chase = part('night-drive', 1.05), slap = part('slap-bracelet', 1.04);
  const piano = part('after-hours', .77, -.12), bell = part('mall-fountain', .68, .18);
  const mallet = part('poolside', .78, -.21), arp = part('laserdisc', .41, .18);
  const pad = part('vhs-sunset', .49), strings = part('slow-dance', .49, -.09), choir = part('hairspray', .48, .1);
  const horns = part('shoulder-pads', 1.06, -.15), hit = part('freeze-frame', .97);
  const sax = part('midnight', 1.18, .07), solo = part('parking-lot', .76);

  // Bass, upper voices and a close triad for the brass / arpeggiator.
  const cm = [36, [55, 58, 62, 63], [55, 60, 63]], ab = [32, [55, 58, 60, 63], [56, 60, 63]];
  const fm = [29, [53, 56, 60, 63], [53, 56, 60]], bb = [34, [53, 58, 60, 62], [53, 58, 62]];
  const eb = [39, [55, 58, 62, 65], [55, 58, 63]], gm = [31, [53, 55, 58, 62], [55, 58, 62]];
  const verse = [cm, ab, fm, bb], chorus = [eb, bb, cm, ab];
  const chart = [...verse, ...verse, ab, gm, fm, bb, ...chorus, ...chorus];
  for (const [bar, [low, upper, triad]] of chart.entries()) {
    const t = bar * 4, shift = bar >= 16 ? 2 : 0, bass = low + shift;
    const chord = upper.map(n => n + shift), stab = triad.map(n => n + shift);
    const fill = bar % 4 === 3;
    if (bar < 4) {
      [bass + 12, ...chord].forEach((n, i) => piano(t + i * .044, n, 3.42 - i * .044, 80 + i * 7));
      pad(t, [bass + 12, ...chord.slice(1, 3)], 3.6, 74);
      if (bar >= 2) choir(t, stab, 3.35, 83);
      continue;
    }
    const bridge = bar >= 8 && bar < 12;
    const kicks = bridge ? [0, 1.75, 2.5] : [0, 1.5, 2, 3.5];
    for (const beat of kicks) if (!fill || beat < 2.5) kick(t + beat, 36, .05, beat % 1 ? 98 : 120);
    snare(t + 1.016, 38, .05, 113);
    if (!fill) snare(t + 3.016, 38, .05, 119);
    if (bridge) {
      for (const [beat, interval, velocity] of [[0, 0, 116], [.75, 12, 102], [1.5, 7, 78], [1.75, 0, 114], [2.5, 12, 116], [3.25, 7, 81]]) {
        if (!fill || beat < 3) slap(t + beat, bass + interval, beat === 0 ? .54 : .185, velocity);
      }
      piano(t + .5, chord, .51, 91); piano(t + 2.27, chord.slice(1), .35, 77);
      choir(t, stab, 2.95, 62);
      continue;
    }
    for (const [i, offset] of [0, 12, 0, 7, 0, 12, 7, 12].entries()) {
      if (!fill || i < 6) chase(t + i * .5, bass + offset, i % 2 ? .21 : .39, [113, 90, 97, 82][i % 4]);
    }
    if (bar < 8 || bar >= 16) arp(t, stab, fill ? 2.46 : 3.93, bar < 8 ? 99 : 74);
    if (bar < 8) {
      pad(t, chord.slice(1), 3.42, 63);
      horns(t + .74, stab, .41, 118); horns(t + 1.5, stab, .34, 96);
      if (!fill) horns(t + 3, stab.map(n => n + (n === stab[0] ? 12 : 0)), .43, 107);
    } else {
      strings(t, chord.slice(1), fill ? 2.46 : 3.54, 75);
      horns(t + 1.5, stab, .31, 98);
      if (!fill) horns(t + 3.5, stab, .31, 106);
      if (bar >= 16) choir(t, stab, 2.86, 63);
    }
  }
  function line(play, start, notes, shift = 0) {
    for (const [beat, pitch, length, velocity] of notes) play(start + beat, pitch + shift, length, velocity);
  }
  line(bell, 0, [[.75, 79, .37, 89], [1.5, 74, .44, 75], [2.25, 75, 1.29, 100],
    [5.5, 72, .42, 89], [6.25, 70, .31, 78], [7, 67, 1.31, 93], [10.5, 68, 1.12, 87], [12, 74, 1.76, 104]]);
  line(sax, 32, [[.23, 67, 1.05, 108], [1.5, 70, .32, 92], [2, 72, 1.66, 117], [4, 74, .39, 109],
    [4.5, 70, .37, 89], [5, 67, .94, 103], [7.75, 63, .21, 86], [8, 65, .71, 111],
    [9, 68, .37, 104], [9.5, 72, 1.77, 123], [11.5, 75, .41, 102], [12, 74, 1.76, 114]]);
  line(mallet, 24, [[2, 77, .44, 104], [2.75, 72, .34, 92], [4, 70, .61, 108],
    [11.5, 75, .2, 97], [12, 80, .24, 107], [14, 79, .32, 111], [14.5, 77, .28, 83], [15, 74, .46, 99],
    [19.25, 72, .24, 95], [21, 77, .27, 105], [21.75, 74, .32, 94]]);
  const hook = [[0, 75, .64, 117], [.75, 70, .35, 93], [1.25, 72, .23, 87], [1.5, 79, 1.44, 119],
    [3.25, 77, .57, 98], [4.25, 74, .42, 114], [5, 70, 1.23, 102], [6.75, 72, .41, 89],
    [7.5, 74, .39, 105], [8, 75, 1.14, 115], [9.25, 79, .23, 95], [9.5, 82, 1.34, 120],
    [11, 79, .44, 98], [11.5, 75, .37, 96], [12, 72, 1.65, 112]];
  line(solo, 48, hook); line(solo, 64, hook, 2);
  for (const end of [16, 32, 48, 64, 80]) {
    snare(end - 2, 38, .05, 121);
    if (end === 16 || end === 64) snare(end - 1.75, 38, .05, 73);
    const fill = end === 80 ? [62, 60, 57, 53, 50, 45] : [60, 55, 48, 43];
    fill.forEach((pitch, i) => tom(end + (i - fill.length) * .25, pitch, .05, 87 + i * 6));
  }
  for (const [beat, pitch] of [[16, 48], [31.5, 46], [48, 51], [64, 53], [80, 50]]) hit(beat, pitch, .06, 114);
  kick(80, 36, .05, 122); chase(80, 38, .69, 111);
  horns(80, [57, 62, 65], .82, 114); bell(80, 81, .39, 95);
  return parts;
}

export function promNightExample(write) {
  const parts = score();
  assert.equal(parts.size, promNight.length);
  for (const preset of promNight) write(`examples/preset-packs/${slug}/${preset.id.slice(7)}.preset.json`, preset);
  write(`examples/${slug}.json`, packExample({
    title: 'Prom Night ’86 · One Last Lap',
    description: 'From the slow dance to the getaway car in 21 bars. All sixteen Prom Night sounds are here. Solo a strip to hear its preset, or launch a section in Live.',
    bpm, sections, tail: 4, parts, prefix: 'prom-',
  }));
}
