import type { EngineDocument, EngineNode, NodeTypeDescriptor, PortDescriptor } from './types';
import { editorMetadata } from './parameters';
import { mixerName } from './mixer';
import { vst3Controls } from './vst3';

export const isGroupType = (type: string | undefined) => type === 'group' || type === 'instrument';

// Group selection prefixes boundary ports, e.g. midi → in-1-midi.
const midiInput = (p: PortDescriptor) => p.kind === 'midi' && /^(?:in-\d+-)?midi$/.test(p.id);
const audioOutput = (p: PortDescriptor) => p.kind === 'signal' && /^(?:out-\d+-)?(?:audio|out)$/.test(p.id);
export function instrumentInput(d: NodeTypeDescriptor) {
  const inputs = d.inputs.filter(midiInput);
  return inputs.length === 1 ? inputs[0] : inputs.find(p => p.id === 'midi');
}
export function instrumentOutput(d: NodeTypeDescriptor) {
  const outputs = d.outputs.filter(audioOutput);
  return outputs.length === 1 ? outputs[0] : outputs.find(p => p.id === 'audio') ?? outputs.find(p => p.id === 'out');
}

// Use the exposed interface for saved groups too, independent of library tags.
export function replacementKind(d: NodeTypeDescriptor) {
  if (d.type === 'instrument') return 'instrument';
  if (d.type !== 'group') return;
  return instrumentInput(d) && instrumentOutput(d) ? 'instrument' : 'group';
}

export function replacementPorts(current: NodeTypeDescriptor, next: NodeTypeDescriptor) {
  const instruments = replacementKind(current) === 'instrument' && replacementKind(next) === 'instrument';
  const match = (direction: 'inputs' | 'outputs', main: (p: PortDescriptor) => boolean) => {
    const before = current[direction], after = next[direction];
    const ids = new Map<string, string>();
    for (const p of before) {
      if (after.some(n => n.id === p.id && n.kind === p.kind)) ids.set(p.id, p.id);
    }
    // Only the main MIDI and audio ports have aliases. Never guess which
    // branch to use or redirect a port whose kind changed.
    if (instruments) {
      const source = before.filter(main), target = after.filter(main);
      if (source.length === 1 && target.length === 1 && !after.some(p => p.id === source[0].id) && !before.some(p => p.id === target[0].id))
        ids.set(source[0].id, target[0].id);
    }
    return ids;
  };
  return { inputs: match('inputs', midiInput), outputs: match('outputs', audioOutput) };
}

export function supportsPorts(current: NodeTypeDescriptor, next: NodeTypeDescriptor, inputs: PortDescriptor[], outputs: PortDescriptor[]) {
  const match = replacementPorts(current, next);
  return inputs.every(p => match.inputs.has(p.id)) && outputs.every(p => match.outputs.has(p.id));
}

// Group interfaces belong to the document, not the static type registry.
export function descriptorFor(doc: EngineDocument, node: EngineNode, types: Map<string, NodeTypeDescriptor>): NodeTypeDescriptor | undefined {
  const base = types.get(node.type);
  if (node.type === 'vst3') return {
    type: 'vst3', version: 1,
    inputs: [{ id: 'in', kind: 'signal', default: [0, 0] }, { id: 'midi', kind: 'midi' },
      ...vst3Controls(node.data).map(c => ({ id: `p${c.id}`, label: c.name, kind: 'signal' as const, default: [c.default] }))],
    outputs: [{ id: 'out', kind: 'signal' }],
  };
  const kind = node.data.kind === 'midi' ? 'midi' : 'signal';
  if (node.type === 'mixer.channel' && base) return { ...base, inputs: [...base.inputs, ...Object.keys(node.data.sends ?? {}).map((id) => ({ id: `send:${id}`, label: `Send ${mixerName(doc, doc.nodes.find((n) => n.id === id) ?? node)}`, kind: 'signal' as const, default: [0] }))] };
  if (node.type === 'group.input') return { type: node.type, version: 1, inputs: [], outputs: [{ id: 'out', kind }] };
  if (node.type === 'group.output') return { type: node.type, version: 1, inputs: [{ id: 'in', kind, ...(kind === 'signal' ? { default: [0] } : {}) }], outputs: [] };
  if (!isGroupType(node.type)) return base;
  return groupDescriptor(node, doc.nodes, base?.version);
}

// Preset graphs have the same boundary ports as live groups, before IDs are assigned.
export function groupDescriptor(node: Pick<EngineNode, 'id' | 'type'>, nodes: Omit<EngineNode, 'incarnation'>[], version = 1): NodeTypeDescriptor {
  const children = nodes.filter((n) => n.parent === node.id).sort((a, b) => Number(editorMetadata(a).portOrder ?? 0) - Number(editorMetadata(b).portOrder ?? 0) || a.id.localeCompare(b.id));
  const port = (n: Omit<EngineNode, 'incarnation'>): PortDescriptor => ({
    id: String(n.data.port), kind: n.data.kind === 'midi' ? 'midi' : 'signal',
    ...(n.type === 'group.input' && n.data.kind !== 'midi' ? { default: n.parameters.default ?? [0] } : {}),
  });
  return {
    type: node.type, version,
    inputs: [...(node.type === 'instrument' ? [{ id: 'midi', kind: 'midi' } as PortDescriptor] : []), ...children.filter((n) => n.type === 'group.input').map(port)],
    outputs: children.filter((n) => n.type === 'group.output').map(port),
  };
}
