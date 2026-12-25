// Validate and render every factory preset, including MIDI processors and examples.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const executable = process.env.SQRCTL_NATIVE || path.join(root, 'build/native', process.platform === 'win32' ? 'sqrctl.exe' : 'sqrctl');
const presets = [...JSON.parse(fs.readFileSync(path.join(root, 'web/src/presets/library.json'))),
  JSON.parse(fs.readFileSync(path.join(root, 'web/src/presets/feedback-delay.json')))];
const packs = { electro: ['miami-pressure', 'bboy-voltage'], prom: ['prom-night-86'], fm: ['false-memory'] };
const focus = Object.keys(packs).find(name => process.argv.includes('--' + name));
const selected = focus ? presets.filter(p => p.tags.some(t => packs[focus].includes(t))) : presets;
for (const slug of ['prom-night-86', 'false-memory']) {
  if (focus && !packs[focus].includes(slug)) continue;
  const pack = selected.filter(p => p.tags.includes(slug));
  assert.equal(pack.length, 16);
  for (const p of pack) {
    const file = path.join(root, 'examples/preset-packs', slug, p.id.slice('sqrctl.'.length) + '.preset.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(file)), p, p.title);
    if (slug === 'false-memory') {
      const { nodes, connections } = p.graph;
      const ops = nodes.filter(n => n.type === 'oscillator.phase');
      assert.equal(ops.length, 6, p.title);
      for (const op of ops) {
        assert(connections.some(e => e.to === op.id && e.input === 'amplitude'), p.title);
        assert(connections.some(e => e.from === op.id && ['phase', 'in'].includes(e.input)), p.title);
      }
    }
  }
}
const destination = path.join(root, 'build/preset-renders');
fs.mkdirSync(destination, { recursive: true });
const key = 'org.example.editor', summary = [];
const validations = spawnSync(executable, [], { input: selected.map((preset, i) => JSON.stringify({ v: 1, kind: 'request', requestId: String(i), method: 'preset.validate', params: { preset } })).join('\n') + '\n', encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
assert.equal(validations.status, 0, validations.stderr || validations.error?.message);
const responses = validations.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line)).filter(r => r.kind === 'response');
assert.equal(responses.length, selected.length);
for (const response of responses) assert.equal(response.ok, true, JSON.stringify(response));

// Each part and effects return should work independently of the song timeline.
if (!focus) for (const slug of ['race-condition', 'someone-else-is-here', 'night-ferry']) {
  const song = JSON.parse(fs.readFileSync(path.join(root, `examples/${slug}.json`)));
  const sources = song.nodes.filter(n => n.type === 'instrument' || n.type === 'mixer.sendto');
  const pack = selected.filter(p => p.tags.includes(slug));
  assert.deepEqual(pack.map(p => p.title).sort(), sources.map(n => n.name).sort(), slug);
  for (const source of sources) {
    const p = pack.find(p => p.title === source.name);
    const { nodes } = p.graph;
    assert(!nodes.some(n => ['sequencer', 'automation', 'master'].includes(n.type) || n.type.startsWith('mixer.')), p.title);
    const voice = nodes.find(n => n.type === 'instrument');
    const inputs = nodes.filter(n => n.parent === p.graph.root && n.type === 'group.input');
    if (source.type === 'instrument') {
      assert.deepEqual(voice.data, source.data, p.title);
      assert(voice.id === p.graph.root || inputs.some(n => n.data.port === 'midi' && n.data.kind === 'midi'), p.title);
      const tables = (list, parent) => list.filter(n => n.parent === parent && n.type === 'oscillator.wavetable').map(n => n.data.frames);
      assert.deepEqual(tables(nodes, voice.id), tables(song.nodes, source.id), p.title);
    } else {
      assert(inputs.some(n => n.data.port === 'mix' && n.parameters.default[0] === 1), p.title);
    }
  }
}
function insert(p, prefix = '') {
  return [...p.graph.nodes.map(n => ({ op: 'node.create', ...structuredClone(n), id: prefix + n.id, parent: n.parent ? prefix + n.parent : 'root' })),
    ...p.graph.connections.map(e => ({ op: 'connect', ...e, id: prefix + e.id, from: prefix + e.from, to: prefix + e.to }))];
}
const starter = presets.find(p => p.id === 'sqrctl.starter-synth');
// Play the same two bars on both kits, including stacked hits and a tom fill.
function drumPattern() {
  const notes = [];
  function hits(note, velocity, beats) {
    for (const beat of beats) notes.push({ note, beat, duration: .02, velocity });
  }
  hits(36, 119, [0, 1.75, 2.5, 4, 4.75, 6]);
  hits(38, 108, [1, 3, 5, 7]); hits(39, 101, [3, 7]);
  hits(42, 87, [0, 1, 2, 3, 4, 5, 6, 7]); hits(42, 63, [.5, 1.5, 2.5, 4.5, 5.5]);
  hits(46, 88, [3.5, 6.5]); hits(37, 76, [1.25, 5.25]);
  hits(56, 70, [4.25, 5.75]); hits(50, 93, [7.25]); hits(45, 98, [7.5]); hits(41, 104, [7.75]);
  return notes.sort((a, b) => a.beat - b.beat);
}
function fixture(p, stress = false) {
  const ops = insert(p), rootNode = p.graph.nodes.find(n => n.id === p.graph.root);
  const instrument = rootNode.type === 'instrument' || p.tags.includes('instrument'), midi = p.tags.includes('midi');
  const add = (id, type, parameters = {}, data = {}) => ops.push({ op: 'node.create', id, type, parameters, data });
  let edge = 0;
  const wire = (from, to, input = 'in', output = 'out') => ops.push({ op: 'connect', id: `test-wire-${edge++}`, from, to, input, output });
  add('test-output', 'audio.output');
  if (!midi && !instrument) {
    add('test-source', 'oscillator', { frequency: [220, 331], amplitude: [.3, .15] }); wire('test-source', rootNode.id); wire(rootNode.id, 'test-output');
    return ops;
  }
  const kit = p.tags.includes('drum machine');
  const chord = kit ? [36, 38, 39, 42, 45, 48, 49, 56] : [36, 43, 48, 55, 60, 64, 67, 72];
  const notes = stress ? chord.map(note => ({ beat: 0, duration: 2.5, note, velocity: 127 }))
    : kit ? drumPattern() : [{ beat: 0, duration: 1.5, note: 48, velocity: 100 }, { beat: 2, duration: .8, note: 67, velocity: 75 }, { beat: 3, duration: 1, note: 60, velocity: 95 }];
  add('test-source', 'sequencer', {}, { length: kit ? 8 : 4, loop: false, notes });
  if (instrument) { wire('test-source', rootNode.id, 'midi'); wire(rootNode.id, 'test-output', 'in', 'audio'); return ops; }
  const inputs = p.graph.nodes.filter(n => n.type === 'group.input' && n.data.kind === 'midi');
  for (const n of inputs) wire('test-source', rootNode.id, n.data.port);
  if (p.id === 'sqrctl.midi-gate-sequence') {
    add('test-gates', 'automation', {}, { length: 4, loop: false, interpolation: 'hold', points: [{ beat: 0, values: [1] }, { beat: 1, values: [0] }, { beat: 2, values: [1] }, { beat: 3, values: [0] }] });
    wire('test-gates', rootNode.id, 'gate');
  }
  for (const n of p.graph.nodes.filter(n => n.type === 'group.output' && n.data.kind === 'midi')) {
    const prefix = `test-${n.id}-`;
    ops.push(...insert(starter, prefix)); wire(rootNode.id, prefix + starter.graph.root, 'midi', n.data.port);
    if (p.id === 'sqrctl.midi-cc-cutoff') {
      add('test-filter', 'filter.svf'); wire(prefix + starter.graph.root, 'test-filter', 'in', 'audio'); wire(rootNode.id, 'test-filter', 'cutoff', 'cutoff'); wire('test-filter', 'test-output');
    } else wire(prefix + starter.graph.root, 'test-output', 'in', 'audio');
  }
  return ops;
}
function render(slug, operations, seconds = 4, audible = true, maxPeak = 1, capture = false) {
  const patch = path.join(destination, `${slug}.json`), wav = path.join(destination, `${slug}.wav`);
  fs.writeFileSync(patch, JSON.stringify(Array.isArray(operations) ? { operations } : operations));
  const result = spawnSync(executable, ['--patch', patch, '--render', wav, '--seconds', String(seconds)], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, `${slug}: ${result.stderr || result.error?.message}`);
  const bytes = fs.readFileSync(wav);
  let data, channels;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const kind = bytes.toString('ascii', offset, offset + 4), size = bytes.readUInt32LE(offset + 4);
    if (kind === 'fmt ') { assert.equal(bytes.readUInt16LE(offset + 8), 3); channels = bytes.readUInt16LE(offset + 10); assert.equal(bytes.readUInt16LE(offset + 22), 32); }
    if (kind === 'data') data = bytes.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + (size % 2);
  }
  assert(data?.length && channels, `${slug}: missing WAV audio`);
  let peak = 0, sum = 0, difference = 0;
  for (let i = 0; i < data.length; i += 4) {
    const x = data.readFloatLE(i); assert(Number.isFinite(x), `${slug}: nonfinite audio`);
    peak = Math.max(peak, Math.abs(x)); sum += x * x;
    if (channels === 2 && i % 8 === 0) difference += Math.abs(x - data.readFloatLE(i + 4));
  }
  const rms = Math.sqrt(sum / (data.length / 4));
  assert(peak <= maxPeak, `${slug}: excessive peak ${peak}`);
  if (audible) assert(peak > 1e-5 && rms > 1e-6, `${slug}: silent ${peak}/${rms}`);
  return { title: slug, peak, rms, stereoDifference: difference, ...(capture ? { audio: data } : {}) };
}
for (const p of selected) {
  const slug = p.id.replace('sqrctl.', ''), ops = fixture(p);
  const measured = render(slug, ops);
  if (p.tags.includes('stereo') || ['wide-pad', 'pwm-strings', 'morph-reed'].includes(slug)) assert(measured.stereoDifference > 1, `${slug}: collapsed stereo image`);
  summary.push(measured);
  if (p.tags.includes('false-memory')) {
    // Match RMS levels before comparing strikes so a plain velocity VCA
    // cannot pass as a change in timbre.
    const strike = velocity => {
      const operations = fixture(p);
      operations.find(op => op.id === 'test-source').data.notes = [{ beat: 0, duration: 3, note: p.tags.includes('bass') ? 36 : 60, velocity }];
      const name = slug + '-velocity-' + velocity;
      const { audio, ...stats } = render(name, operations, 2, true, 1, true);
      summary.push(stats);
      return { audio, rms: stats.rms };
    };
    const soft = strike(55), hard = strike(110);
    let residual = 0;
    for (let i = 0; i < hard.audio.length; i += 4)
      residual += (hard.audio.readFloatLE(i) / hard.rms - soft.audio.readFloatLE(i) / soft.rms) ** 2;
    assert(residual / (hard.audio.length / 4) > .0001, slug + ': velocity changes only the level');
  }
  if (p.graph.nodes.some(n => n.type === 'instrument')) summary.push(render(`${slug}-eight-voices`, fixture(p, true)));
  if (p.tags.includes('drum machine')) {
    const pad = (note, beat = 0, velocity = 110) => ({ beat, duration: .02, note, velocity, channel: note % 16 });
    const check = (name, notes, audible = true) => {
      const operations = fixture(p);
      operations.find(op => op.id === 'test-source').data.notes = notes;
      const result = render(`${slug}-${name}`, operations, .75, audible);
      summary.push(result);
      return result;
    };
    const pads = new Map();
    for (const filter of p.graph.nodes.filter(n => n.type === 'midi.filter')) {
      const note = filter.data.low;
      pads.set(note, check(`note-${note}`, [pad(note)]));
    }
    assert.equal(check('unmapped', [pad(34), pad(52), pad(60), pad(76)], false).peak, 0);
    assert(check('soft-kick', [pad(36, 0, 55)]).rms < pads.get(36).rms * .6, `${slug}: velocity ignored`);
    assert(pads.get(46).rms > 2 * pads.get(42).rms, `${slug}: missing open hat tail`);
    for (const note of [42, 44]) {
      const choked = check(`choke-${note}`, [pad(46), pad(note, .1, 1)]);
      assert(choked.rms < .85 * pads.get(46).rms, `${slug}: ${note} did not choke the open hat`);
    }
  }
  if (p.tags.includes('one-shot') || (p.tags.includes('percussion') && (p.tags.includes('electro') || p.tags.includes('drum machine')))) {
    // A 10 ms trigger must retain the same complete hit as a held key.
    const oneHit = duration => {
      const operations = fixture(p);
      operations.find(op => op.id === 'test-source').data.notes = [{ beat: 0, duration, note: 36, velocity: 110 }];
      return operations;
    };
    const short = render(`${slug}-short-trigger`, oneHit(.02));
    const held = render(`${slug}-held-trigger`, oneHit(2));
    assert(Math.abs(short.rms - held.rms) < 1e-7, `${slug}: note-off choked the one-shot tail`);
    summary.push(short, held);
  }
  // Exercise every public control at both endpoints, preserving stereo width.
  if (process.argv.includes('--ranges') && !p.tags.includes('midi')) {
    for (const [portId, bounds] of Object.entries(p.graph.nodes[0].metadata[key]?.sliders || {})) {
      const input = p.graph.nodes.find(n => n.type === 'group.input' && n.data.port === portId);
      for (const end of ['min', 'max']) {
        const operations = [...ops, { op: 'parameter.set', nodeId: p.graph.root, portId, values: input.parameters.default.map(() => bounds[end]) }];
        summary.push(render(`${slug}-${portId}-${end}`, operations, 3, false, 4));
      }
    }
  }
}
const examples = focus ? packs[focus] : [
  'factory-showcase', 'generator-showcase', 'wavetable-showcase', 'percussion-strings-showcase', 'midi-chord-arp', 'midi-split-expression',
  'midi-signal-notes', 'feedback-delay', 'speech', 'daisy-bell', 'daisy-bell-jazz', ...Object.values(packs).flat(),
];
for (const name of examples) {
  const patch = JSON.parse(fs.readFileSync(path.join(root, `examples/${name}.json`)));
  summary.push(render(`example-${name}`, patch, patch.data?.durationSeconds ?? (name === 'percussion-strings-showcase' ? 30 : name.endsWith('showcase') ? 20 : 12)));
}
fs.writeFileSync(path.join(destination, focus ? focus + '-levels.json' : 'levels.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(`Validated ${selected.length} presets; ${summary.length} renders are finite and bounded. WAV previews: ${destination}`);
