import type { EngineNode } from '../editor/types';
import { useEditor } from '../editor/store';
import { patternLoops, sequenceLength, sequenceNotes, type CurvePoint } from '../editor/patterns';
import { AutomationPreview } from './AutomationPreview';

export function PatternPreview({ node }: { node: EngineNode }) {
  const automation = node.type === 'automation';
  const notes = automation ? [] : sequenceNotes(node.data);
  const length = automation ? Number(node.data.length) : sequenceLength(node.data);
  const loop = patternLoops(node.type, node.data);
  const low = Math.min(48, ...notes.map((n) => n.note)), high = Math.max(72, ...notes.map((n) => n.note));
  return <button className="pattern-preview nodrag nopan nowheel" aria-label={`Edit ${node.name || node.type}`} title="Open editor (or double-click the node)" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); useEditor.getState().openPattern(node.id); }}>
    {automation ? <AutomationPreview points={node.data.points as CurvePoint[]} length={length} linear={node.data.interpolation !== 'hold'} /> : <svg viewBox="0 0 300 90" role="img" aria-label={`Sequence preview: ${notes.length} notes over ${length} beats`}>
      {[0, 1, 2, 3, 4].map((i) => <path key={i} d={`M${10 + i * 70} 6V84`} className="curve-grid" />)}
      {notes.map((n, i) => <rect key={i} x={10 + n.beat / length * 280} y={76 - (n.note - low) / (high - low) * 66} width={Math.max(2, n.duration / length * 280)} height={4} rx={1} fill="var(--midi)" opacity={.4 + .6 * n.velocity / 127} />)}
      {!notes.length && <text x="150" y="45" textAnchor="middle" fill="var(--text-dim)">Empty pattern</text>}
    </svg>}
    <span className="pattern-preview-caption"><span>{length} beats · {loop ? 'Loop' : 'Once'}{automation ? '' : ` · ${notes.length} notes`}</span><strong>Edit ↗</strong></span>
  </button>;
}
