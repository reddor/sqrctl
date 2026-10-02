import { preset, range, hz } from './builder.mjs';

// Portable group ports keep hardware bindings outside reusable presets.
{
  const b = preset('midi-chord', 'Major seventh chord', 'MIDI in/out: each root becomes 0, 4, 7, 11 semitones. Open the group to edit intervals (0, 3, 7, 10 gives minor seventh). Velocity and channel are preserved; controllers pass through once.', ['midi', 'chord', 'basic']);
  b.add('chord', 'midi.chord', {}, { intervals: [0, 4, 7, 11] }); b.wire(b.input('in', 'midi', 'Root notes'), 'chord'); b.finish('chord', 'out', 'midi');
}
{
  const b = preset('midi-arpeggio', 'Two octave arpeggio', 'MIDI in/out: held notes become an up/down arpeggio across two octaves. Rate is beats per step (0.25 = sixteenths); gate is a step fraction. Press Play, then hold notes. Sustain pedal is supported.', ['midi', 'arpeggiator']);
  b.add('arp', 'midi.arpeggiator', {}, { direction: 'updown', octaves: 2 }); b.wire(b.input('in', 'midi', 'Held notes'), 'arp'); b.control('rate', .25, range(1 / 64, 4, 'logarithmic', 1 / 64), 'arp'); b.control('gate', .65, range(.01, 1, 'linear', .01), 'arp'); b.finish('arp', 'out', 'midi');
}
{
  const b = preset('midi-octave-layer', 'Octave layer', 'MIDI in/out: add an octave below every incoming note. One chord processor preserves controller messages once and avoids doubling them through parallel routes. Open the group to change the interval.', ['midi', 'transpose']);
  b.add('chord', 'midi.chord', {}, { intervals: [0, -12] }); b.wire(b.input('in', 'midi', 'Notes'), 'chord'); b.finish('chord', 'out', 'midi');
}
{
  const b = preset('midi-keyboard-split', 'Keyboard split', 'Route notes 0–59 to low and 60–127 to high. Connect each MIDI output to a different instrument. Open the filters to change split point or channel (-1 = all). Controllers reach both zones.', ['midi', 'routing', 'basic']);
  b.input('in', 'midi', 'Keyboard');
  for (const [port, low, high] of [['low', 0, 59], ['high', 60, 127]]) { b.add(port, 'midi.filter', {}, { channel: -1, low, high }); b.wire('input-in', port); b.output(port, port, 'midi'); }
  b.finish();
}
{
  const b = preset('midi-cc-cutoff', 'Mod wheel to cutoff', 'MIDI passes through notes; cutoff is a smoothed Hz signal: base + CC1 × amount. Connect notes to a synth MIDI input and cutoff to its cutoff input. Open the converter to select a different CC or channel. Works while stopped.', ['midi', 'controller', 'modulation']);
  b.input('in', 'midi', 'Keyboard + mod wheel'); b.add('cc', 'midi.to_float', {}, { mode: 'cc', controller: 1, channel: -1 }); b.wire('input-in', 'cc');
  b.add('sweep', 'gain'); b.wire('cc', 'sweep'); b.control('amount', 6000, hz(0, 14000), 'sweep', 'gain');
  b.add('offset', 'add'); b.wire('sweep', 'offset', 'a'); b.control('base', 300, hz(20, 4000), 'offset', 'b');
  b.add('smooth', 'slew', { rise: .025, fall: .04 }); b.wire('offset', 'smooth'); b.output('input-in', 'notes', 'midi'); b.finish('smooth', 'cutoff');
}
{
  const b = preset('midi-gate-sequence', 'Signal to MIDI', 'Generate MIDI notes from signal controls. Note is a MIDI number, velocity is 1–127 and gate above 0.5 starts a note while Play is active. Wire automation or a square LFO into gate; defaults stay silent.', ['midi', 'generator', 'basic']);
  b.add('generator', 'midi.note', {}, { channel: 0 }); b.control('note', 60, range(0, 127, 'linear', 1), 'generator'); b.control('velocity', 100, range(1, 127, 'linear', 1), 'generator'); b.control('gate', 0, range(0, 1, 'linear', 1), 'generator'); b.finish('generator', 'out', 'midi');
}
