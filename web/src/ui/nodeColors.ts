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
  sequence: { name: 'Sequencing', color: '#d0734f' },
  modulation: { name: 'Modulation', color: '#c5a4ec' },
  dynamics: { name: 'Dynamics', color: '#e39c67' },
  mixer: { name: 'Mixer', color: '#6bd0b4' },
};

export const categoryOf = (type: string): Category => {
  if (type.startsWith('mixer.')) return CATEGORIES.mixer;
  if (['lfo', 'random.smooth', 'sample.hold', 'slew', 'envelope.follow'].includes(type)) return CATEGORIES.modulation;
  if (['compressor', 'limiter', 'dynamics.curve'].includes(type)) return CATEGORIES.dynamics;
  if (['saturator', 'wavefolder', 'dc.block', 'reverb', 'filter.allpass', 'crossfade'].includes(type)) return CATEGORIES.effects;
  if (type === 'resonator.string') return CATEGORIES.sources;
  if (['amplitude.toDb', 'db.toAmplitude'].includes(type)) return CATEGORIES.math;
  if (['group', 'instrument', 'group.input', 'group.output'].includes(type)) return CATEGORIES.structure;
  if (['constant', 'oscillator', 'noise', 'pulse', 'sample'].includes(type)) return CATEGORIES.sources;
  if (['add', 'multiply', 'gain', 'clip'].includes(type)) return CATEGORIES.math;
  if (['filter', 'filter.svf', 'delay', 'feedback'].includes(type)) return CATEGORIES.effects;
  if (['note', 'envelope', 'adsr'].includes(type)) return CATEGORIES.voice;
  if (['channel.map', 'channel.merge', 'channel.sum', 'audio.input', 'audio.output'].includes(type))
    return CATEGORIES.io;
  if (['midi.input', 'midi.output', 'midi.merge', 'midi.transpose', 'midi.filter'].includes(type))
    return CATEGORIES.midi;
  if (['sequencer', 'automation'].includes(type)) return CATEGORIES.sequence;
  return CATEGORIES.structure;
};

export const handleColor = (kind: 'signal' | 'midi') => (kind === 'midi' ? '#c98bff' : '#56c08a');
