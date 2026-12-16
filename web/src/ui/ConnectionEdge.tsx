import { BaseEdge, getSmoothStepPath, useStore, type EdgeProps } from '@xyflow/react';
import type { Route } from '../editor/routing';
import { useConnectionMonitor } from '../editor/monitor';

export function ConnectionEdge(props: EdgeProps) {
  const reading = useConnectionMonitor((s) => s.readings[props.id]);
  const zoom = useStore(s => s.transform[2]);
  const route = props.data?.route as Route | undefined;
  const aligned = route && Math.abs(props.sourceX - route.source.x) < .1 && Math.abs(props.sourceY - route.source.y) < .1
    && Math.abs(props.targetX - route.target.x) < .1 && Math.abs(props.targetY - route.target.y) < .1;
  const [path, x, y] = aligned ? [route.path, route.marker.x, route.marker.y] : getSmoothStepPath(props);
  const highlight = !!props.data?.highlight;
  const dragging = !!props.data?.paletteDrag;
  const midi = props.data?.kind === 'midi';
  const intensity = reading?.active ? midi ? 1 : Math.max(.25, Math.min(1, Math.log10(1 + reading.peak * 9))) : 0;
  const color = midi ? 'var(--midi)' : 'var(--signal)';
  const strong = highlight || props.selected;
  const stroke = strong ? 'var(--accent)' : intensity ? color : 'var(--text-dim)';
  // React Flow scales the parent viewport (outside the SVG), so size
  // strokes explicitly in screen pixels, including at overview zoom.
  const width = (strong ? 3 : 1.4 + intensity * 1.4) / zoom;
  const radius = Math.max(3, (strong ? 4 : dragging ? 3.5 : 2.4) / zoom);
  return <g className={`connection-wire${intensity ? ' active' : ''}${highlight ? ' traced' : ''}${props.data?.dim ? ' dimmed' : ''}`} data-active={!!intensity}>
    <path d={path} fill="none" stroke="var(--bg)" strokeWidth={width + (strong ? 4 : 2.5) / zoom} pointerEvents="none" />
    <BaseEdge id={props.id} path={path} interactionWidth={Math.max(14, 8 / zoom)} markerEnd={props.markerEnd}
      style={{ stroke, strokeWidth: width, opacity: strong ? 1 : .7 + intensity * .3 }} />
    <g data-connection-center={props.id} className={`connection-drop-target${props.data?.insertionTarget ? ' highlighted' : ''}`}>
      <title>Drop a node or preset here to insert it into this connection</title>
      <circle cx={x} cy={y} r={Math.max(14, (dragging ? 12 : 6) / zoom)} strokeWidth={(props.data?.insertionTarget ? 2 : 1) / zoom} pointerEvents="all" />
    </g>
    <circle cx={x} cy={y} r={radius} fill={intensity ? color : 'var(--bg-panel)'} stroke={stroke} strokeWidth={(strong ? 2 : 1.3) / zoom}
      pointerEvents="none" />
  </g>;
}
