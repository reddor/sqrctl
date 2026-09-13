import { freshId } from './actions';
import { documentOperations } from './history';
import { editorMetadata } from './parameters';
import { EDITOR_METADATA_KEY, type EngineDocument } from './types';

// Put legacy lanes alongside their target so conversion needs no hidden routing.
export function automationOutputOperations(doc: EngineDocument, id: string) {
  const next = structuredClone(doc), lane = next.nodes.find((n) => n.id === id);
  const target = lane?.data.target as { nodeId: string; portId: string } | undefined;
  if (lane?.type !== 'automation' || !target) throw new Error('Select a legacy automation lane.');
  const node = next.nodes.find((n) => n.id === target.nodeId);
  if (!node) throw new Error('Automation target is missing.');
  if (lane.parent !== node.parent) {
    const [x, y] = editorMetadata(node).position ?? [400, 100];
    lane.parent = node.parent;
    lane.metadata[EDITOR_METADATA_KEY] = { ...editorMetadata(lane), position: [x - 400, y + 180] };
  }
  delete lane.data.target;
  if (lane.data.enabled !== false) next.connections.push({ id: freshId(), from: id, output: 'out', to: node.id, input: target.portId });
  return { operations: documentOperations(doc, next), parent: lane.parent };
}
