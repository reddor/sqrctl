import { key } from './builder.mjs';
import { patch, snapshot } from './examples.mjs';
import { daisyPattern } from './speech.mjs';

const sections = [
  { id: 'intro', name: 'Pickup', beat: 0, length: 12 },
  { id: 'chorus', name: 'Daisy Bell', beat: 12, length: 96 },
  { id: 'tag', name: 'Last dance', beat: 108, length: 12 },
];

// One chord per waltz bar. Write in C alongside the source melody, then
// take the whole trio up a minor third. The bass supplies the missing roots.
const transpose = 3;
const keys = {
  C69: [52, 57, 62, 67], Cmaj9: [52, 59, 62, 67], C9: [52, 58, 62, 67],
  Am9: [55, 59, 60, 64], A7alt: [55, 58, 61, 65], A7s9: [55, 60, 61, 64],
  Dm9: [53, 60, 64, 69], Dm11: [53, 60, 64, 67], D9: [54, 60, 64, 69],
  G13: [53, 59, 64, 69], G9sus: [53, 57, 60, 62], G7alt: [53, 59, 63, 68],
  Em9: [55, 59, 62, 66], Fmaj9: [52, 57, 60, 67], Fm6: [53, 56, 62, 67],
  Bb13: [56, 60, 62, 67], Db9: [53, 59, 63, 68],
};
// Remaining columns are the bass line. A rest in the middle lets the
// downbeat ring. Walk through the bridge in quarters.
const score = [
  ['C69', 36, null, 35], ['A7alt', 33, 37, 39], ['Dm9', 38, null, 32], ['G7alt', 31, 33, 35],
  // Daisy, Daisy
  ['Cmaj9', 36, null, 35], ['Am9', 33, null, 37], ['Dm11', 38, null, 32], ['G13', 31, 35, 36],
  ['Dm9', 38, 40, 42], ['G9sus', 43, null, 41], ['C69', 40, null, 35], ['A7s9', 33, null, 37],
  // I'm half crazy
  ['Dm9', 38, null, 32], ['G13', 31, null, 35], ['Cmaj9', 36, null, 34], ['Am9', 33, 36, 37],
  ['Dm9', 38, 41, 43], ['D9', 42, 38, 32], ['G9sus', 31, null, 38], ['G13', 43, 42, 40],
  // It won't be a stylish marriage
  ['Dm9', 38, 36, 32], ['G13', 31, 33, 35], ['C69', 36, 38, 39], ['C9', 40, 43, 42],
  ['Fmaj9', 41, 40, 38], ['Fmaj9', 36, 40, 41], ['Dm11', 38, 36, 32], ['G13', 31, null, 35],
  // But you'll look sweet
  ['Cmaj9', 36, null, 35], ['Em9', 40, null, 42], ['Fmaj9', 41, null, 36], ['G9sus', 31, null, 32],
  ['Am9', 33, 36, 37], ['Dm9', 38, null, 35], ['C69', 36, null, 43], ['Bb13', 34, null, 39],
  // A minor subdominant and a tritone substitution under the piano reply.
  ['Fm6', 41, null, 36], ['Db9', 37, null, 35], ['C69', 36], [],
];

const round = value => Math.round(value * 1000) / 1000;
function band() {
  const parts = { rhodes: [], bass: [], kick: [], brushes: [], hat: [] };
  const play = (part, beat, duration, note, velocity) =>
    parts[part].push({ beat: round(beat), duration: round(duration), note, velocity });
  for (const [bar, [chord, root, middle, approach]] of score.entries()) {
    if (!chord) continue;
    const t = 3 * bar, intro = bar < 4, bridge = bar >= 20 && bar < 28, tag = bar >= 36;
    const last = bar === 38, stop = bar === 27 || bar === 35;
    const strike = (offset, length, velocity, pitches = keys[chord]) => {
      // Roll from the thumb up, leaning into the highest voice.
      pitches.forEach((pitch, i) => {
        const delay = i * (last ? .059 : .016);
        play('rhodes', t + offset + delay, length - delay, pitch + transpose,
          velocity + (i === pitches.length - 1 ? 7 : -i * 3));
      });
    };
    if (last) strike(0, 2.42, 88, [48, 55, 62, 64, 69, 74]);
    else if (stop) strike(.015, .62, 91);
    else if (intro || tag) {
      strike(.01, 1.49, bar % 2 ? 80 : 89);
      if (bar === 3) strike(1.65, .56, 74);
    } else if (bar === 10 || bar === 18 || bar === 34) strike(.01, 2.33, 77);
    else if (bar % 4 === 0 || bar % 4 === 3) {
      strike(.035, .93, bridge ? 80 : 73);
      strike(1.66, .52, bridge ? 73 : 64, keys[chord].slice(1));
    } else {
      strike(.645, .61, 75);
      strike(2.025, bar % 2 ? .77 : .38, 68);
    }

    play('bass', t, last ? 2.5 : middle ? .88 : 1.58, root + transpose, last ? 104 : 96);
    if (middle) play('bass', t + 1.016, .79, middle + transpose, 76);
    if (approach && !stop) play('bass', t + 2.01, .8, approach + transpose, bar % 2 ? 80 : 86);

    // Brushes arrive after the opening piano call. Leave space before
    // the last line of the vocal and let the closing chord decay alone.
    if (!bar) continue;
    play('kick', t, .08, 36, last ? 77 : bridge ? 71 : 60);
    if (last || stop) continue;
    if (bar % 4 === 2) play('kick', t + 1.65, .08, 36, 44);
    play('brushes', t + 1.035, .08, 38, bridge ? 80 : bar % 2 ? 69 : 62);
    if (bar % 2) play('brushes', t + 2.66, .08, 38, 39);
    if (bridge) play('brushes', t + .67, .08, 38, 31);
    for (const [beat, velocity] of [[0, 61], [1, 41], [1.65, 34], [2, 54]]) {
      play('hat', t + beat + .012, .16, 42, velocity + (bridge ? 10 : 0));
    }
    if (bar % 4 === 3) play('hat', t + 2.66, .16, 42, 36);
  }

  // Right hand answers the long vowels, then recalls the opening figure.
  // Entries are [beat within bar, pitch, length, velocity].
  const answer = (bar, notes) => {
    for (const [beat, pitch, duration, velocity] of notes)
      play('rhodes', 3 * bar + beat, duration, pitch + transpose, velocity);
  };
  answer(0, [[.64, 79, .79, 98], [1.67, 75, .14, 80], [1.82, 76, .64, 101], [2.67, 72, .29, 86]]);
  answer(1, [[.04, 70, .83, 90], [1.01, 67, .59, 82], [1.66, 65, .31, 77], [2, 61, .8, 92]]);
  answer(2, [[1.03, 72, .54, 82], [1.66, 76, .3, 83], [2, 77, .63, 96], [2.67, 81, .26, 78]]);
  answer(3, [[0, 80, 1.1, 94], [1.65, 75, .31, 84], [2, 71, .61, 77]]);
  answer(7, [[1.01, 74, .44, 71], [1.66, 76, .28, 79], [2.02, 79, .72, 81]]);
  answer(10, [[1.65, 72, .32, 80], [2, 74, .58, 74], [2.65, 75, .27, 79]]);
  answer(11, [[0, 76, .9, 92], [1.02, 72, .58, 74], [1.66, 70, .29, 70]]);
  answer(15, [[1.68, 71, .24, 74], [2, 72, .44, 78], [2.64, 76, .25, 82]]);
  answer(18, [[1.64, 77, .25, 82], [2, 76, .59, 89], [2.64, 74, .31, 72]]);
  answer(19, [[0, 71, .85, 88], [1, 69, .54, 78], [1.65, 67, .25, 74]]);
  answer(23, [[2.66, 70, .27, 73]]);
  answer(26, [[1.67, 72, .28, 85], [2.02, 74, .49, 88], [2.65, 77, .31, 79]]);
  answer(35, [[.68, 79, .81, 93], [1.67, 77, .32, 74], [2.03, 74, .55, 77]]);
  answer(36, [[0, 72, .86, 93], [1.02, 68, .47, 86], [1.68, 70, .26, 79], [2.02, 72, .57, 86]]);
  answer(37, [[.04, 75, .83, 98], [1.02, 71, .53, 84], [1.66, 68, .27, 79], [2, 65, .56, 77]]);
  answer(38, [[.38, 79, 2.04, 91]]);
  return parts;
}

function arrangement(patterns) {
  const slots = sections.map(section => patterns.find(p => p.id === section.id)?.id ?? null);
  const clips = sections.filter(s => slots.includes(s.id)).map(({ id, beat, length }) =>
    ({ id: 'clip-' + id, pattern: id, beat, length, loop: false }));
  return { patterns, slots, clips };
}

function part(notes) {
  return arrangement(sections.map(({ id, name, beat, length }) => ({
    id, name, length, loop: true,
    notes: notes.filter(n => n.beat >= beat && n.beat < beat + length)
      .sort((a, b) => a.beat - b.beat)
      .map(n => ({ ...n, beat: round(n.beat - beat) })),
  })));
}

function solo() {
  const pattern = daisyPattern();
  // The original score lists the lead first at each onset, including
  // both pitches on "love". Leave the supporting harmony to the trio.
  const lead = pattern.notes.filter((n, i, notes) => notes.findIndex(v => v.beat === n.beat) === i);
  // Lay back on the second syllable of "Daisy", anticipate the pickups
  // and swing "of a". Map boundaries together so consonants follow the roll.
  const offsets = { 3: .09, 9: .07, 12: .05, 14: .055, 23: -.08, 27: .045, 30: .09, 37: .045,
    39: .07, 47: -.1, 51: .055, 55: .075, 59: -.065, 63: .055, 67: .07, 71: -.08, 83.5: .14, 90: .06 };
  const time = beat => round(beat + (offsets[beat] ?? 0));
  const phrase = item => ({ ...item, beat: time(item.beat), duration: round(time(item.beat + item.duration) - time(item.beat)) });
  return arrangement([{ ...pattern, id: 'chorus', vibrato: .48,
    syllables: pattern.syllables.map(phrase),
    notes: lead.map(n => ({ ...phrase(n), note: n.note + transpose,
      velocity: n.velocity ?? (n.beat % 3 === 0 ? 105 : n.duration < 1 ? 84 : 96) })),
  }]);
}

export function daisyJazzExample() {
  const bpm = 120, beats = 120;
  const song = patch('Daisy Bell · Last Dance',
    'A jazz waltz in E-flat after Harry Dacre. A driven suitcase piano introduces the tune. The soloist enters at beat 12, backed by walking bass and brushes. Open Warm singer for Air and Pitch scoop.', bpm);
  const notes = band();
  const singer = song.insert('warm-singer', 'voice', [480, 60]);
  song.set(singer, 'level', .95);
  song.add('words', 'sequencer.speech', solo(), {}, '01 · Daisy Bell', [40, 60]);
  for (const port of ['midi', 'formants', 'voicing', 'breath', 'hiss', 'accent'])
    song.wire('words', singer, port, port);
  const room = song.add('room', 'reverb', {}, { decay: 1.45, damping: .65, mix: .15 }, 'Vocal room', [930, 60]);
  song.wire(singer, room, 'in', 'audio');

  function channel(id, title, source, port, y, gain, pan = 0) {
    const channel = song.add(id + '-mix', 'mixer.channel', { target: 'mixer-sum' }, { gain, pan }, title, [1380, y]);
    song.wire(source, channel, 'in', port);
  }
  channel('voice', '01 · Warm singer', room, 'out', 60, 1);
  function track(id, title, preset, y, gain, pan, controls) {
    const seq = song.add(id + '-score', 'sequencer', part(notes[id]), {}, title, [40, y]);
    const instrument = song.insert(preset, id, [480, y]);
    for (const [port, value] of Object.entries(controls)) song.set(instrument, port, value);
    song.wire(seq, instrument, 'midi');
    channel(id, title, instrument, 'audio', y, gain, pan);
  }
  track('rhodes', '02 · Driven Rhodes', 'amber-suitcase', 710, .98, -.14, {
    drive: 18, bark: 2.45, bell: .86, decay: 4.3, release: .19, mechanics: .25,
    tone: 3750, rate: 4, tremolo: .41, chorus: .18, roomTime: 1.55, room: .16,
  });
  // Push the preamp harder before its gain compensation and cabinet filter.
  song.set('rhodes.piano-unit', 'level', 1.35);
  // Round bass has its sine fundamental an octave below the MIDI note.
  for (const note of notes.bass) note.note += 12;
  track('bass', '03 · Walking bass', 'round-bass', 1450, 1, 0, {
    attack: .006, decay: .49, sustain: .26, release: .093, cutoff: 235, sweep: 620, q: .68, level: 1.3,
  });
  // Give the bass a round fundamental and a brighter octave for the pluck.
  song.set('bass.layer', 'amplitude', .23);
  song.set('bass.osc', 'amplitude', .07);
  track('kick', '04 · Kick', 'punch-kick', 2050, 1.4, 0, { tune: 53, sweep: 49, decay: .33, level: 1.1 });
  track('brushes', '05 · Brushes', 'brush-snare', 2500, 1.48, .2, { decay: .54, body: .13, cutoff: 1180, level: 1.23 });
  track('hat', '06 · Swing hat', 'crisp-hat', 2950, .72, .28, { decay: .14, release: .04, cutoff: 6400 });

  song.add('clean', 'dc.block', {}, { cutoff: 16 }, 'Subsonic cleanup', [2260, 700]);
  song.add('glue', 'compressor', {}, { threshold: -14, ratio: 1.5, knee: 7, attack: .027, release: .17, makeup: 2 }, 'Bus compression', [2670, 700]);
  song.add('ceiling', 'limiter', { lookaheadMs: 5 }, { ceiling: -1.3, release: .12 }, 'Peak limiter', [3080, 700]);
  song.wire('mixer-sum', 'clean');
  song.wire('clean', 'glue');
  song.wire('glue', 'ceiling');
  const doc = snapshot(song.operations);
  doc.connections.find(c => c.id === 'mixer-master').from = 'ceiling';
  doc.nodes.find(n => n.id === 'master').metadata[key].position = [3490, 700];
  doc.nodes.find(n => n.id === 'mixer-sum').metadata[key].position = [1850, 700];
  doc.nodes.filter(n => n.type === 'mixer.channel').forEach((n, i) => { n.metadata[key].mixerOrder = i + 1; });
  Object.assign(doc.data, { bpm, beats, timeSignature: '3/4', key: 'E-flat major', sections, durationSeconds: beats * 60 / bpm });
  return doc;
}
