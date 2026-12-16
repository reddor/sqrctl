import { createContext, useEffect, useMemo, useState } from 'react';
import { type Edge, type Node, useReactFlow } from '@xyflow/react';
import { useEditor } from '../editor/store';
import { nodeCreation, planConnectionInsertion } from '../editor/connections';
import { insertPresetOnConnectionOperations } from '../editor/presets';
import { readPreset, type Preset } from '../presets/model';
import { useWireRoutes } from './useWireRoutes';

type Item = { type: string } | { preset: Preset };
export const WireHighlight = createContext<Edge | undefined>(undefined);
export function dragItem(data: DataTransfer): Item | undefined {
  const preset = data.getData('application/sqrctl-preset');
  if (preset) return { preset: readPreset(JSON.parse(preset)) };
  const type = data.getData('application/sqrctl-node');
  return type ? { type } : undefined;
}

export function useGraphWires(nodes: Node[], edges: Edge[], group: string, dragging: boolean) {
  const document = useEditor(s => s.document);
  const types = useEditor(s => s.types);
  const { getZoom, screenToFlowPosition } = useReactFlow();
  const routes = useWireRoutes(nodes, edges, dragging);
  const [hover, setHover] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const [item, setItem] = useState<Item>();
  const [drop, setDrop] = useState<string>();
  const [ambiguous, setAmbiguous] = useState(false);
  useEffect(() => {
    // In protected dragover mode the browser exposes MIME types only.
    // Read the payload once, after the library has populated dragstart.
    const start = (e: DragEvent) => {
      if (!e.dataTransfer) return;
      try { setItem(dragItem(e.dataTransfer)); }
      catch { setItem(undefined); } // Invalid external drops are reported on drop.
      setHover(undefined);
    };
    const clear = () => { setItem(undefined); setDrop(undefined); };
    window.addEventListener('dragstart', start);
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => {
      window.removeEventListener('dragstart', start);
      window.removeEventListener('dragend', clear);
      window.removeEventListener('drop', clear);
    };
  }, []);

  const labels = useMemo(() => {
    const names = new Map(nodes.map(n => [n.id, n.data.displayName]));
    return new Map(edges.map(e => [e.id, `${names.get(e.source)} · ${e.sourceHandle} → ${names.get(e.target)} · ${e.targetHandle}`]));
  }, [nodes, edges]);
  const active = edges.find(e => e.id === (drop ?? hover ?? focus)) ?? edges.find(e => e.selected);
  const displayed = useMemo(() => edges.map(e => {
    const highlight = active?.id === e.id;
    return { ...e, ariaLabel: labels.get(e.id), zIndex: highlight ? 1 : 0,
      data: { ...e.data, route: routes.get(e.id), highlight, dim: !!active && !highlight,
        insertionTarget: drop === e.id, paletteDrag: !!item } };
  }), [edges, active, labels, routes, drop, item]);

  // At overview zoom two generous hit areas may intersect. Use distance in
  // screen pixels, independent of SVG drawing order. Never steal a card drop.
  const targets = (e: React.MouseEvent | React.DragEvent, markerOnly = false) => {
    if ((e.target as Element).closest('.react-flow__node, .react-flow__panel')) return [];
    const p = screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false });
    const zoom = getZoom(), radius = markerOnly ? Math.max(4, 3 * zoom) : Math.max(12, 14 * zoom);
    const hits: { id: string; distance: number }[] = [];
    for (const { id, marker } of routes.values()) {
      const distance = Math.hypot(p.x - marker.x, p.y - marker.y) * zoom;
      if (distance <= radius) hits.push({ id, distance });
    }
    hits.sort((a, b) => a.distance - b.distance);
    return hits.filter(h => h.distance - hits[0].distance < 1).map(h => h.id);
  };

  const preview = useMemo(() => {
    const marker = drop && routes.get(drop)?.marker;
    if (!document || !drop || !item || !marker || ambiguous) return;
    const position: [number, number] = [marker.x, marker.y];
    try {
      if ('preset' in item) {
        const { rect } = insertPresetOnConnectionOperations(document, item.preset, position, group, drop, types);
        return { rect, title: item.preset.title };
      }
      const id = 'insertion-preview-' + document.nextId;
      const creation = nodeCreation(document, id, item.type, position, group);
      const { rect } = planConnectionInsertion(document, types, [creation], id, drop);
      return { rect, title: item.type };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }, [document, types, group, item, routes, drop, ambiguous]);

  const insert = (value: Item, id: string) => {
    const marker = routes.get(id)?.marker;
    const state = useEditor.getState();
    if (!marker) return state.reportError('The connection no longer exists.');
    const position: [number, number] = [marker.x, marker.y];
    if ('preset' in value) void state.insertPreset(value.preset, position, group, id);
    else void state.createNode(value.type, position, group, undefined, id);
  };

  return { displayed, active, labels, setHover, setFocus, setDrop, drop, ambiguous, setAmbiguous, preview, targets, insert, paletteDrag: !!item };
}
