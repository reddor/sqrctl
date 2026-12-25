import assert from 'node:assert/strict';
import { key, library } from './builder.mjs';
import { patch, snapshot } from './examples.mjs';

function patterns(notes, sections) {
  const bank = { patterns: [], slots: [], clips: [] };
  for (const [i, { name, beat, length }] of sections.entries()) {
    const events = notes.filter(n => n.beat >= beat && n.beat < beat + length)
      .map(n => ({ ...n, beat: Number((n.beat - beat).toFixed(4)) }))
      .sort((a, b) => a.beat - b.beat || a.note - b.note);
    if (!events.length) { bank.slots.push(null); continue; }
    const id = 'scene-' + (i + 1);
    bank.patterns.push({ id, name, length, loop: true, notes: events });
    bank.slots.push(id);
    bank.clips.push({ id, pattern: id, beat, length, loop: false });
  }
  return bank;
}

// All pack demos use one track group, sequencer and mixer channel per part.
export function packExample({ title, description, bpm, sections, tail, parts, prefix, makeup = 5 }) {
  const p = patch(title, description, bpm);
  const parents = new Map(), busY = Math.ceil(parts.size / 4) * 155 + 90;
  for (const [i, [id, { notes, gain, pan, source = prefix + id }]] of [...parts].entries()) {
    const preset = library.find(s => s.id === 'sqrctl.' + source);
    assert(preset && notes.length, id);
    const label = String(i + 1).padStart(2, '0') + ' · ' + preset.title.split(' · ').at(-1);
    const group = p.add(id + '-track', 'group', {}, {}, label, [i % 4 * 400, Math.floor(i / 4) * 155]);
    const seq = p.add(id + '-seq', 'sequencer', patterns(notes, sections), {}, label, [0, 0]);
    const voice = p.insert(source, id, [440, 0]);
    const channel = p.add(id + '-mix', 'mixer.channel', { target: 'mixer-sum' }, { gain, pan }, label, [960, 0]);
    p.wire(seq, voice, 'midi'); p.wire(voice, channel, 'in', 'audio');
    for (const node of [seq, voice, channel]) parents.set(node, group);
  }
  p.add('low-cut', 'dc.block', {}, { cutoff: 17 }, 'Subsonic cut', [375, busY]);
  p.add('glue', 'compressor', {}, { threshold: -13, ratio: 2.6, knee: 6, attack: .02, release: .125, makeup }, 'Radio mix', [750, busY]);
  p.add('ceiling', 'limiter', { lookaheadMs: 5 }, { ceiling: -1.5, release: .085 }, 'Ceiling · −1.5 dBFS', [1125, busY]);
  p.wire('mixer-sum', 'low-cut'); p.wire('low-cut', 'glue'); p.wire('glue', 'ceiling'); p.wire('ceiling', 'master', 'audio');
  const doc = snapshot(p.operations);
  for (const node of doc.nodes) {
    if (parents.has(node.id)) node.parent = parents.get(node.id);
    if (node.id === 'mixer-sum') node.metadata[key].position = [0, busY];
    if (node.id === 'master') node.metadata[key].position = [1500, busY];
  }
  doc.connections = doc.connections.filter(e => e.id !== 'mixer-master');
  const last = sections.at(-1);
  doc.data = { ...doc.data, bpm, sections, durationSeconds: (last.beat + last.length) * 60 / bpm + tail };
  return doc;
}
