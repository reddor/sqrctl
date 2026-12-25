import { selectionClosure } from '../editor/actions';
import { inInstrument } from '../editor/mixer';
import { descriptorFor, instrumentInput, replacementKind, supportsPorts } from '../editor/ports';
import { presetDescriptor } from '../editor/presets';
import { canReplace, chainRole, isInlineEffect, type ChainStep } from '../editor/signalChain';
import type { EngineDocument, NodeTypeDescriptor } from '../editor/types';
import { presetCategories, presetCategory, presetError, type Preset } from '../presets/model';
import type { LibraryEntry } from '../presets/store';
import { categoryOf } from './nodeColors';

type Types = Map<string, NodeTypeDescriptor>;
export type PatchTarget = { kind: 'canvas'; position: [number, number] } | { kind: 'wire' | 'replace'; id: string };
export type SoundTarget = PatchTarget | { kind: 'presets'; steps: ChainStep[] } | { kind: 'parallel' | 'insert' }
  | { kind: 'audition'; step: ChainStep };
export type SoundItem = string | Preset;
export interface SoundOption {
  key: string; item: SoundItem; name: string; category: string; color: string; detail: string; hint: string;
  source?: LibraryEntry['source'];
  favorite?: boolean;
}

export interface SoundFilter { query: string; category: string; favoritesOnly?: boolean }
export function filterSounds(options: SoundOption[], { query, category, favoritesOnly }: SoundFilter) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const groups = new Map<string, SoundOption[]>();
  const matches: SoundOption[] = [];
  for (const option of options) {
    if (favoritesOnly && !option.favorite) continue;
    const text = [option.name, option.category, option.source, option.hint].join(' ').toLowerCase();
    const match = terms.every(t => text.includes(t));
    if (!match && option.category !== category) continue;
    if (!groups.has(option.category)) groups.set(option.category, []);
    if (match) { groups.get(option.category)!.push(option); matches.push(option); }
  }
  const active = groups.has(category) ? category : '';
  return { groups, active, count: matches.length, visible: groups.get(active) ?? matches };
}

export function paletteTypes(types: Types, doc: EngineDocument | null, parent: string) {
  const inside = doc && inInstrument(doc, parent);
  return [...types.values()].filter(({ type }) => {
    if (type === 'master' || type === 'mixer.sum') return false;
    if (parent === 'root' && ['group.input', 'group.output'].includes(type)) return false;
    return !inside || !(type.startsWith('mixer.') || ['midi.note', 'midi.arpeggiator', 'vst3', 'osc.output', 'sequencer.speech', 'sequencer.wave'].includes(type));
  });
}

export function soundOptions(target: SoundTarget, parent: string, doc: EngineDocument, types: Types,
  entries: LibraryEntry[], supported: boolean, presets: boolean): SoundOption[] {
  const edge = target.kind === 'wire' && doc.connections.find(e => e.id === target.id);
  const source = edge && doc.nodes.find(n => n.id === edge.from);
  const kind = source && descriptorFor(doc, source, types)?.outputs.find(p => p.id === edge.output)?.kind;
  const fitsWire = (d: NodeTypeDescriptor) => {
    // A synth's level and envelope controls are signal ports too. Inserting a
    // MIDI device on an audio cable needs an actual audio input.
    const midiDevice = d.inputs.some(p => p.kind === 'midi');
    return d.inputs.some(p => p.kind === kind && (kind === 'midi' || !midiDevice || p.id === 'in' || p.id === 'audio'))
      && d.outputs.some(p => p.kind === kind);
  };
  if (!presets) {
    const priority = (category: string) => target.kind !== 'insert' ? 0 : category === 'Effects' ? 0 : category === 'Dynamics' ? 1 : 2;
    return paletteTypes(types, doc, parent).filter(d => {
      if (target.kind === 'canvas') return true;
      if (target.kind === 'wire') return fitsWire(d);
      return target.kind === 'insert' && isInlineEffect(d) &&
        (['Effects', 'Dynamics'].includes(categoryOf(d.type).name) || ['gain', 'clip', 'channel.map'].includes(d.type));
    }).map(({ type, inputs, outputs }) => ({
      item: type, key: type, name: type, color: categoryOf(type).color, category: categoryOf(type).name,
      detail: inputs.length + '→' + outputs.length, hint: type,
    })).sort((a, b) => priority(a.category) - priority(b.category) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  }

  const node = target.kind === 'replace' && doc.nodes.find(n => n.id === target.id);
  const current = node && descriptorFor(doc, node, types);
  const inputs = current ? current.inputs.filter(p => doc.connections.some(e => e.to === node.id && e.input === p.id)) : [];
  const outputs = current ? current.outputs.filter(p => doc.connections.some(e => e.from === node.id && e.output === p.id)) : [];
  let capacity = doc;
  if (target.kind === 'audition') {
    const removed = selectionClosure(doc, [target.step.node.id]);
    // Keep external wires in the count, since every one must be reconnected.
    capacity = { ...doc, nodes: doc.nodes.filter(n => !removed.has(n.id)),
      connections: doc.connections.filter(e => !removed.has(e.from) || !removed.has(e.to)) };
  }
  return entries.flatMap(({ preset, source, favorite }): SoundOption[] => {
    const reason = presetError(preset, capacity, parent, types, supported);
    // Replacement frees the old subgraph before checking capacity.
    if (reason && !(reason.includes('capacity') && (target.kind === 'presets' || target.kind === 'replace'))) return [];
    const ports = presetDescriptor(preset), role = chainRole(ports);
    if (target.kind === 'audition' && !canReplace(target.step, preset)) return [];
    if (target.kind === 'presets') {
      const insert = role === 'effect' && !reason && target.steps.some(s => s.next);
      if (!insert && !target.steps.some(step => step.role === role && canReplace(step, preset))) return [];
    }
    // Splitting the cable adds one connection beyond the preset's own graph.
    if (target.kind === 'insert' && role !== 'effect') return [];
    if (target.kind === 'parallel' && (role !== 'instrument' || !instrumentInput(ports))) return [];
    if (target.kind === 'wire' && !fitsWire(ports)) return [];
    if (target.kind === 'replace' && (target.id === 'root' || !current || replacementKind(ports) !== replacementKind(current) || !supportsPorts(current, ports, inputs, outputs))) return [];
    const detail = source === 'personal' ? 'My presets' : source === 'server' ? 'Server' : 'Built-in';
    return [{ item: preset, source, favorite, key: source + '/' + preset.id, name: preset.title, category: presetCategory(preset),
      color: role === 'instrument' ? 'var(--midi)' : role === 'effect' ? 'var(--signal)' : 'var(--accent)',
      detail, hint: [detail, preset.description, ...preset.tags].filter(Boolean).join(' · ') }];
  }).sort((a, b) => presetCategories.indexOf(a.category) - presetCategories.indexOf(b.category)
    || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}
