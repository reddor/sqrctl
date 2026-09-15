import { EDITOR_METADATA_KEY, type EditorMetadata, type EngineNode, type PortDescriptor, type SliderRange } from './types';

export function editorMetadata(node: EngineNode): EditorMetadata {
  const value = node.metadata?.[EDITOR_METADATA_KEY];
  return value && typeof value === 'object' && !Array.isArray(value) ? value as EditorMetadata : {};
}

export function validRange(range: SliderRange): boolean {
  return Number.isFinite(range.min) && Number.isFinite(range.max) && range.min < range.max
    && Math.abs(range.min) <= 1e9 && Math.abs(range.max) <= 1e9
    && (range.step === 'any' || (Number.isFinite(range.step) && range.step > 0 && range.step <= range.max - range.min));
}

// Linked stereo edits move both channels by the same amount, preserving their
// offset. Ctrl/Alt address L/R regardless of which visible slider was grabbed.
export function editSliderValues(values: number[], value: number, channel: number,
  ctrl: boolean, alt: boolean, range: SliderRange): number[] {
  const clamp = (v: number) => Math.max(range.min, Math.min(range.max, v));
  if (values.length > 2) return values.map((v, i) => i === channel ? clamp(value) : v);
  if (ctrl && alt) return [values[0]];
  const next = values.length === 1 && (ctrl || alt) ? [values[0], values[0]] : [...values];
  if (ctrl || alt) next[alt ? 1 : 0] = clamp(value);
  else {
    const delta = value - next[channel];
    for (let i = 0; i < next.length; i++) next[i] = clamp(next[i] + delta);
  }
  return next;
}

// Defaults depend on the port definition, never on the changing parameter value.
export function sliderRange(node: EngineNode, port: PortDescriptor): SliderRange {
  if (node.type === 'master' && port.id === 'bpm') return { min: 1, max: 1000, step: .1 };
  if (node.type.startsWith('mixer.')) {
    if (port.id.startsWith('send:')) return { min: 0, max: 1, step: .01 };
    if (port.id === 'gain') return { min: 0, max: 4, step: 'any' };
    if (port.id === 'pan') return { min: -1, max: 1, step: .01 };
    if (port.id === 'mute' || port.id === 'solo') return { min: 0, max: 1, step: 1 };
  }
  const saved = editorMetadata(node).sliders?.[port.id];
  if (saved && validRange(saved)) return saved;
  if (node.type === 'lfo' || node.type === 'random.smooth') {
    if (port.id === 'frequency') return { min: 0, max: 20, step: 'any' };
  }
  if (['threshold', 'ceiling'].includes(port.id)) return { min: -60, max: 0, step: .1 };
  if (['drive', 'makeup', 'trim'].includes(port.id)) return { min: -24, max: 36, step: .1 };
  if (port.id === 'ratio') return { min: 1, max: 20, step: .1 };
  if (port.id === 'knee') return { min: 0, max: 24, step: .1 };
  if (['mix', 'brightness', 'damping', 'pluck'].includes(port.id)) return { min: 0, max: 1, step: 'any' };
  if (port.id === 'seconds' && node.type === 'delay') return { min: 0, max: 2, step: 'any' };
  if (['rise', 'fall'].includes(port.id)) return { min: 0, max: 2, step: 'any' };
  if (['frequency', 'cutoff'].includes(port.id)) return { min: 0, max: 20000, step: 'any' };
  if (['amplitude', 'gain', 'limit'].includes(port.id)) return { min: 0, max: 2, step: 'any' };
  if (['width', 'sustain', 'gate', 'feedback'].includes(port.id)) return { min: 0, max: 1, step: 'any' };
  if (['attack', 'decay', 'release', 'seconds'].includes(port.id)) return { min: 0, max: 10, step: 'any' };
  const bound = Math.max(1, ...(port.default ?? [0]).map((v) => Math.abs(v) * 2));
  return { min: -bound, max: bound, step: 'any' };
}
