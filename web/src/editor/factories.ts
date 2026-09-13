import { descriptorFor } from './ports';
import type { EngineDocument, NodeTypeDescriptor } from './types';

export function automationTargets(doc: EngineDocument, types: Map<string, NodeTypeDescriptor>, ignoreLane?: string) {
  return doc.nodes.filter((n) => n.id !== 'root' && !n.data.immutable).flatMap((n) =>
    (descriptorFor(doc, n, types)?.inputs ?? []).filter((p) => p.kind === 'signal' &&
      !doc.connections.some((e) => e.to === n.id && e.input === p.id) &&
      !doc.nodes.some((a) => a.id !== ignoreLane && a.type === 'automation' && a.data.enabled !== false && (a.data.target as { nodeId?: string; portId?: string })?.nodeId === n.id && (a.data.target as { portId?: string })?.portId === p.id))
      .map((p) => ({ nodeId: n.id, portId: p.id, label: `${n.name || n.type} · ${p.id}`, values: n.parameters[p.id] ?? p.default ?? [0] })));
}
export function initialNodeData(type: string, doc: EngineDocument, types: Map<string, NodeTypeDescriptor>, parent: string, selected: string | null): Record<string, unknown> | undefined {
  if (type === 'channel.map') return { channels: [0] };
  if (type === 'sequencer') return { notes: [60, 64, 67, 72], beatsPerStep: 0.25, gate: 0.75, loop: true };
  if (type === 'automation') {
    const candidates = automationTargets(doc, types);
    const target = candidates.find((t) => t.nodeId === selected) ?? candidates.find((t) => doc.nodes.find((n) => n.id === t.nodeId)?.parent === parent);
    if (!target) throw new Error('Add or select a node with an unconnected signal input to automate.');
    return { target: { nodeId: target.nodeId, portId: target.portId }, length: 4, loop: true, points: [{ beat: 0, values: target.values }, { beat: 4, values: target.values }] };
  }
  if (type === 'group.input' || type === 'group.output') {
    if (parent === 'root') throw new Error('Open a group or instrument before adding a group port.');
    const prefix = type === 'group.input' ? 'input' : 'output';
    const used = new Set(doc.nodes.filter((n) => n.parent === parent && n.type === type).map((n) => n.data.port));
    let number = 1;
    while (used.has(`${prefix}-${number}`)) number++;
    return { port: `${prefix}-${number}`, kind: 'signal' };
  }
}
