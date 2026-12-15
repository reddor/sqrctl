export const key = 'org.example.editor';
export const library = [];
export const values = value => Array.isArray(value) ? value : [value];
export const range = (min, max, scale = 'linear', step = 'any') => ({ min, max, step, scale });
export const hz = (min = 20, max = 18000) => range(min, max, 'logarithmic');
export const seconds = (max = 5) => range(0, max, 'logarithmic');
export const unit = range(0, 1);
export const level = range(0, 2, 'power');

export function preset(id, title, description, tags, instrument = false) {
  const nodes = [], connections = [];
  const graph = { root: 'unit', nodes, connections };
  const add = (id, type, parameters = {}, data = {}, name = id) => {
    nodes.push({ id, type, parent: id === 'unit' ? '' : 'unit', name,
      parameters: Object.fromEntries(Object.entries(parameters).map(([k, v]) => [k, values(v)])), data, metadata: {} });
    return id;
  };
  const wire = (from, to, input = 'in', output = 'out') => connections.push({ id: `wire-${connections.length + 1}`, from, output, to, input });
  add('unit', instrument ? 'instrument' : 'group', {}, instrument ? { voices: 8, pitchBendRange: 2, ...(typeof instrument === 'object' ? instrument : {}) } : {}, title);
  let order = 0;
  const input = (port = 'in', kind = 'signal', name = 'Audio input') => {
    const id = add(`input-${port}`, 'group.input', {}, { port, kind }, name);
    nodes.at(-1).metadata[key] = { portOrder: order++ };
    return id;
  };
  const control = (port, value, bounds, to, target = port, name = port) => {
    const id = add(`control-${port}`, 'group.input', { default: value }, { port, kind: 'signal' }, name);
    nodes.at(-1).metadata[key] = { portOrder: order++, sliders: { default: bounds } };
    nodes[0].metadata[key] ??= { sliders: {} };
    nodes[0].metadata[key].sliders[port] = bounds;
    if (to) wire(id, to, target);
    return id;
  };
  const output = (from, port = instrument ? 'audio' : 'out', kind = 'signal', source = 'out') => {
    const id = add(`output-${port}`, 'group.output', {}, { port, kind }, `${port} output`);
    nodes.at(-1).metadata[key] = { portOrder: order++ };
    if (from) wire(from, id, 'in', source);
    return id;
  };
  const finish = (last, port, kind) => {
    if (last) output(last, port, kind);
    const outside = nodes.some(n => ['instrument', 'midi.note', 'midi.arpeggiator'].includes(n.type));
    const p = { format: 'sqrctl.preset', version: 1, id: `sqrctl.${id}`, revision: '2', title, description, tags,
      assets: [], requirements: { context: outside ? 'outside-instrument' : 'any', nodeTypes: Object.fromEntries(nodes.map(n => [n.type, 1])) }, graph };
    library.push(p); return p;
  };
  const embed = (p, prefix) => {
    for (const saved of p.graph.nodes) {
      const n = structuredClone(saved); n.id = prefix + n.id; n.parent = n.parent ? prefix + n.parent : 'unit'; nodes.push(n);
    }
    for (const e of p.graph.connections) wire(prefix + e.from, prefix + e.to, e.input, e.output);
    return prefix + p.graph.root;
  };
  // An unfinished graph can be embedded without publishing a second library entry.
  return { graph, add, wire, input, control, output, finish, embed };
}

export function envelope(b, settings, exposeSustain = true) {
  b.add('env', 'adsr', settings, {}, 'Amplitude ADSR'); b.wire('note', 'env', 'gate', 'gate');
  for (const port of ['attack', 'decay', 'release']) b.control(port, settings[port], seconds(port === 'release' ? 8 : 5), 'env');
  if (exposeSustain) b.control('sustain', settings.sustain, unit, 'env');
}
export function voiceOutput(b, source, amount = 1, useEnvelope = true) {
  if (useEnvelope) { b.add('amp', 'gain', {}, {}, 'Envelope level'); b.wire(source, 'amp'); b.wire('env', 'amp', 'gain'); source = 'amp'; }
  b.add('velocity', 'gain', {}, {}, 'Note velocity'); b.wire(source, 'velocity'); b.wire('note', 'velocity', 'gain', 'velocity');
  b.add('level', 'gain', {}, {}, 'Output level'); b.wire('velocity', 'level'); b.control('level', amount, level, 'level', 'gain');
  return b.finish('level');
}
export function oscillator(b, id, amplitude, ratio = 1, wave = 'saw') {
  b.add(id, 'oscillator', { amplitude }, { wave }, `${wave} oscillator`);
  if (ratio === 1) b.wire('note', id, 'frequency', 'pitch');
  else { b.add(`${id}-tuning`, 'multiply', { b: ratio }); b.wire('note', `${id}-tuning`, 'a', 'pitch'); b.wire(`${id}-tuning`, id, 'frequency'); }
  return id;
}
