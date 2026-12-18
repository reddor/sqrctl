import type { EngineNode, EngineEdge, EngineDocument, NodeTypeDescriptor } from '../editor/types';

export interface Preset {
  format: 'sqrctl.preset'; version: 1; id: string; revision: string;
  title: string; description: string; tags: string[]; assets: unknown[];
  requirements: { nodeTypes: Record<string, number>; context: 'any' | 'instrument' | 'outside-instrument' };
  graph: { root: string; nodes: Omit<EngineNode, 'incarnation'>[]; connections: EngineEdge[] };
}
export interface PresetCapture { preset: Preset; warnings: string[] }
export interface PresetRepository {
  list(): Promise<Preset[]>;
  save(preset: Preset, expectedRevision?: string): Promise<void>;
  remove(id: string, expectedRevision: string): Promise<void>;
}
export const presetCategories = ['Instruments', 'Percussion', 'MIDI', 'Delay', 'Reverb', 'Modulation', 'Distortion', 'Dynamics', 'Utilities', 'Effects', 'Groups'];
export function presetCategory(preset: Preset): string {
  const tags = new Set(preset.tags.map(tag => tag.toLowerCase()));
  if (tags.has('percussion') || tags.has('drums')) return 'Percussion';
  if (preset.graph.nodes.find(node => node.id === preset.graph.root)?.type === 'instrument' ||
      (tags.has('instrument') && preset.graph.nodes.some(node => node.type === 'instrument'))) return 'Instruments';
  if (tags.has('midi')) return 'MIDI';
  for (const [tag, name] of [['utility', 'Utilities'], ['dynamics', 'Dynamics'], ['mastering', 'Dynamics'], ['distortion', 'Distortion'], ['modulation', 'Modulation'], ['reverb', 'Reverb'], ['delay', 'Delay']] as const) {
    if (tags.has(tag)) return name;
  }
  return tags.has('effect') ? 'Effects' : 'Groups';
}
export function readPreset(value: unknown): Preset {
  const p = value as Preset;
  if (!p || p.format !== 'sqrctl.preset' || p.version !== 1) throw new Error('Unsupported preset format/version.');
  for (const [key, limit, empty] of [['id', 128, false], ['revision', 128, false], ['title', 160, false], ['description', 4000, true]] as const) {
    if (typeof p[key] !== 'string' || (!empty && !p[key].trim()) || new TextEncoder().encode(p[key]).length > limit) throw new Error(`Invalid preset ${key}.`);
  }
  if (!Array.isArray(p.tags) || p.tags.length > 24 || p.tags.some((t) => typeof t !== 'string' || new TextEncoder().encode(t).length > 64) || !Array.isArray(p.assets)) throw new Error('Invalid preset tags or assets.');
  if (!p.graph || !Array.isArray(p.graph.nodes) || !p.graph.nodes.length || !Array.isArray(p.graph.connections) || p.graph.nodes.length + p.graph.connections.length > 480) throw new Error('Presets support up to 480 nodes and connections combined.');
  if (!p.requirements || !['any', 'instrument', 'outside-instrument'].includes(p.requirements.context) || !p.requirements.nodeTypes || typeof p.requirements.nodeTypes !== 'object') throw new Error('Invalid preset requirements.');
  const ids = new Set<string>();
  for (const n of p.graph.nodes) {
    if (!n || typeof n.id !== 'string' || !n.id || n.id === 'root' || ids.has(n.id) || typeof n.type !== 'string' || typeof n.parent !== 'string' || typeof n.name !== 'string') throw new Error('Invalid preset node identity.');
    ids.add(n.id);
    for (const key of ['data', 'parameters', 'metadata'] as const) if (!n[key] || typeof n[key] !== 'object' || Array.isArray(n[key])) throw new Error(`Invalid node ${key}.`);
    if ('incarnation' in n || ['owner', 'deviceKey', 'available'].some((key) => key in n.data)) throw new Error('Presets cannot contain runtime identities or device bindings.');
  }
  const root = p.graph.nodes.find((n) => n.id === p.graph.root);
  if (!root || !['group', 'instrument'].includes(root.type) || root.parent) throw new Error('Preset root must be a group or instrument with no parent.');
  const byId = new Map(p.graph.nodes.map((n) => [n.id, n]));
  for (const n of p.graph.nodes) {
    let at = n; const seen = new Set<string>();
    while (at !== root) {
      if (seen.has(at.id) || !byId.has(at.parent)) throw new Error('Preset contains an external parent or a cycle.');
      seen.add(at.id); at = byId.get(at.parent)!;
    }
  }
  const edges = new Set<string>();
  for (const e of p.graph.connections) {
    if (!e || typeof e.id !== 'string' || edges.has(e.id) || !ids.has(e.from) || !ids.has(e.to) || typeof e.input !== 'string' || typeof e.output !== 'string') throw new Error('Invalid preset connection.');
    edges.add(e.id);
  }
  if (new TextEncoder().encode(JSON.stringify(p)).length > 900000) throw new Error('Preset exceeds the 900 KB package limit.');
  return structuredClone(p);
}
export function presetError(p: Preset, doc: EngineDocument | null, parent: string, types: Map<string, NodeTypeDescriptor>, supported = true): string | null {
  if (!supported) return 'This engine needs an update to support presets.';
  if (p.assets.length || p.graph.nodes.some((n) => n.type === 'sample' || n.type === 'sequencer.wave')) return 'Sample-backed presets require asset transfer support.';
  if (p.graph.nodes.some((n) => ['master', 'mixer.sum', 'audio.input', 'audio.output', 'midi.input', 'midi.output', 'osc.output'].includes(n.type))) return 'Keep permanent nodes and hardware connections outside presets.';
  for (const [type, version] of Object.entries(p.requirements.nodeTypes)) if (types.get(type)?.version !== version) return `Requires ${type} version ${version}.`;
  let node = doc?.nodes.find((n) => n.id === parent), voice = false;
  const seen = new Set<string>();
  while (node && !seen.has(node.id)) { seen.add(node.id); voice ||= node.type === 'instrument'; node = doc?.nodes.find((n) => n.id === node!.parent); }
  if (p.requirements.context === 'instrument' && !voice) return 'Requires an instrument.';
  if (p.requirements.context === 'outside-instrument' && voice) return 'Instruments cannot be nested; mixer nodes and MIDI generators must stay outside instruments.';
  if (doc && (doc.nodes.length + p.graph.nodes.length > 512 || doc.connections.length + p.graph.connections.length > 2048)) return 'This patch has insufficient graph capacity.';
  return null;
}
export function presetPorts(p: Preset) {
  const ports = p.graph.nodes.filter((n) => n.parent === p.graph.root && ['group.input', 'group.output'].includes(n.type));
  const inputs = [...(p.graph.nodes.find((n) => n.id === p.graph.root)?.type === 'instrument' ? ['MIDI'] : []), ...ports.filter((n) => n.type === 'group.input').map((n) => n.data.port)];
  return `${inputs.join(', ') || '—'} → ${ports.filter((n) => n.type === 'group.output').map((n) => n.data.port).join(', ') || '—'}`;
}
