// Visual identity for node types: a category label and a colour, grouped so the
// graph reads at a glance. Kept in one place so palette, nodes and legend agree.
export interface Category {
  name: string;
  color: string;
}

const CATEGORIES: Record<string, Category> = {
  structure: { name: 'Structure', color: '#8b93a7' },
  sources: { name: 'Sources', color: '#56c08a' },
  math: { name: 'Math', color: '#4f9cf9' },
  effects: { name: 'Effects', color: '#3aa6c9' },
  voice: { name: 'Voice', color: '#e0b34f' },
  io: { name: 'Audio I/O', color: '#c98bff' },
  midi: { name: 'MIDI', color: '#e0759b' },
  osc: { name: 'OSC', color: '#a5b8ff' },
  sequence: { name: 'Sequencing', color: '#d0734f' },
  modulation: { name: 'Modulation', color: '#c5a4ec' },
  dynamics: { name: 'Dynamics', color: '#e39c67' },
  mixer: { name: 'Mixer', color: '#6bd0b4' },
};

export const categoryOf = (type: string): Category => {
  if (type === 'osc.output') return CATEGORIES.osc;
  if (type === 'vst3') return CATEGORIES.effects;
  if (['noise.color', 'noise.dust', 'resonator.string.stiff'].includes(type)) return CATEGORIES.sources;
  if (type === 'envelope.percussive') return CATEGORIES.voice;
  if (type.startsWith('mixer.')) return CATEGORIES.mixer;
  if (['lfo', 'random.smooth', 'sample.hold', 'slew', 'envelope.follow'].includes(type)) return CATEGORIES.modulation;
  if (['compressor', 'limiter', 'dynamics.curve'].includes(type)) return CATEGORIES.dynamics;
  if (['saturator', 'wavefolder', 'dc.block', 'reverb', 'filter.allpass', 'crossfade'].includes(type)) return CATEGORIES.effects;
  if (['resonator.string', 'resonator.modal', 'exciter.burst', 'oscillator.phase', 'oscillator.morph'].includes(type)) return CATEGORIES.sources;
  if (['amplitude.toDb', 'db.toAmplitude'].includes(type)) return CATEGORIES.math;
  if (['group', 'instrument', 'group.input', 'group.output'].includes(type)) return CATEGORIES.structure;
  if (['constant', 'oscillator', 'oscillator.wavetable', 'noise', 'pulse', 'sample'].includes(type)) return CATEGORIES.sources;
  if (['add', 'frac', 'multiply', 'gain', 'clip'].includes(type)) return CATEGORIES.math;
  if (['filter', 'filter.svf', 'filter.crossover', 'delay', 'feedback'].includes(type)) return CATEGORIES.effects;
  if (['note', 'envelope', 'adsr', 'adsr.curved'].includes(type)) return CATEGORIES.voice;
  if (['channel.map', 'channel.merge', 'channel.sum', 'audio.input', 'audio.output'].includes(type))
    return CATEGORIES.io;
  if (type.startsWith('midi.'))
    return CATEGORIES.midi;
  if (['sequencer', 'sequencer.speech', 'sequencer.wave', 'automation', 'transport.beats'].includes(type)) return CATEGORIES.sequence;
  return CATEGORIES.structure;
};

export const handleColor = (kind: 'signal' | 'midi') => (kind === 'midi' ? '#c98bff' : '#56c08a');
