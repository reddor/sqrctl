import { editorMetadata } from './parameters';
import type { EngineDocument, EngineNode, Operation } from './types';

export const MIXER_SUM = 'mixer-sum';
export const mixerProbe = (id: string, port: 'in' | 'out') => `@mixer ${id}/${port}`;
export const mixerTarget = (n: EngineNode): string => String(n.data.target ?? (n.type === 'mixer.channel' ? MIXER_SUM : ''));
export const mixerControlIsMono = (n: EngineNode, port: string) => n.type.startsWith('mixer.') && port !== 'in';
export const isAuxBus = (n: EngineNode) => n.type === 'mixer.sendto';
export const mixerAuxBuses = (doc: EngineDocument) => doc.nodes.filter(isAuxBus);
export const mixerSendPort = (target: string) => `send:${target}`;
export const mixerSendTaps = (node: EngineNode): Record<string, 'out' | 'pre'> => (node.data.sends ?? {}) as Record<string, 'out' | 'pre'>;
export function inInstrument(doc: EngineDocument, parent: string): boolean {
  const seen = new Set<string>();
  let node = doc.nodes.find((n) => n.id === parent);
  while (node && !seen.has(node.id)) {
    if (node.type === 'instrument') return true;
    seen.add(node.id); node = doc.nodes.find((n) => n.id === node!.parent);
  }
  return false;
}
// A lane and its mixer strip can share a name without storing copies of it.
export function channelName(doc: EngineDocument, node: EngineNode): string {
  if (node.name.trim()) return node.name.trim();
  const seen = new Set<string>();
  let parent = doc.nodes.find((n) => n.id === node.parent);
  while (parent && parent.id !== 'root' && !seen.has(parent.id)) {
    if (parent.name.trim()) return parent.name.trim();
    seen.add(parent.id); parent = doc.nodes.find((n) => n.id === parent!.parent);
  }
  return '';
}
export function mixerName(doc: EngineDocument, node: EngineNode): string {
  if (node.type === 'mixer.sum') return node.name.trim() || 'Mixer Sum';
  return channelName(doc, node) || `${isAuxBus(node) ? 'Aux' : 'Channel'} ${node.id.slice(-6)}`;
}
export function mixerPath(doc: EngineDocument, node: EngineNode): string {
  const path: string[] = [], seen = new Set<string>();
  let parent = doc.nodes.find((n) => n.id === node.parent);
  while (parent && parent.id !== 'root' && !seen.has(parent.id)) {
    path.unshift(parent.name.trim() || parent.type);
    seen.add(parent.id); parent = doc.nodes.find((n) => n.id === parent!.parent);
  }
  return path.join(' / ') || 'Root';
}
export function mixerChannels(doc: EngineDocument) {
  return doc.nodes.filter((n) => n.type === 'mixer.channel').sort((a, b) =>
    Number(editorMetadata(a).mixerOrder ?? Number.MAX_SAFE_INTEGER) - Number(editorMetadata(b).mixerOrder ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));
}
export function remapMixerTarget(node: EngineNode, ids: Map<string, string>, doc: EngineDocument) {
  const data = { ...node.data };
  if (node.type === 'mixer.channel') {
    const target = mixerTarget(node);
    data.target = ids.get(target) ?? (doc.nodes.some((n) => n.id === target && (n.type === 'mixer.channel' || n.type === 'mixer.sum')) ? target : '');
  }
  if (node.type === 'mixer.channel' && node.data.sends) data.sends = Object.fromEntries(Object.entries(mixerSendTaps(node)).flatMap(([target, tap]) => {
    const mapped = ids.get(target) ?? (doc.nodes.some((n) => n.id === target && isAuxBus(n)) ? target : null);
    return mapped ? [[mapped, tap]] : [];
  }));
  return data;
}
export function remapMixerParameters(node: EngineNode, ids: Map<string, string>, doc: EngineDocument) {
  const parameters = { ...node.parameters };
  if (node.type === 'mixer.channel') {
    for (const target of Object.keys(mixerSendTaps(node))) delete parameters[mixerSendPort(target)];
    for (const target of Object.keys(mixerSendTaps(node))) {
      const mapped = ids.get(target) ?? (doc.nodes.some((n) => n.id === target && isAuxBus(n)) ? target : null);
      if (mapped && node.parameters[mixerSendPort(target)]) parameters[mixerSendPort(mapped)] = node.parameters[mixerSendPort(target)];
    }
  }
  return parameters;
}
export function setMixerSendOperations(doc: EngineDocument, source: string, target: string, amount: number, tap: 'out' | 'pre' = 'out'): Operation[] {
  const node = doc.nodes.find((n) => n.id === source);
  if (node?.type !== 'mixer.channel' || !doc.nodes.some((n) => n.id === target && isAuxBus(n))) throw new Error('Choose a channel and an aux bus.');
  if (!Number.isFinite(amount) || amount < 0 || amount > 1) throw new Error('Send amount must be between 0 and 1.');
  const sends = mixerSendTaps(node);
  if (!(target in sends) && amount === 0 && tap === 'out') return [];
  return [
    ...(sends[target] === tap ? [] : [{ op: 'node.data', id: source, data: { ...node.data, sends: { ...sends, [target]: tap } } } as Operation]),
    { op: 'parameter.set', nodeId: source, portId: mixerSendPort(target), values: [amount] },
  ];
}
