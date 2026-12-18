import { EDITOR_METADATA_KEY, type EditorMetadata, type EngineNode, type PortDescriptor, type SliderRange } from './types';

export function editorMetadata(node: Pick<EngineNode, 'metadata'>): EditorMetadata {
  const value = node.metadata?.[EDITOR_METADATA_KEY];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const meta = value as EditorMetadata, p = meta.position;
  if (p !== undefined && (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) {
    return { ...meta, position: undefined };
  }
  return meta;
}

export function validRange(range: SliderRange): boolean {
  return Number.isFinite(range.min) && Number.isFinite(range.max) && range.min < range.max
    && Math.abs(range.min) <= 1e9 && Math.abs(range.max) <= 1e9
    && (range.scale === undefined || ['linear', 'logarithmic', 'power'].includes(range.scale))
    && (range.scale !== 'logarithmic' || range.min >= 0)
    && (range.step === 'any' || (Number.isFinite(range.step) && range.step > 0 && range.step <= range.max - range.min));
}

// Curved sliders use normalized positions. A small offset permits an exact
// zero endpoint on frequency controls; positive ranges use a true log scale.
export function sliderPosition(value: number, range: SliderRange): number {
  const clamped = Math.max(range.min, Math.min(range.max, value));
  if (range.scale === 'logarithmic') {
    const floor = range.min > 0 ? range.min : range.max / 1000;
    return Math.log1p((clamped - range.min) / floor) / Math.log1p((range.max - range.min) / floor);
  }
  const position = (clamped - range.min) / (range.max - range.min);
  return range.scale === 'power' ? Math.sqrt(position) : position;
}

export function sliderValue(position: number, range: SliderRange): number {
  const t = Math.max(0, Math.min(1, position));
  if (t === 0) return range.min;
  if (t === 1) return range.max;
  let value: number;
  if (range.scale === 'logarithmic') {
    const floor = range.min > 0 ? range.min : range.max / 1000;
    value = range.min + floor * Math.expm1(t * Math.log1p((range.max - range.min) / floor));
  } else value = range.min + (range.max - range.min) * (range.scale === 'power' ? t * t : t);
  if (range.step !== 'any') value = range.min + Math.round((value - range.min) / range.step) * range.step;
  return Math.max(range.min, Math.min(range.max, value));
}

export function sliderKeyValue(value: number, key: string, range: SliderRange): number | undefined {
  if (key === 'Home') return range.min;
  if (key === 'End') return range.max;
  const direction = ['ArrowRight', 'ArrowUp', 'PageUp'].includes(key) ? 1 : ['ArrowLeft', 'ArrowDown', 'PageDown'].includes(key) ? -1 : 0;
  if (!direction) return undefined;
  const next = sliderValue(sliderPosition(value, range) + direction * (key.startsWith('Page') ? .1 : .01), range);
  // A coarse step must still advance when a small movement rounds back to the
  // current value (especially at the bottom of a logarithmic slider).
  if (range.step !== 'any' && direction * (next - value) <= 0) return Math.max(range.min, Math.min(range.max, value + direction * range.step));
  return next;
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
  if (node.type === 'vst3' && /^p\d+$/.test(port.id)) return { min: 0, max: 1, step: 'any' };
  if (node.type === 'master' && port.id === 'bpm') return { min: 1, max: 1000, step: .1 };
  const saved = editorMetadata(node).sliders?.[port.id];
  if (saved && validRange(saved)) return saved;
  if (node.type === 'sample') {
    if (port.id === 'gate') return { min: 0, max: 1, step: 1 };
    if (port.id === 'rate') return { min: 0, max: 16, step: .01, scale: 'power' };
    if (port.id === 'pitch') return { min: 0, max: 16000, step: .01, scale: 'logarithmic' };
  }
  if (node.type === 'midi.note') {
    if (port.id === 'note' || port.id === 'velocity') return { min: 0, max: 127, step: 1 };
    if (port.id === 'gate') return { min: 0, max: 1, step: 1 };
  }
  if (node.type === 'midi.arpeggiator') {
    if (port.id === 'rate') return { min: 1 / 64, max: 64, step: 1 / 64, scale: 'logarithmic' };
    if (port.id === 'gate') return { min: .01, max: 1, step: .01 };
  }
  if (node.type.startsWith('mixer.')) {
    if (port.id.startsWith('send:')) return { min: 0, max: 1, step: .01 };
    if (port.id === 'gain') return { min: 0, max: 4, step: 'any' };
    if (port.id === 'pan') return { min: -1, max: 1, step: .01 };
    if (port.id === 'mute' || port.id === 'solo') return { min: 0, max: 1, step: 1 };
  }
  if (node.type === 'lfo' || node.type === 'random.smooth') {
    if (port.id === 'frequency') return { min: 0, max: 20, step: 'any' };
  }
  if (node.type === 'oscillator.phase') {
    if (port.id === 'phase') return { min: -2, max: 2, step: 'any' };
    if (port.id === 'feedback') return { min: -1, max: 1, step: 'any' };
  }
  if (node.type === 'oscillator.wavetable' && port.id === 'position') return { min: 0, max: 1, step: 'any' };
  if (['adsr.curved', 'envelope.percussive'].includes(node.type) && port.id.endsWith('Curve')) return { min: -1, max: 1, step: 'any' };
  if (node.type === 'noise.dust' && port.id === 'density') return { min: 0, max: 10000, step: 'any', scale: 'logarithmic' };
  if (node.type === 'resonator.string.stiff' && port.id === 'pickup') return { min: .02, max: .5, step: 'any' };
  if (port.id === 'stiffness') return { min: 0, max: 1, step: 'any' };
  if (node.type === 'exciter.burst' && port.id === 'duration') return { min: 0, max: .1, step: 'any', scale: 'logarithmic' };
  if (node.type === 'resonator.modal' && port.id === 'decay') return { min: .01, max: 30, step: 'any', scale: 'logarithmic' };
  if (['threshold', 'ceiling'].includes(port.id)) return { min: -60, max: 0, step: .1 };
  if (['drive', 'makeup', 'trim'].includes(port.id)) return { min: -24, max: 36, step: .1 };
  if (port.id === 'ratio') return { min: 1, max: 20, step: .1 };
  if (port.id === 'knee') return { min: 0, max: 24, step: .1 };
  if (['mix', 'brightness', 'damping', 'pluck', 'shape', 'structure'].includes(port.id)) return { min: 0, max: 1, step: 'any' };
  if (port.id === 'seconds' && node.type === 'delay') return { min: 0, max: 2, step: 'any' };
  if (['rise', 'fall'].includes(port.id)) return { min: 0, max: 2, step: 'any' };
  if (['frequency', 'cutoff'].includes(port.id)) return { min: 0, max: 20000, step: 'any', scale: 'logarithmic' };
  if (['amplitude', 'gain', 'limit'].includes(port.id)) return { min: 0, max: 2, step: 'any', scale: 'power' };
  if (['width', 'sustain', 'gate', 'feedback'].includes(port.id)) return { min: 0, max: 1, step: 'any' };
  if (['attack', 'decay', 'release', 'seconds'].includes(port.id)) return { min: 0, max: 10, step: 'any' };
  const bound = Math.max(1, ...(port.default ?? [0]).map((v) => Math.abs(v) * 2));
  return { min: -bound, max: bound, step: 'any' };
}
