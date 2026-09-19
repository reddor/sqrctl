import type { EngineDocument, EngineNode, NodeTypeDescriptor, PortDescriptor } from './types';
import { editorMetadata } from './parameters';
import { mixerName } from './mixer';

export const isGroupType = (type: string | undefined) => type === 'group' || type === 'instrument';

// Group interfaces belong to the document, not the static type registry.
export function descriptorFor(doc: EngineDocument, node: EngineNode, types: Map<string, NodeTypeDescriptor>): NodeTypeDescriptor | undefined {
  const base = types.get(node.type);
  const kind = node.data.kind === 'midi' ? 'midi' : 'signal';
  if (node.type === 'mixer.channel' && base) return { ...base, inputs: [...base.inputs, ...Object.keys(node.data.sends ?? {}).map((id) => ({ id: `send:${id}`, label: `Send ${mixerName(doc, doc.nodes.find((n) => n.id === id) ?? node)}`, kind: 'signal' as const, default: [0] }))] };
  if (node.type === 'group.input') return { type: node.type, version: 1, inputs: [], outputs: [{ id: 'out', kind }] };
  if (node.type === 'group.output') return { type: node.type, version: 1, inputs: [{ id: 'in', kind, ...(kind === 'signal' ? { default: [0] } : {}) }], outputs: [] };
  if (!isGroupType(node.type)) return base;
  const children = doc.nodes.filter((n) => n.parent === node.id).sort((a, b) => Number(editorMetadata(a).portOrder ?? 0) - Number(editorMetadata(b).portOrder ?? 0) || a.id.localeCompare(b.id));
  const port = (n: EngineNode): PortDescriptor => ({
    id: String(n.data.port), kind: n.data.kind === 'midi' ? 'midi' : 'signal',
    ...(n.type === 'group.input' && n.data.kind !== 'midi' ? { default: n.parameters.default ?? [0] } : {}),
  });
  return {
    type: node.type, version: base?.version ?? 1,
    inputs: [...(node.type === 'instrument' ? [{ id: 'midi', kind: 'midi' } as PortDescriptor] : []), ...children.filter((n) => n.type === 'group.input').map(port)],
    outputs: children.filter((n) => n.type === 'group.output').map(port),
  };
}
