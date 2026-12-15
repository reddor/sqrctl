// Helpers for scripted songs with one sequencer, instrument and mixer strip per part.
import assert from 'node:assert/strict';

export function createSongGraph(prefix, length, sendNames) {
  const nodes = [], connections = [], editor = 'org.example.editor';
  const array = v => Array.isArray(v) ? v : [v];

  // A string denotes a signal (node or node:output), numbers are literal defaults.
  // Several signals on the same input are summed by SQRCTL.
  function node(parent, id, type, name, inputs = {}, data = {}, meta = {}) {
    const parameters = {};
    for (const [input, value] of Object.entries(inputs)) {
      const values = array(value);
      if (typeof values[0] === 'string') {
        for (const source of values) {
          const [from, output = 'out'] = source.split(':');
          connections.push({ id: prefix + '-' + (connections.length + 1), from, output, to: id, input });
        }
      } else {
        assert(values.every(Number.isFinite), id + ' / ' + input);
        parameters[input] = values;
      }
    }
    nodes.push({ id, type, parent, name, incarnation: String(nodes.length + 1), parameters, data,
      metadata: Object.keys(meta).length ? { [editor]: meta } : {} });
    return id;
  }
  const group = (id, name, x, y, inputs) => node('root', id, 'group', name, inputs, {}, { position: [x * 390, y * 140] });
  const number = n => String(n).padStart(2, '0');
  function strip(parent, index, name, source, target, gain, pan = 0, amounts = {}) {
    const sends = {}, levels = {};
    for (const [key, level] of Object.entries(amounts)) {
      assert(sendNames.includes(key));
      sends[key + '-send'] = 'out';
      levels['send:' + key + '-send'] = level;
    }
    return node(parent, parent + '-strip', 'mixer.channel', number(index) + ' · ' + name,
      { ...(source ? { in: source } : {}), gain, pan, ...levels }, { target, sends }, { mixerOrder: index });
  }
  const output = (parent, source) => node(parent, parent + '-out', 'group.output', 'Audio',
    { in: source }, { port: 'audio', kind: 'signal' });
  const addTo = parent => (id, type, inputs, data, name) =>
    node(parent, parent + '-' + id, type, name || id.replaceAll('-', ' '), inputs, data);
  let lane = 70;
  function curve(parent, id, label, pairs, idle) {
    const name = number(lane++) + ' · ' + label;
    const points = pairs.map(([bar, value]) => ({ beat: bar * 4, values: array(value) }));
    assert(points[0].beat === 0 && points.every((p, i) => p.beat <= length && (!i || p.beat > points[i - 1].beat)), name);
    return node(parent, parent + '-' + id, 'automation', name, {}, {
      patterns: [{ id, name: label, length, loop: false, interpolation: 'linear', points }],
      clips: [{ id, pattern: id, beat: 0, length, loop: false }], slots: [], idle: array(idle),
    });
  }

  function instrument({ id, name, voices, build }, track, bank) {
    const seq = node(id, id + '-notes', 'sequencer', track, {}, bank);
    const synth = node(id, id + '-voice', 'instrument', name, { midi: seq }, { voices, pitchBendRange: 2 });
    const add = addTo(synth), post = addTo(id);
    const note = add('key', 'note');
    const pitch = note + ':pitch', gate = note + ':gate', velocity = note + ':velocity';
    const env = (key, attack, decay, sustain, release, decayCurve = -.52, attackCurve = 0) =>
      add(key, 'adsr.curved', { gate, attack, decay, sustain, release, attackCurve, decayCurve, releaseCurve: -.55 });
    const hit = (key, decay, decayCurve = -.6, attack = .0008) =>
      add(key, 'envelope.percussive', { trigger: gate, attack, decay, decayCurve });
    const times = (key, a, b) => add(key, 'multiply', { a, b });
    const plus = (key, a, b) => add(key, 'add', { a, b });
    const finish = (source, shape) => {
      const gain = times('touch', shape, velocity);
      output(synth, add('amplifier', 'gain', { in: source, gain }));
      return synth + ':audio';
    };
    const motion = (...args) => curve(id, ...args);
    const audio = build({ add, post, pitch, gate, velocity, env, hit, times, plus, finish, motion });
    return { audio, motion };
  }

  return { nodes, connections, node, group, strip, number, output, addTo, curve, instrument };
}
