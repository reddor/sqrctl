import { BaseEdge, getSmoothStepPath, type EdgeProps } from '@xyflow/react';
import { useConnectionMonitor } from '../editor/monitor';

export function ConnectionEdge(props: EdgeProps) {
  const reading = useConnectionMonitor((s) => s.readings[props.id]);
  const [path, x, y] = getSmoothStepPath(props);
  const midi = props.data?.kind === 'midi';
  const intensity = reading?.active ? midi ? 1 : Math.max(.25, Math.min(1, Math.log10(1 + reading.peak * 9))) : 0;
  const color = midi ? 'var(--midi)' : 'var(--signal)';
  return <g className={`connection-wire${intensity ? ' active' : ''}`} data-active={!!intensity}>
    <BaseEdge id={props.id} path={path} interactionWidth={24} markerEnd={props.markerEnd}
      style={{ stroke: props.selected ? 'var(--accent)' : intensity ? color : 'var(--text-dim)', strokeWidth: props.selected ? 3 : 1.5 + intensity * 1.5, opacity: props.selected ? 1 : .35 + intensity * .65 }} />
    <g data-connection-center={props.id} className={`connection-drop-target${props.data?.insertionTarget ? ' highlighted' : ''}`}>
      <title>Drop a node or preset here to insert it into this connection</title>
      <circle cx={x} cy={y} r={14} pointerEvents="all" />
    </g>
    <circle cx={x} cy={y} r={props.selected ? 4 : 3} fill={intensity ? color : 'var(--bg-panel)'} stroke={intensity ? color : 'var(--text-dim)'} strokeWidth={1.5} pointerEvents="none" />
  </g>;
}
