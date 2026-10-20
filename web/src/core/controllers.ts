// Device knowledge lives here, independent of Web MIDI and the engine protocol.
// Add a profile to this registry to support another vendor/model.
export type MidiSource = 'performance' | 'control';
export type ControllerMode = 'absolute' | 'relative-twos-complement' | 'relative-offset' | 'relative-sign';
export const controllerActions = {
  playStop: 'Play / Stop', stop: 'Stop', record: 'Record', undo: 'Undo', redo: 'Redo', panic: 'Panic',
} as const;
export type KnobTarget = `knob${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`;
export type ControllerTarget = keyof typeof controllerActions | KnobTarget;
export interface ControllerBinding {
  target: ControllerTarget;
  source: MidiSource;
  kind: 'cc' | 'note';
  channel: number; // zero based
  number: number;
  mode: ControllerMode;
}
export interface ControllerPort { name: string; manufacturer?: string }
export interface ControllerProfile {
  id: string;
  name: string;
  matches(port: ControllerPort): boolean;
  portRole(port: ControllerPort): MidiSource | 'auxiliary';
  help: string;
}

export const controllerProfiles: readonly ControllerProfile[] = [
  {
    id: 'akai-mpk-mini-iv', name: 'AKAI MPK mini IV',
    matches: p => /\bmpk[\s_-]*mini[\s_-]*(iv|4|mk4)\b/i.test(p.name),
    portRole: p => /\b(software|daw)\b/i.test(p.name) ? 'control'
      : /\b(plugin|din)\b/i.test(p.name) || /(?:MIDIIN|port)\s*[2-5]\b/i.test(p.name) ? 'auxiliary' : 'performance',
    help: 'Choose MIDI Port for keys and pads, and Software Control Port for buttons (or DAW Port in DAW mode). Use a User Preset with knobs in Abs mode, then Learn each knob and button. On Windows, unnamed MIDIIN ports may require manual selection. Keep the arpeggiator clock Internal.',
  },
  {
    id: 'generic', name: 'Generic MIDI controller', matches: () => true,
    portRole: () => 'performance',
    help: 'Learn buttons and CC knobs on your keyboard input or a separate control input. Choose the knob mode that matches your hardware. Unmapped keyboard messages continue to the MIDI destination.',
  },
];
export function controllerProfile(id: string) { return controllerProfiles.find(p => p.id === id) ?? controllerProfiles.find(p => p.id === 'generic')!; }
export function detectController(port: ControllerPort) { return controllerProfiles.find(p => p.id !== 'generic' && p.matches(port)) ?? controllerProfile('generic'); }
export function isKnob(target: string): target is KnobTarget { return /^knob[1-8]$/.test(target); }
export const controllerTargets: ControllerTarget[] = [...Object.keys(controllerActions) as (keyof typeof controllerActions)[], ...Array.from({ length: 8 }, (_, i) => `knob${i + 1}` as KnobTarget)];
export const controllerModes: Record<ControllerMode, string> = {
  absolute: 'Absolute', 'relative-twos-complement': 'Relative: 1 / 127',
  'relative-offset': 'Relative: 65 / 63', 'relative-sign': 'Relative: 1 / 65',
};

export function controllerMessage(data: number) {
  const status = data & 0xf0, channel = data & 15, number = (data >> 8) & 127, value = (data >> 16) & 127;
  if (status === 0xb0) return { kind: 'cc' as const, channel, number, value };
  if (status === 0x90 || status === 0x80) return { kind: 'note' as const, channel, number, value: status === 0x80 ? 0 : value };
}
export function learnController(target: ControllerTarget, source: MidiSource, data: number): ControllerBinding | undefined {
  const message = controllerMessage(data);
  if (!message || (isKnob(target) ? message.kind !== 'cc' || message.number >= 120 : message.value === 0)) return;
  return { target, source, kind: message.kind, channel: message.channel, number: message.number, mode: 'absolute' };
}
export function matchesController(binding: ControllerBinding, source: MidiSource, data: number) {
  const message = controllerMessage(data);
  return !!message && binding.source === source && binding.kind === message.kind && binding.channel === message.channel && binding.number === message.number;
}
export function replaceControllerBinding(bindings: ControllerBinding[], binding: ControllerBinding) {
  return [...bindings.filter(b => b.target !== binding.target && !(b.source === binding.source && b.kind === binding.kind && b.channel === binding.channel && b.number === binding.number)), binding];
}
export function controllerDelta(value: number, mode: ControllerMode) {
  if (mode === 'relative-offset') return value - 64;
  if (mode === 'relative-sign') return value < 64 ? value : 64 - value;
  return value < 64 ? value : value - 128;
}
export function controllerBindingLabel(binding: ControllerBinding) {
  return `${binding.source === 'control' ? 'Control' : 'Keys'} · Ch ${binding.channel + 1} · ${binding.kind === 'cc' ? 'CC' : 'Note'} ${binding.number}`;
}

// Local device preferences never become patch data or require engine changes.
// Validate storage because it may be stale, edited, or from a newer app version.
export function parseControllerBindings(json: string | null): ControllerBinding[] {
  try {
    const value: unknown = JSON.parse(json ?? 'null');
    if (!Array.isArray(value)) return [];
    const result: ControllerBinding[] = [];
    for (const b of value.slice(0, 128)) {
      if (!b || !controllerTargets.includes(b.target) || !['performance', 'control'].includes(b.source)
        || !['cc', 'note'].includes(b.kind) || !Number.isInteger(b.channel) || b.channel < 0 || b.channel > 15
        || !Number.isInteger(b.number) || b.number < 0 || b.number > 127 || !Object.hasOwn(controllerModes, b.mode)
        || (isKnob(b.target) && (b.kind !== 'cc' || b.number >= 120))) continue;
      const binding: ControllerBinding = { target: b.target, source: b.source, kind: b.kind, channel: b.channel, number: b.number, mode: b.mode };
      result.splice(0, result.length, ...replaceControllerBinding(result, binding));
    }
    return result;
  } catch { return []; }
}
