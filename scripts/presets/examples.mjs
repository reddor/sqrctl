import { library, key, values } from './builder.mjs';

// Pattern banks make the demonstrations usable in both Live and Arrange.
export function bank(notes, length = 16, name = 'Pattern') {
  return { patterns: [{ id: 'a', name, length, loop: true, notes }], slots: ['a'], clips: [{ id: 'clip-a', pattern: 'a', beat: 0, length, loop: false }] };
}
export function patch(title, description, bpm = 112) {
  const operations = [{ op: 'document.data', data: { title, description } }, { op: 'parameter.set', nodeId: 'master', portId: 'bpm', values: [bpm] }];
  const add = (id, type, data = {}, parameters = {}, name = id, position) => {
    operations.push({ op: 'node.create', id, type, name, data, parameters: Object.fromEntries(Object.entries(parameters).map(([k, v]) => [k, values(v)])), metadata: position ? { [key]: { position } } : {} }); return id;
  };
  const wire = (from, to, input = 'in', output = 'out') => operations.push({ op: 'connect', id: `demo-${operations.length}`, from, to, input, output });
  const insert = (id, alias = id, position) => {
    const p = library.find(p => p.id === `sqrctl.${id}`), name = local => `${alias}.${local}`;
    for (const node of p.graph.nodes) {
      const n = structuredClone(node);
      if (!n.parent && position) n.metadata[key] = { ...n.metadata[key], position };
      operations.push({ op: 'node.create', ...n, id: name(n.id), parent: n.parent ? name(n.parent) : 'root' });
    }
    for (const e of p.graph.connections) operations.push({ op: 'connect', ...e, id: name(e.id), from: name(e.from), to: name(e.to) });
    return name(p.graph.root);
  };
  const set = (nodeId, portId, value) => operations.push({ op: 'parameter.set', nodeId, portId, values: values(value) });
  const output = (source, port = 'out', position = [2100, 100]) => { const channel = add('channel', 'mixer.channel', {}, {}, 'Demo mix', position); wire(source, channel, 'in', port); };
  return { operations, add, wire, insert, set, output };
}
// Saved documents replace the current patch in the editor. Construction batches
// would merge instead, leaving old audio playing or colliding with local IDs.
export function snapshot(operations) {
  const node = (id, type, parent, position) => ({ id, type, parent, name: id, parameters: {}, data: {}, metadata: position ? { [key]: { position } } : {} });
  const nodes = [node('root', 'group', ''), node('master', 'master', 'root', [2540, 80]), node('mixer-sum', 'mixer.sum', 'root', [2540, 420])];
  const connections = [{ id: 'mixer-master', from: 'mixer-sum', output: 'out', to: 'master', input: 'audio' }];
  let data = {};
  for (const { op, ...entry } of operations) {
    if (op === 'node.create') nodes.push({ parent: 'root', ...entry });
    else if (op === 'connect') connections.push(entry);
    else if (op === 'parameter.set') nodes.find(n => n.id === entry.nodeId).parameters[entry.portId] = entry.values;
    else if (op === 'document.data') data = entry.data;
    else throw new Error(`Unsupported example operation: ${op}`);
  }
  return { format: 1, revision: '0', nextId: String(nodes.length + 1), data, nodes: nodes.map((n, i) => ({ ...n, incarnation: String(i) })), connections };
}
export function examples(writeFile) {
  const write = (file, patch) => writeFile(file, snapshot(patch.operations));
  {
    const p = patch('Percussion and strings', 'Six dry voices, eight beats each: Punch kick, Brush snare, Dust shaker, Dispersive wire, Double course and Rosin wash. Percussion uses short triggers; strings ring beyond note-off.', 112);
    for (const [index, id] of ['punch-kick', 'brush-snare', 'dust-shaker', 'dispersive-wire', 'double-course', 'rosin-wash'].entries()) {
      const instrument = p.insert(id, id, [450, index * 650]);
      const notes = [48, 55, 60, 64, 67, 60].map((note, step) => ({ beat: index * 8 + step, duration: index < 3 ? .05 : index === 5 ? .85 : .4, note, velocity: 80 + step % 3 * 10 }));
      const seq = p.add(`${id}-sequence`, 'sequencer', bank(notes, 48, id), {}, `${index + 1} · ${id}`, [0, index * 650]);
      const channel = p.add(`${id}-channel`, 'mixer.channel', {}, {}, id, [1100, index * 650]);
      p.wire(seq, instrument, 'midi'); p.wire(instrument, channel, 'in', 'audio');
    }
    write('examples/percussion-strings-showcase.json', p);
  }
  {
    const p = patch('Generator showcase', 'Press Play: four dry voices in sequence — Phase metal, Morph reed, Wooden modes and Struck alloy. Each takes eight beats. Open an instrument to explore the new generators.', 112);
    for (const [index, id] of ['phase-metal', 'morph-reed', 'wooden-modes', 'struck-alloy'].entries()) {
      const instrument = p.insert(id, id, [450, index * 650]);
      const notes = [48, 55, 60, 64, 67, 60].map((note, step) => ({ beat: index * 8 + step, duration: .6, note, velocity: 80 + (step % 3) * 10 }));
      const seq = p.add(`${id}-sequence`, 'sequencer', bank(notes, 32, id), {}, `${index + 1} · ${id}`, [0, index * 650]);
      const channel = p.add(`${id}-channel`, 'mixer.channel', {}, {}, id, [1100, index * 650]);
      p.wire(seq, instrument, 'midi'); p.wire(instrument, channel, 'in', 'audio');
    }
    write('examples/generator-showcase.json', p);
  }
  {
    const p = patch('Wavetable showcase', 'Press Play: four dry voices in sequence — Spectral drift, Drawbar glass, Vowel current and Prism pluck. Each takes eight beats. Open an instrument to explore the harmonic frames and curved envelopes.', 112);
    for (const [index, id] of ['spectral-drift', 'drawbar-glass', 'vowel-current', 'prism-pluck'].entries()) {
      const instrument = p.insert(id, id, [450, index * 650]);
      const notes = [48, 55, 60, 64, 67, 60].map((note, step) => ({ beat: index * 8 + step, duration: .6, note, velocity: 80 + (step % 3) * 10 }));
      const seq = p.add(`${id}-sequence`, 'sequencer', bank(notes, 32, id), {}, `${index + 1} · ${id}`, [0, index * 650]);
      const channel = p.add(`${id}-channel`, 'mixer.channel', {}, {}, id, [1100, index * 650]);
      p.wire(seq, instrument, 'midi'); p.wire(instrument, channel, 'in', 'audio');
    }
    write('examples/wavetable-showcase.json', p);
  }
  {
    const p = patch('Factory showcase', 'Press Play: sixteen beats of bass, pad, strings and drums. Echo time bends at beats 7 and 11. Open any instrument to study its voice. Patterns also appear in Live.');
    const hall = p.insert('soft-hall', 'soft-hall', [1050, 200]), master = p.insert('gentle-master', 'gentle-master', [1450, 200]), echo = p.insert('rubber-echo', 'rubber-echo', [650, 200]);
    p.set(hall, 'mix', .15); p.wire(echo, hall); p.wire(hall, master); p.output(master);
    for (const [index, id] of ['round-bass', 'wide-pad', 'plucked-string', 'deep-kick', 'noise-snare', 'crisp-hat'].entries()) {
      const instrument = p.insert(id, id, [200, index * 650]), notes = [];
      const note = (beat, duration, pitch, velocity = 85) => notes.push({ beat, duration, note: pitch, velocity });
      if (id === 'wide-pad') { for (const n of [48, 55, 60, 64]) note(0, 7, n, 55); for (const n of [45, 52, 57, 60]) note(8, 7, n, 55); }
      if (id === 'round-bass') for (let i = 0; i < 16; i++) note(i, .65, i < 8 ? 36 : 33, 95);
      if (id === 'plucked-string') for (let i = 0; i < 32; i++) note(i * .5, .22, [60, 64, 67, 71, 67, 64, 62, 67][i % 8] - (i >= 16 ? 3 : 0), 70 + (i % 3) * 8);
      if (id === 'deep-kick') for (let i = 0; i < 16; i++) note(i, .8, 36, 105);
      if (id === 'noise-snare') for (let i = 1; i < 16; i += 2) note(i, .65, 38, 80);
      if (id === 'crisp-hat') for (let i = 0; i < 32; i++) note(i * .5, .2, 42, i % 2 ? 50 : 65);
      const sequence = p.add(`sequence-${id}`, 'sequencer', bank(notes, 16, id), {}, id, [-250, index * 650]);
      p.wire(sequence, instrument, 'midi'); p.wire(instrument, id === 'plucked-string' ? echo : hall, 'in', 'audio');
    }
    p.add('tape-motion', 'automation', { length: 16, loop: false, interpolation: 'hold', points: [{ beat: 0, values: [.25] }, { beat: 7, values: [.42] }, { beat: 11, values: [.2] }] }); p.wire('tape-motion', echo, 'time');
    write('examples/factory-showcase.json', { operations: p.operations });
  }
  {
    const p = patch('MIDI chord and arpeggio', 'Press Play for an automated chord progression. Live keys also feed the same chain: chord → arpeggiator → Velvet keys → echo. Optional MIDI output can be bound to a device. Stop releases generated notes.');
    const chord = p.insert('midi-chord', 'chord', [420, 80]), arp = p.insert('midi-arpeggio', 'arp', [820, 80]), synth = p.insert('velvet-keys', 'synth', [1220, 80]), echo = p.insert('stereo-echo', 'echo', [1620, 80]);
    p.add('keys', 'midi.input', {}, {}, 'Live keys', [20, 80]);
    p.add('roots', 'sequencer', bank([48, 53, 45, 55].map((note, i) => ({ note, beat: i * 4, duration: 3.8, velocity: 86 })), 16, 'Chord roots'), {}, 'Chord roots', [20, 400]);
    p.wire('keys', 'roots'); p.wire('roots', chord); p.wire(chord, arp); p.wire(arp, synth, 'midi'); p.wire(synth, echo, 'in', 'audio'); p.output(echo);
    p.add('midi-out', 'midi.output', {}, {}, 'Optional MIDI device', [1220, 750]); p.wire(arp, 'midi-out'); write('examples/midi-chord-arp.json', { operations: p.operations });
  }
  {
    const p = patch('MIDI keyboard split and expression', 'Press Play for low bass and high PWM chords. Live keys record through the sequence. Notes below C4 (60) play bass; higher notes play strings. CC1 opens the strings filter. Use the pitch wheel for ±2 semitones.');
    const split = p.insert('midi-keyboard-split', 'split', [420, 100]), bass = p.insert('round-bass', 'bass', [900, 750]), cc = p.insert('midi-cc-cutoff', 'expression', [820, 100]), strings = p.insert('pwm-strings', 'strings', [1220, 100]), room = p.insert('small-room', 'room', [1640, 100]);
    p.set(cc, 'base', 1800); p.set(strings, 'sweep', 0); p.set(strings, 'attack', .12);
    const notes = [0, 4, 8, 12].flatMap((beat, i) => [36 + (i % 2 ? 5 : 0), ...[60, 64, 67].map(n => n + (i % 2 ? 5 : 0))].map(note => ({ note, beat, duration: 3.6, velocity: note < 60 ? 95 : 64 })));
    p.add('keys', 'midi.input', {}, {}, 'Keyboard + CC1 + pitch wheel', [20, 100]); p.add('sequence', 'sequencer', bank(notes, 16, 'Split performance'), {}, 'Split performance', [20, 500]);
    p.wire('keys', 'sequence'); p.wire('sequence', split); p.wire(split, bass, 'midi', 'low'); p.wire(split, cc, 'in', 'high'); p.wire(cc, strings, 'midi', 'notes'); p.wire(cc, strings, 'cutoff', 'cutoff');
    p.wire(strings, room, 'in', 'audio'); p.wire(bass, room, 'in', 'audio'); p.output(room); write('examples/midi-split-expression.json', { operations: p.operations });
  }
  {
    const p = patch('Signal-driven MIDI', 'Press Play: hold automation supplies MIDI note numbers and gate pulses, converted by Signal to MIDI. Velocity automation adds accents. Edit the three curves to build a custom note generator.', 120);
    const generator = p.insert('midi-gate-sequence', 'generator', [420, 100]), synth = p.insert('plucked-string', 'synth', [840, 100]), room = p.insert('small-room', 'room', [1260, 100]);
    const lane = (id, points, y) => p.add(id, 'automation', { length: 8, loop: true, interpolation: 'hold', points: points.map(([beat, value]) => ({ beat, values: [value] })) }, {}, id, [20, y]);
    lane('pitches', [60, 64, 67, 71, 69, 67, 64, 62].map((n, i) => [i, n]), 20);
    lane('gates', Array.from({ length: 16 }, (_, i) => [[i * .5, 1], [i * .5 + .3, 0]]).flat(), 340);
    lane('velocities', [[0, 105], [2, 72], [4, 95], [6, 65]], 660);
    p.wire('pitches', generator, 'note'); p.wire('gates', generator, 'gate'); p.wire('velocities', generator, 'velocity'); p.wire(generator, synth, 'midi'); p.wire(synth, room, 'in', 'audio'); p.output(room); write('examples/midi-signal-notes.json', { operations: p.operations });
  }
}
