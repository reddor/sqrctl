import { useLayoutEffect, useMemo, useRef } from 'react';
import { useStore, type Edge, type Node } from '@xyflow/react';
import { routeWires, type Route, type Wire } from '../editor/routing';

// Subscribe to handle measurements, not viewport or live signal updates.
// React Flow reports handle bounds relative to each card's top left.
export function useWireRoutes(nodes: Node[], edges: Edge[], dragging: boolean) {
  const measurements = useStore(s => nodes.map(n => {
    const node = s.nodeLookup.get(n.id);
    return { handles: node?.internals.handleBounds, height: node?.measured.height };
  }), (a, b) => a.length === b.length && a.every((m, i) => m.handles === b[i].handles && m.height === b[i].height));
  const last = useRef(new Map<string, Route>());
  const routes = useMemo(() => {
    // Smooth-step the moving endpoints locally until the pointer is released.
    if (dragging) return last.current;
    const index = new Map(nodes.map((n, i) => [n.id, i]));
    const cards = nodes.map((n, i) => ({ ...n.position, width: n.width!, height: measurements[i].height ?? Number(n.data.cardHeight) }));
    const point = (id: string, port: string | null | undefined, side: 'source' | 'target') => {
      const i = index.get(id);
      if (i === undefined) return;
      const handle = measurements[i].handles?.[side]?.find(h => h.id === port);
      if (handle) return {
        x: cards[i].x + handle.x + (side === 'source' ? handle.width : 0),
        y: cards[i].y + handle.y + handle.height / 2,
      };
    };
    const wires: Wire[] = [];
    for (const e of edges) {
      const source = point(e.source, e.sourceHandle, 'source'), target = point(e.target, e.targetHandle, 'target');
      if (source && target) wires.push({ id: e.id, source, target, feedback: !!e.data?.feedback });
    }
    return routeWires(wires, cards, last.current);
  }, [measurements, nodes, edges, dragging]);
  // On first mount, handles can arrive over several frames. Reserve lanes
  // only once the full graph has been measured, independent of DOM order.
  useLayoutEffect(() => {
    if (routes.size === edges.length) last.current = routes;
  }, [routes, edges.length]);
  return routes;
}
