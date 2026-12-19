import { key, level, preset, values } from './builder.mjs';
import { electroPacks } from './electro.mjs';

// Build private voices without adding each piece of the kit to the library.
function hit(name, decay, build, { attack = .0005, curve = -.55, voices = 2 } = {}) {
  const b = preset('', name, '', [], { voices, pitchBendRange: 0 });
  b.add('note', 'note');
  b.add('env', 'envelope.percussive', { attack, decay, decayCurve: curve }, {}, 'Hit envelope');
  b.wire('note', 'env', 'trigger', 'gate');
  b.add('amp', 'gain'); b.wire('env', 'amp', 'gain');
  build(b);
  b.add('velocity', 'gain'); b.wire('amp', 'velocity'); b.wire('note', 'velocity', 'gain', 'velocity');
  b.output('velocity');
  return b;
}

function noise(b, amplitude, cutoff, mode = 'highpass') {
  b.add('noise', 'noise', { amplitude });
  b.add('filter', 'filter.svf', { cutoff, q: .75 }, { mode });
  b.wire('noise', 'filter'); b.wire('filter', 'amp');
}

function strike(b, amplitude, duration) {
  b.add('strike', 'exciter.burst', { amplitude, duration, brightness: .85 });
  b.wire('note', 'strike', 'gate', 'gate'); b.wire('strike', 'amp');
}

function skin(name, decay, frequency, drop, snap) {
  return hit(name, decay, b => {
    b.add('bend', 'envelope.percussive', { attack: 0, decay: .055, decayCurve: -.7 });
    b.wire('note', 'bend', 'trigger', 'gate');
    b.add('sweep', 'gain', { gain: drop }); b.wire('bend', 'sweep');
    b.add('pitch', 'add', { a: frequency }); b.wire('sweep', 'pitch', 'b');
    if (!frequency) b.wire('note', 'pitch', 'a', 'pitch');
    b.add('body', 'oscillator', { amplitude: snap ? .2 : .34 });
    b.wire('pitch', 'body', 'frequency'); b.wire('body', 'amp');
    if (snap) noise(b, snap, 2600);
    else strike(b, .12, .007);
  }, { voices: frequency ? 2 : 6 });
}

function wood(name, frequency, decay) {
  return hit(name, decay, b => {
    b.add('stick', 'oscillator', { frequency, amplitude: .21 });
    b.add('ring', 'oscillator', { frequency: frequency * 1.64, amplitude: .105 });
    b.wire('stick', 'amp'); b.wire('ring', 'amp'); strike(b, .14, .004);
  });
}

function cowbell(is808) {
  return hit('Cowbell', is808 ? .32 : .21, b => {
    b.add('low', 'pulse', { frequency: is808 ? 540 : 615, amplitude: .18 });
    b.add('high', 'pulse', { frequency: is808 ? 800 : 910, amplitude: .18 });
    b.add('band', 'filter.svf', { cutoff: is808 ? 1050 : 1350, q: .85 }, { mode: 'bandpass' });
    b.wire('low', 'band'); b.wire('high', 'band'); b.wire('band', 'amp');
  });
}

function hats(is808) {
  // Sharing a single voice makes each new stroke choke the previous one.
  return hit('Hi-hats', .07, b => {
    const hz = note => 440 * 2 ** ((note - 69) / 12);
    // Scale pitch from closed (42) to open (46), keeping pedal (44) short.
    b.add('offset', 'add', { b: -hz(42) }); b.wire('note', 'offset', 'a', 'pitch');
    b.add('openness', 'gain', { gain: 1 / (hz(46) - hz(42)) }); b.wire('offset', 'openness');
    b.add('curve', 'multiply'); b.wire('openness', 'curve', 'a'); b.wire('openness', 'curve', 'b');
    b.add('tail', 'crossfade', { a: is808 ? .075 : .055, b: is808 ? .52 : .68 }, {}, 'Closed / open decay');
    b.wire('curve', 'tail', 'mix'); b.wire('tail', 'env', 'decay');
    b.add('high', 'filter.svf', { cutoff: is808 ? 6100 : 7800, q: .85 }, { mode: 'highpass' });
    b.add('air', 'noise', { amplitude: is808 ? .13 : .21 }); b.wire('air', 'high');
    const frequencies = is808 ? [205.3, 304.4, 369.6, 522.7, 540, 800] : [1341, 2377, 3869];
    for (const [i, frequency] of frequencies.entries()) {
      b.add(`metal-${i}`, 'pulse', { frequency, amplitude: is808 ? .12 : .085 });
      b.wire(`metal-${i}`, 'high');
    }
    b.add('top', 'filter.svf', { cutoff: is808 ? 12400 : 15500 }, { mode: 'lowpass' });
    b.wire('high', 'top'); b.wire('top', 'amp');
  }, { voices: 1, curve: -.46 });
}

function cymbal(is808, ride) {
  return hit(ride ? 'Ride' : 'Crash', ride ? 1.35 : 1.85, b => {
    noise(b, ride ? .105 : .22, is808 ? 5300 : 6800);
    b.add('mod', 'oscillator', { frequency: is808 ? 2687 : 3421, amplitude: ride ? .27 : .65 });
    b.add('bell', 'oscillator.phase', { frequency: ride ? 813 : 1091, amplitude: ride ? .11 : .055, feedback: .08 });
    b.wire('mod', 'bell', 'phase'); b.wire('bell', 'amp');
    strike(b, ride ? .25 : .1, .013);
  }, { attack: ride ? .0005 : .003, curve: -.65 });
}

const miami = id => electroPacks['miami-pressure'].find(p => p.id === `sqrctl.miami-${id}`);
for (const model of ['808', '909']) {
  const is808 = model === '808';
  const character = is808 ? 'Deep sine kick, round snare and metallic hats.' : 'Punchy kick, bright snare and sizzling hats.';
  const kit = preset(`drum-machine-${model}`, `${model} drum machine`,
    `${character} Velocity-sensitive one-shots on all MIDI channels. 35 short kick, 36 kick, 37 rim, 38 snare, 39 clap, 40 electric snare, 41/43/45/47/48/50 toms, 42/44/46 closed/pedal/open hats, 49 crash, 51 ride, 56 cowbell, 70 maracas, 75 claves. Open the group to edit the note filters and sounds.`,
    ['instrument', 'percussion', 'drums', 'drum machine', 'kit', model]);
  const midi = kit.input('midi', 'midi', 'Pads / sequencer');
  const mix = kit.add('mix', 'gain', {}, {}, 'Kit level');
  const node = id => kit.graph.nodes.find(n => n.id === id);
  const position = (id, x, y) => {
    const n = node(id);
    n.metadata[key] = { ...n.metadata[key], position: [x, y] };
  };
  // Align each filter with its destination, including the shared tom and hat banks.
  let y = 0;
  function part(id, notes, voice, settings = {}) {
    const instrument = kit.embed(voice, id + '-');
    const n = node(instrument);
    if (notes.length === 1) n.name = notes[0][1];
    for (const [port, value] of Object.entries(settings)) n.parameters[port] = values(value);
    const height = Math.max(notes.length * 112, 150 + 34 * voice.graph.nodes.filter(n => n.type === 'group.input').length);
    position(instrument, 840, y);
    for (const [i, [note, label]] of notes.entries()) {
      const filter = kit.add(`pad-${note}`, 'midi.filter', {}, { channel: -1, low: note, high: note }, `${note} · ${label}`);
      position(filter, 420, y + i * 112);
      kit.wire(midi, filter); kit.wire(filter, instrument, 'midi');
    }
    y += height;
    return instrument;
  }
  function strip(id, gain, ...instruments) {
    const bus = kit.add(id, 'gain', {}, {}, `${id} level`);
    for (const instrument of instruments) kit.wire(instrument, bus, 'in', 'audio');
    const control = kit.control(id, gain, level, bus, 'gain');
    position(control, 1260, y - 110); position(bus, 1680, y - 150);
    kit.wire(bus, mix);
  }

  strip('kick', 1,
    part('kick', [[36, 'Kick']], miami(is808 ? 'subquake-808' : 'trunk-punch'),
      is808 ? { tune: 46, decay: 1.15, drive: 5.5, click: .04, level: 1.3 } : { tune: 53, decay: .46, drive: 10, click: .17, level: 1.15 }),
    part('short', [[35, 'Short kick']], skin('Short kick', .28, is808 ? 54 : 62, is808 ? 90 : 175)));
  strip('snare', .9,
    part('snare', [[38, 'Snare']], miami('concrete-snare'),
      is808 ? { tune: 174, cutoff: 1120, snap: .24, drive: 4, level: 1.4 } : { tune: 204, cutoff: 2200, snap: .18, drive: 10, level: 1.27 }),
    part('electric', [[40, 'Electric snare']], skin('Electric snare', .16, is808 ? 224 : 248, 68, is808 ? .24 : .34)));
  strip('clap', 1.25, part('clap', [[39, 'Clap']], miami('block-clap'),
    is808 ? { tone: 1190, spread: .012, tail: .25 } : { tone: 1660, spread: .009, tail: .18 }));
  strip('hats', is808 ? 1 : .85, part('hat', [[42, 'Closed hat'], [44, 'Pedal hat'], [46, 'Open hat']], hats(is808)));
  strip('toms', .7, part('tom', [[41, 'Low floor tom'], [43, 'High floor tom'], [45, 'Low tom'],
    [47, 'Low-mid tom'], [48, 'High-mid tom'], [50, 'High tom']], skin('Toms', is808 ? .58 : .38, 0, is808 ? 26 : 72)));
  strip('cymbals', .6, part('crash', [[49, 'Crash']], cymbal(is808, false)), part('ride', [[51, 'Ride']], cymbal(is808, true)));
  strip('percussion', .8,
    part('rim', [[37, 'Rimshot']], wood('Rimshot', is808 ? 510 : 675, .067)),
    part('bell', [[56, 'Cowbell']], cowbell(is808)),
    part('shaker', [[70, 'Maracas']], hit('Maracas', is808 ? .105 : .075, b => noise(b, .21, 5200), { attack: .009 })),
    part('claves', [[75, 'Claves']], wood('Claves', is808 ? 2450 : 2730, .095)));
  const center = y / 2;
  position(midi, 0, center);
  position(kit.control('level', .9, level, mix, 'gain', 'Kit level'), 1680, y + 40);
  position(mix, 2100, center);
  const ceiling = kit.add('ceiling', 'limiter', { ceiling: -1, release: .07 }, { lookaheadMs: 0 }, 'Peak protection');
  kit.wire(mix, ceiling); position(ceiling, 2520, center);
  position(kit.output(ceiling, 'audio'), 2940, center);
  kit.finish().revision = '1';
}
