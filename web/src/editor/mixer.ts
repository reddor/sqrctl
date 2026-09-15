import { editorMetadata } from './parameters';
import type { EngineDocument, EngineNode, Operation } from './types';

export const MIXER_SUM = 'mixer-sum';
export const mixerProbe = (id: string, port: 'in' | 'out') => `@mixer ${id}/${port}`;
export const mixerTarget = (n: EngineNode): string => String(n.data.target ?? (n.type === 'mixer.channel' ? MIXER_SUM : ''));
export const mixerControlIsMono = (n: EngineNode, port: string) => n.type.startsWith('mixer.') && port !== 'in';
export function inInstrument(doc: EngineDocument, parent: string): boolean {
  const seen = new Set<string>();
  let node = doc.nodes.find((n) => n.id === parent);
  while (node && !seen.has(node.id)) {
    if (node.type === 'instrument') return true;
    seen.add(node.id); node = doc.nodes.find((n) => n.id === node!.parent);
  }
  return false;
}
export function mixerName(doc: EngineDocument, node: EngineNode): string {
  if (node.name.trim()) return node.name.trim();
  if (node.type === 'mixer.sum') return 'Mixer Sum';
  const seen = new Set<string>();
  let parent = doc.nodes.find((n) => n.id === node.parent);
  while (parent && parent.id !== 'root' && !seen.has(parent.id)) {
    if (parent.name.trim()) return parent.name.trim();
    seen.add(parent.id); parent = doc.nodes.find((n) => n.id === parent!.parent);
  }
  return `${node.type === 'mixer.sendto' ? 'Send' : 'Channel'} ${node.id.slice(-6)}`;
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
export function channelSends(doc: EngineDocument, channel: string) {
  return doc.nodes.filter((n) => n.type === 'mixer.sendto').flatMap((node) => {
    const inputs = doc.connections.filter((e) => e.to === node.id && e.input === 'in');
    return inputs.length === 1 && inputs[0].from === channel && ['out', 'pre'].includes(inputs[0].output) ? [{ node, edge: inputs[0] }] : [];
  });
}
export function remapMixerTarget(node: EngineNode, ids: Map<string, string>, doc: EngineDocument) {
  const data = { ...node.data };
  if (node.type === 'mixer.channel' || node.type === 'mixer.sendto') {
    const target = mixerTarget(node);
    data.target = ids.get(target) ?? (doc.nodes.some((n) => n.id === target && (n.type === 'mixer.channel' || n.type === 'mixer.sum')) ? target : '');
  }
  return data;
}
export function mixerSendOperations(doc: EngineDocument, source: string, target: string, id: string, position: [number, number]): Operation[] {
  const node = doc.nodes.find((n) => n.id === source);
  if (node?.type !== 'mixer.channel') throw new Error('Choose a source mixer channel.');
  if (source === target || !doc.nodes.some((n) => n.id === target && n.type === 'mixer.channel')) throw new Error('Choose another mixer channel as the send destination.');
  return [
    { op: 'node.create', id, type: 'mixer.sendto', parent: node.parent, data: { target }, parameters: { gain: [0] }, metadata: { 'org.example.editor': { position } } },
    { op: 'connect', from: source, output: 'out', to: id, input: 'in' },
  ];
}
