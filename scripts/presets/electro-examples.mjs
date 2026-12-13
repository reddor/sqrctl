import { bank, patch, snapshot } from './examples.mjs';
import { electroPacks } from './electro.mjs';

export function electroExamples(write) {
  for (const [pack, presets] of Object.entries(electroPacks)) {
    for (const preset of presets) write(`examples/preset-packs/${pack}/${preset.id.replace('sqrctl.', '')}.preset.json`, preset);
  }
  for (const miami of [true, false]) {
    const slug = miami ? 'miami-pressure' : 'bboy-voltage', bpm = miami ? 132 : 124;
    const p = patch(miami ? 'Miami Pressure · trunk test' : 'B-Boy Voltage · concrete cypher',
      'Eight bars of original electro. Play in Arrange for the full groove, or launch individual patterns in Live. Each instrument is also a portable factory preset. Short drum triggers keep their full tails. Robot voices are synthesized vowels.', bpm);
    const notes = (hits, note = 36, velocity = 110, duration = .045) => hits.map((beat, i) => ({ beat, duration, note, velocity: velocity - (i % 3) * 5 }));
    // Two-bar cells, with a fill in bars four and eight; the rests are intentional.
    const repeat = (cell, fill = []) => Array.from({ length: 4 }, (_, i) => [...cell, ...(i % 2 ? fill : [])].map(n => ({ ...n, beat: n.beat + i * 8 })) ).flat().sort((a, b) => a.beat - b.beat || a.note - b.note);
    const tracks = [
      [miami ? 'miami-subquake-808' : 'miami-trunk-punch', repeat(notes(miami ? [0, 1.75, 3.5, 4, 6.75] : [0, 1.5, 2.75, 4, 4.75, 6.5]), notes([7.25], 36, 95)), 1.1, 0],
      ['miami-concrete-snare', repeat(notes([1, 3, 5, 7], 38, 115), notes([6.75, 7.75], 38, 55)), 1.1, 0],
      ['miami-block-clap', repeat(notes(miami ? [3, 7] : [1, 3, 5, 7], 39, 100)), .85, .05],
      ['miami-chrome-cowbell', repeat(notes([.75, 2.5, 3.25, 4.75, 6, 7.5], 56, 90)), .75, -.16],
      ['miami-razor-hat', repeat(notes(Array.from({ length: 16 }, (_, i) => i * .5).filter(b => ![3.5, 7.5].includes(b)), 42, 90), notes([7.25, 7.75], 42, 65)), .85, .18],
      ['miami-open-circuit', repeat(notes([3.5, 7.5], 46, 85)), .75, .12],
    ];
    const bass = miami
      ? [[.5, 29, .17], [1.25, 29, .13], [2.5, 41, .2], [3.25, 36, .12], [4.5, 29, .17], [5.25, 29, .12], [5.75, 41, .18], [6.25, 32, .14], [7.5, 36, .17]]
      : [[0, 28, .22], [.75, 40, .13], [1.75, 28, .15], [2.5, 35, .16], [3.5, 28, .12], [4.25, 28, .18], [5, 40, .13], [5.75, 38, .16], [6.75, 35, .13], [7.5, 31, .18]];
    tracks.push([miami ? 'bboy-parking-lot-bass' : 'bboy-circuit-fm', repeat(bass.map(([beat, note, duration], i) => ({ beat, note, duration, velocity: i % 3 === 0 ? 118 : 96 }))), 1.05, 0]);
    const robot = miami ? 'bboy-robot-command' : 'bboy-vowel-posse';
    const vox = miami ? [[2, 53], [2.5, 53], [6, 48], [6.5, 51]] : [[.5, 52], [2.25, 55], [4.5, 50], [6.25, 47]];
    tracks.push([robot, repeat(vox.flatMap(([beat, note], i) => (miami ? [note] : [note, note + 7]).map(pitch => ({ beat, note: pitch, duration: i % 2 ? .28 : .18, velocity: 92 })))), miami ? .85 : .7, -.08]);
    tracks.push(['bboy-ion-zap', notes([7.75, 15.5, 23.75, 31.5], 72, 78), .45, .25]);
    for (const [i, [id, pattern, gain, pan]] of tracks.entries()) {
      const voice = p.insert(id, id, [420, i * 460]);
      const seq = p.add(`${id}-sequence`, 'sequencer', bank(pattern, 32, `${i + 1} · ${id}`), {}, `${i + 1} · ${id}`, [0, i * 460]);
      const channel = p.add(`${id}-channel`, 'mixer.channel', { target: 'mixer-sum' }, { gain, pan }, id, [1000, i * 460]);
      p.wire(seq, voice, 'midi'); p.wire(voice, channel, 'in', 'audio');
    }
    p.add('bus-glue', 'compressor', {}, { threshold: -15, ratio: 2.5, knee: 5, attack: .025, release: .14, makeup: miami ? 6 : 8 }, 'Punch glue', [1500, 100]);
    p.add('bus-limit', 'limiter', { lookaheadMs: 5 }, { ceiling: -1.5, release: .09 }, 'Ceiling · -1.5 dBFS', [1950, 100]);
    p.wire('mixer-sum', 'bus-glue'); p.wire('bus-glue', 'bus-limit'); p.wire('bus-limit', 'master', 'audio');
    const document = snapshot(p.operations);
    document.connections = document.connections.filter(e => e.id !== 'mixer-master');
    document.data = { ...document.data, bpm, durationSeconds: 32 * 60 / bpm + 5, sections: [
      { name: 'Main groove', beat: 0, length: 16 }, { name: 'Answer and fill', beat: 16, length: 16 },
    ] };
    write(`examples/${slug}.json`, document);
  }
}
