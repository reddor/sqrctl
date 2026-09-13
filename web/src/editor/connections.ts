import { descriptorFor } from './ports';
import type { EngineDocument, NodeTypeDescriptor } from './types';

export function connectionError(doc: EngineDocument, types: Map<string, NodeTypeDescriptor>, from: string, output: string, to: string, input: string, ignoreId?: string): string | null {
  const source = doc.nodes.find((n) => n.id === from), target = doc.nodes.find((n) => n.id === to);
  if (!source || !target) return 'One of the nodes no longer exists.';
  if (source.parent !== target.parent) return 'Connect through group inputs and outputs to cross group boundaries.';
  const out = descriptorFor(doc, source, types)?.outputs.find((p) => p.id === output);
  const into = descriptorFor(doc, target, types)?.inputs.find((p) => p.id === input);
  if (!out || !into) return 'One of the ports no longer exists.';
  if (out.kind !== into.kind) return 'Signal ports connect to signal ports; MIDI ports connect to MIDI ports.';
  if (doc.connections.some((e) => e.id !== ignoreId && e.from === from && e.output === output && e.to === to && e.input === input)) return 'These ports are already connected.';
  if (doc.nodes.some((n) => n.type === 'automation' && n.data.enabled !== false && (n.data.target as { nodeId?: string; portId?: string })?.nodeId === to && (n.data.target as { portId?: string })?.portId === input)) return 'Disable this input’s automation before connecting a signal.';
  return null;
}
